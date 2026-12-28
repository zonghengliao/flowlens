//! 自然语言建卡：把用户的一句话交给本机 Hermes Agent（`hermes -z … -t kanban`），
//! 由 Agent 理解后用它的 kanban 工具创建任务；结果再跑 `hermes kanban show --json`
//! 核实任务真的存在，而不是只相信 Agent 自称成功。
//!
//! 写入隔离：Agent 带写工具且提示词约束不可信，所以调用前先用只读 SQLite 给整个看板做
//! 快照，调用后校验「恰好新增一张、且就是 verify_task 核实到的 id；已有任务字段/状态、
//! 依赖边、评论、已有任务事件/run 均未变化」。失败只报明确中文错误，不尝试自动回滚。
//!
//! 和表单模式的 `task_create` 共用 `hermes_bin()` / `prepare_cli_env()`，所有子进程走
//! `cli::run`（并发读管道、超时清理整个子进程树）；参数全部 argv 传入、不经 shell。
//! 模型由用户在对话框里选（`-m <model> --provider <provider>`），默认模型来自本机 Hermes 配置。

use crate::cli::{self, CliError};
use crate::task_create::{hermes_bin, prepare_cli_env, valid_board, CreatedTask};
use rusqlite::types::ValueRef;
use rusqlite::Connection;
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;
use std::process::Command;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// Agent 可能要先加载本地模型（实测 47s+），给足 240 秒。
pub const AGENT_TIMEOUT: Duration = Duration::from_secs(240);
pub const INSTRUCTION_MAX: usize = 2000;
const SHOW_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AgentCreated {
    pub id: String,
    pub title: String,
    pub status: String,
    pub assignee: Option<String>,
    pub project_id: Option<String>,
    pub model: String,
    pub provider: String,
    pub elapsed_ms: u64,
    pub total_tokens: Option<u64>,
    pub cost_usd: Option<f64>,
    pub summary: String,
}

/// 拼给 Agent 的提示词：给出看板、可选负责人、可选项目与默认项目，要求只建一张卡并回 CREATED 行。
pub fn build_prompt(
    board: &str,
    instruction: &str,
    assignees: &[String],
    projects: &[(String, String, String)],
    default_assignee: Option<&str>,
    default_project: Option<&str>,
) -> String {
    let mut p = String::new();
    p.push_str("你是 FlowLens 的任务录入助手。把用户下面的一句话指令转成 kanban 任务卡，并用 kanban 工具创建它。\n\n");
    p.push_str(&format!("看板：{board}\n"));
    if assignees.is_empty() {
        p.push_str("可选负责人：（未知，用户没提就不传 assignee）\n");
    } else {
        p.push_str(&format!(
            "可选负责人（只能从里面选）：{}\n",
            assignees.join(", ")
        ));
    }
    if projects.is_empty() {
        p.push_str("可选项目：（无）\n");
    } else {
        p.push_str("可选项目（id / 标识 / 名称）：\n");
        for (id, slug, name) in projects {
            p.push_str(&format!("- {id} / {slug} / {name}\n"));
        }
    }
    match default_assignee.map(str::trim).filter(|s| !s.is_empty()) {
        Some(a) => p.push_str(&format!(
            "默认负责人（用户指令里没点名负责人时用它）：{a}\n"
        )),
        None => p.push_str("默认负责人：不指派\n"),
    }
    match default_project.map(str::trim).filter(|s| !s.is_empty()) {
        Some(d) => p.push_str(&format!("默认项目 id（用户指令里没点名项目时传它）：{d}\n")),
        None => p.push_str("默认项目：不关联项目\n"),
    }
    p.push_str(
        "规则：\n\
1. 只允许新建这一张任务卡（调用 kanban 的创建任务工具，board 传上述看板名）；不要修改、完成、删除、取消或评论任何已有任务。\n\
2. 标题简洁（不超过 60 字）；用户给了背景 / 验收标准就写进说明（body），没有就不写。\n\
3. 负责人：用户指令里点名了负责人（或某个角色）就用点名的那个，必须来自上面的可选负责人；\n\
   指令里没点名就用「默认负责人」；默认负责人是「不指派」，或者指令明确说不要指派 / 不指定负责人，就不传 assignee，不要自己编。\n\
4. 项目：用户指令里点名了某个项目就用那个项目的 id（必须来自上面的可选项目）；\n\
   指令里没点名就用「默认项目」id；默认项目是「不关联项目」，或者指令明确说「不关联 / 不挂项目」，就不传项目。\n\
5. 用户指令信息不足（完全没说做什么）就不要建卡。\n\
6. 成功后最后只输出一行：CREATED <任务id> | <标题>\n\
7. 失败或需要补充信息时只输出一行：FAILED <原因 / 需要补充什么>\n\n\
用户指令：\n\"\"\"\n",
    );
    p.push_str(instruction.trim());
    p.push_str("\n\"\"\"\n");
    p
}

/// `hermes -z <prompt> -t kanban --ignore-rules -m <model> --provider <provider> --usage-file <path>`
pub fn build_args(
    model: &str,
    provider: &str,
    prompt: &str,
    usage_file: &str,
) -> Result<Vec<String>, String> {
    let model = model.trim();
    let provider = provider.trim();
    if model.is_empty() || provider.is_empty() {
        return Err("请先选择模型".to_string());
    }
    for (what, v) in [("模型", model), ("provider", provider)] {
        if v.starts_with('-') || v.chars().any(|c| c.is_whitespace() || c.is_control()) {
            return Err(format!("{what} 名称不合法"));
        }
    }
    Ok(vec![
        "-z".to_string(),
        prompt.to_string(),
        "-t".to_string(),
        "kanban".to_string(),
        "--ignore-rules".to_string(),
        "-m".to_string(),
        model.to_string(),
        "--provider".to_string(),
        provider.to_string(),
        "--usage-file".to_string(),
        usage_file.to_string(),
    ])
}

/// 从 Agent 的回复里抠出任务 id（`t_` + 至少 6 位十六进制，前面不能紧挨字母数字）。
pub fn extract_task_id(out: &str) -> Option<String> {
    let b = out.as_bytes();
    let mut i = 0usize;
    while i + 8 <= b.len() {
        if b[i] == b't'
            && b[i + 1] == b'_'
            && (i == 0 || !(b[i - 1].is_ascii_alphanumeric() || b[i - 1] == b'_'))
        {
            let mut j = i + 2;
            while j < b.len() && b[j].is_ascii_hexdigit() {
                j += 1;
            }
            if j - (i + 2) >= 6 {
                return Some(out[i..j].to_string());
            }
        }
        i += 1;
    }
    None
}

fn usage_path() -> PathBuf {
    let t = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    std::env::temp_dir().join(format!(
        "flowlens-agent-usage-{}-{t}.json",
        std::process::id()
    ))
}

fn first_json_object(s: &str) -> Option<&str> {
    let a = s.find('{')?;
    let b = s.rfind('}')?;
    if b >= a {
        Some(&s[a..=b])
    } else {
        None
    }
}

/// 看板快照里的一格：保留 SQLite 原始类型，逐格精确比较。
/// 用位模式保存 REAL，避免 NaN / -0.0 破坏 `Ord` / `Eq`。
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Cell {
    Null,
    Integer(i64),
    RealBits(u64),
    Text(Vec<u8>),
    Blob(Vec<u8>),
}

impl Cell {
    fn from_value_ref(v: ValueRef<'_>) -> Self {
        match v {
            ValueRef::Null => Cell::Null,
            ValueRef::Integer(i) => Cell::Integer(i),
            ValueRef::Real(f) => Cell::RealBits(f.to_bits()),
            ValueRef::Text(b) => Cell::Text(b.to_vec()),
            ValueRef::Blob(b) => Cell::Blob(b.to_vec()),
        }
    }

    fn as_text(&self) -> Option<&str> {
        match self {
            Cell::Text(b) => std::str::from_utf8(b).ok(),
            _ => None,
        }
    }

    fn display(&self) -> String {
        match self {
            Cell::Null => "NULL".to_string(),
            Cell::Integer(i) => i.to_string(),
            Cell::RealBits(b) => f64::from_bits(*b).to_string(),
            Cell::Text(b) => String::from_utf8_lossy(b).into_owned(),
            Cell::Blob(b) => format!("<blob {} bytes>", b.len()),
        }
    }
}

type Row = BTreeMap<String, Cell>;

/// 只读看板快照：覆盖 tasks / task_links / task_comments / task_events / task_runs。
///
/// 列清单不写死：用 `PRAGMA table_info` 动态取全列，Hermes 以后给 tasks 加字段也会被
/// 纳入「已有任务不得被改」的比较，不依赖某版 schema。
#[derive(Clone, Debug, PartialEq, Eq)]
struct BoardSnapshot {
    /// 任务 id → 整行（列名 → 规范化值）
    tasks: BTreeMap<String, Row>,
    /// 依赖边（parent_id, child_id）
    links: BTreeSet<(String, String)>,
    /// 评论整行 → 出现次数（评论表无单列主键，用多重集合精确比较）
    comments: BTreeMap<Row, usize>,
    /// task_events.id → 整行
    events: BTreeMap<String, Row>,
    /// task_runs.id → 整行
    runs: BTreeMap<String, Row>,
}

fn quote_ident(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}

fn require_columns(table: &str, cols: &[String], required: &[&str]) -> Result<(), String> {
    for col in required {
        if !cols.iter().any(|c| c == col) {
            return Err(format!(
                "看板快照失败：{table} 缺少列 {col}，无法确认写入隔离"
            ));
        }
    }
    Ok(())
}

/// 读一张表的全部列与全部行（表名只来自本模块固定常量，列名用标识符转义）。
fn read_table(con: &Connection, table: &str) -> Result<(Vec<String>, Vec<Row>), String> {
    let mut info = con
        .prepare(&format!("PRAGMA table_info({table})"))
        .map_err(|e| format!("看板快照失败：读取 {table} 表结构出错：{e}"))?;
    let cols: Vec<String> = info
        .query_map([], |r| r.get::<_, String>(1))
        .map_err(|e| format!("看板快照失败：读取 {table} 表结构出错：{e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("看板快照失败：读取 {table} 表结构出错：{e}"))?;
    if cols.is_empty() {
        return Err(format!(
            "看板快照失败：看板数据库缺少表 {table}，无法确认写入隔离"
        ));
    }
    let select = cols
        .iter()
        .map(|c| quote_ident(c))
        .collect::<Vec<_>>()
        .join(", ");
    let mut stmt = con
        .prepare(&format!("SELECT {select} FROM {}", quote_ident(table)))
        .map_err(|e| format!("看板快照失败：查询 {table} 出错：{e}"))?;
    let rows = stmt
        .query_map([], |r| {
            let mut row = Row::new();
            for (i, name) in cols.iter().enumerate() {
                row.insert(name.clone(), Cell::from_value_ref(r.get_ref(i)?));
            }
            Ok(row)
        })
        .map_err(|e| format!("看板快照失败：查询 {table} 出错：{e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("看板快照失败：读取 {table} 出错：{e}"))?;
    Ok((cols, rows))
}

fn required_text(row: &Row, table: &str, column: &str) -> Result<String, String> {
    row.get(column)
        .and_then(Cell::as_text)
        .map(str::to_string)
        .ok_or_else(|| format!("看板快照失败：{table}.{column} 不是有效文本，无法确认写入隔离"))
}

fn snapshot_side_table(con: &Connection, table: &str) -> Result<BTreeMap<String, Row>, String> {
    let (cols, rows) = read_table(con, table)?;
    require_columns(table, &cols, &["id", "task_id"])?;
    let mut out = BTreeMap::new();
    for row in rows {
        let id = match row.get("id") {
            Some(Cell::Text(b)) => std::str::from_utf8(b)
                .map(str::to_string)
                .map_err(|_| format!("看板快照失败：{table}.id 不是有效文本"))?,
            Some(Cell::Integer(i)) => i.to_string(),
            Some(Cell::RealBits(b)) => f64::from_bits(*b).to_string(),
            Some(Cell::Blob(b)) => format!("blob:{}", b.len()),
            Some(Cell::Null) | None => {
                return Err(format!("看板快照失败：{table}.id 为空，无法确认写入隔离"));
            }
        };
        if out.insert(id.clone(), row).is_some() {
            return Err(format!("看板快照失败：{table} 出现重复编号 {id}"));
        }
    }
    Ok(out)
}

fn snapshot_conn(con: &Connection) -> Result<BoardSnapshot, String> {
    let (tcols, trows) = read_table(con, "tasks")?;
    require_columns("tasks", &tcols, &["id"])?;
    let mut tasks = BTreeMap::new();
    for row in trows {
        let id = required_text(&row, "tasks", "id")?;
        if id.is_empty() {
            return Err("看板快照失败：tasks.id 为空，无法确认写入隔离".to_string());
        }
        if tasks.insert(id.clone(), row).is_some() {
            return Err(format!("看板快照失败：tasks 出现重复编号 {id}"));
        }
    }

    let (lcols, lrows) = read_table(con, "task_links")?;
    require_columns("task_links", &lcols, &["parent_id", "child_id"])?;
    let mut links = BTreeSet::new();
    for row in lrows {
        links.insert((
            required_text(&row, "task_links", "parent_id")?,
            required_text(&row, "task_links", "child_id")?,
        ));
    }

    let (_, crows) = read_table(con, "task_comments")?;
    let mut comments = BTreeMap::new();
    for row in crows {
        *comments.entry(row).or_insert(0usize) += 1;
    }

    let events = snapshot_side_table(con, "task_events")?;
    let runs = snapshot_side_table(con, "task_runs")?;

    Ok(BoardSnapshot {
        tasks,
        links,
        comments,
        events,
        runs,
    })
}

/// 通过只读 SQLite 给看板做快照；Agent 调用前先执行，失败则根本不会启动 Agent。
fn snapshot_board(board: &str) -> Result<BoardSnapshot, String> {
    let db = crate::hermes::board_db_path(board)?;
    let con = crate::hermes::open_ro(&db).map_err(|e| format!("看板快照失败：{e}"))?;
    snapshot_conn(&con)
}

fn row_task_id(row: &Row) -> String {
    row.get("task_id")
        .map(Cell::display)
        .unwrap_or_else(|| "（无 task_id）".to_string())
}

fn multiset_diff<T: Ord>(
    before: &BTreeMap<T, usize>,
    after: &BTreeMap<T, usize>,
) -> (usize, usize) {
    let mut added = 0usize;
    let mut removed = 0usize;
    for (k, n) in after {
        let old = before.get(k).copied().unwrap_or(0);
        if *n > old {
            added += *n - old;
        }
    }
    for (k, n) in before {
        let new = after.get(k).copied().unwrap_or(0);
        if *n > new {
            removed += *n - new;
        }
    }
    (added, removed)
}

/// task_events / task_runs 校验：已有行必须原样保留；新增行只允许挂到新任务 `verified_id`。
fn verify_side_rows(
    label: &str,
    before: &BTreeMap<String, Row>,
    after: &BTreeMap<String, Row>,
    verified_id: &str,
) -> Result<(), String> {
    for (row_id, old_row) in before {
        match after.get(row_id) {
            None => {
                return Err(format!(
                    "写入隔离校验失败：已有任务 {} 的{label}被删除（行 {row_id}）",
                    row_task_id(old_row)
                ));
            }
            Some(new_row) if new_row != old_row => {
                return Err(format!(
                    "写入隔离校验失败：已有任务 {} 的{label}被修改（行 {row_id}）",
                    row_task_id(old_row)
                ));
            }
            Some(_) => {}
        }
    }
    for (row_id, new_row) in after {
        if before.contains_key(row_id) {
            continue;
        }
        let task_id = row_task_id(new_row);
        if task_id != verified_id {
            return Err(format!(
                "写入隔离校验失败：出现了不属于新任务 {verified_id} 的额外{label}（行 {row_id}，任务 {task_id}）"
            ));
        }
    }
    Ok(())
}

/// 纯校验：`before` 是调用 Agent 前的只读快照，`after` 是调用后的快照，`verified_id`
/// 是 `verify_task` 从 Hermes 核实到的任务 id。
///
/// 规则：
/// 1. 已有任务必须全部还在，且整行字段（含状态 / 任意未来新增列）完全一致；
/// 2. 必须恰好新增 1 张任务卡，且 id 等于 `verified_id`；
/// 3. 依赖边、评论与调用前完全一致；
/// 4. `task_events` / `task_runs` 里调用前已有的行必须原样保留；新增行只允许属于
///    `verified_id` 这张新卡（Hermes 建卡会写 created 事件），不允许挂到已有 / 未知任务。
///
/// 只做校验、不自动回滚；失败返回明确中文错误。
fn verify_agent_creation(
    before: &BoardSnapshot,
    after: &BoardSnapshot,
    verified_id: &str,
) -> Result<(), String> {
    for (id, old_row) in &before.tasks {
        match after.tasks.get(id) {
            None => return Err(format!("写入隔离校验失败：已有任务 {id} 被删除")),
            Some(new_row) if new_row != old_row => {
                return Err(format!("写入隔离校验失败：已有任务 {id} 被修改"));
            }
            Some(_) => {}
        }
    }

    let added: Vec<&String> = after
        .tasks
        .keys()
        .filter(|id| !before.tasks.contains_key(*id))
        .collect();
    if added.len() != 1 {
        let detail = if added.is_empty() {
            String::new()
        } else {
            format!(
                "（新增：{}）",
                added
                    .iter()
                    .map(|s| s.as_str())
                    .collect::<Vec<_>>()
                    .join(", ")
            )
        };
        return Err(format!(
            "写入隔离校验失败：应恰好新增 1 张任务卡，实际新增 {} 张{detail}",
            added.len()
        ));
    }
    let new_id = added[0];
    if new_id != verified_id {
        return Err(format!(
            "写入隔离校验失败：新增任务 {new_id} 与 verify_task 核实的任务 {verified_id} 不一致"
        ));
    }

    if before.links != after.links {
        let added_links = after.links.difference(&before.links).count();
        let removed_links = before.links.difference(&after.links).count();
        return Err(format!(
            "写入隔离校验失败：任务依赖关系发生变化（新增 {added_links} 条、删除 {removed_links} 条）"
        ));
    }

    if before.comments != after.comments {
        let (added_comments, removed_comments) = multiset_diff(&before.comments, &after.comments);
        return Err(format!(
            "写入隔离校验失败：任务评论发生变化（新增 {added_comments} 条、删除 {removed_comments} 条）"
        ));
    }

    verify_side_rows("任务事件", &before.events, &after.events, verified_id)?;
    verify_side_rows("运行记录", &before.runs, &after.runs, verified_id)?;
    Ok(())
}

/// Agent 调用没有产出可核实任务时：看板必须和调用前完全一致；有变化则明确报隔离失败。
fn ensure_board_unchanged(board: &str, before: &BoardSnapshot) -> Result<(), String> {
    let after = snapshot_board(board)?;
    if &after == before {
        return Ok(());
    }
    Err(
        "写入隔离校验失败：Hermes Agent 调用未产出可核实的任务，但看板数据发生了变化；未自动回滚，请人工核对看板"
            .to_string(),
    )
}

/// 解析 `hermes kanban --board <board> show --json <id>` 的返回，并强制校验返回的
/// 任务 id 与 Agent 声称的 id 完全一致（缺失 / 不一致都报错，绝不拿声称 id 兜底）。
fn parse_verified_task(stdout: &str, claimed_id: &str) -> Result<CreatedTask, String> {
    let j = first_json_object(stdout).ok_or_else(|| "核实任务：返回不是 JSON".to_string())?;
    let v: serde_json::Value =
        serde_json::from_str(j).map_err(|e| format!("核实任务：JSON 解析失败：{e}"))?;
    let t = v.get("task").unwrap_or(&v);
    let got = t
        .get("id")
        .and_then(|x| x.as_str())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            format!("核实任务失败：Hermes 返回里没有任务编号（Agent 声称 {claimed_id}）")
        })?;
    if got != claimed_id {
        return Err(format!(
            "核实任务失败：Hermes 返回的任务编号 {got} 与 Agent 声称的 {claimed_id} 不一致"
        ));
    }
    Ok(CreatedTask {
        id: got.to_string(),
        title: t
            .get("title")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string(),
        status: t
            .get("status")
            .and_then(|x| x.as_str())
            .unwrap_or("ready")
            .to_string(),
        assignee: t.get("assignee").and_then(|x| x.as_str()).map(String::from),
        project_id: t
            .get("project_id")
            .and_then(|x| x.as_str())
            .map(String::from),
    })
}

/// 跑 `hermes kanban --board <board> show --json <id>` 核实任务存在、id 一致，取真实字段。
fn verify_task(board: &str, id: &str) -> Result<CreatedTask, String> {
    let bin = hermes_bin();
    let mut cmd = Command::new(&bin);
    prepare_cli_env(&mut cmd);
    cmd.args(["kanban", "--board", board, "show", "--json", id]);
    let out = cli::run(&mut cmd, SHOW_TIMEOUT).map_err(|e| match e {
        CliError::Spawn(e) => format!("无法启动 Hermes 核实任务：{e}"),
        CliError::Wait(e) => format!("等待子进程失败：{e}"),
        CliError::Read(e) => format!("读取子进程输出失败：{e}"),
    })?;
    if out.timed_out {
        return Err("核实任务超时".to_string());
    }
    if !out.success {
        return Err(format!(
            "Agent 声称建了 {id}，但 Hermes 查不到这张卡：{}",
            out.stderr.trim().chars().take(200).collect::<String>()
        ));
    }
    parse_verified_task(&out.stdout, id)
}

fn read_usage(path: &std::path::Path) -> (Option<u64>, Option<f64>) {
    let Ok(s) = std::fs::read_to_string(path) else {
        return (None, None);
    };
    let Ok(v) = serde_json::from_str::<serde_json::Value>(&s) else {
        return (None, None);
    };
    (
        v.get("total_tokens").and_then(|x| x.as_u64()),
        v.get("estimated_cost_usd").and_then(|x| x.as_f64()),
    )
}

/// 自然语言建卡主流程（阻塞，调用方放到后台线程）。
#[allow(clippy::too_many_arguments)]
fn run_inner(
    board: &str,
    instruction: &str,
    model: &str,
    provider: &str,
    assignees: &[String],
    projects: &[(String, String, String)],
    default_assignee: Option<&str>,
    default_project: Option<&str>,
) -> Result<AgentCreated, String> {
    if !valid_board(board) {
        return Err("看板名称不合法".to_string());
    }
    let instruction = instruction.trim();
    if instruction.is_empty() {
        return Err("指令不能为空".to_string());
    }
    if instruction.chars().count() > INSTRUCTION_MAX {
        return Err(format!("指令太长（最多 {INSTRUCTION_MAX} 字）"));
    }
    let prompt = build_prompt(
        board,
        instruction,
        assignees,
        projects,
        default_assignee,
        default_project,
    );
    let usage_file = usage_path();
    let args = build_args(model, provider, &prompt, &usage_file.to_string_lossy())?;
    // 写入隔离：先做只读快照，快照失败就不启动带写工具的 Agent。
    let before = snapshot_board(board)?;
    let bin = hermes_bin();
    let start = Instant::now();
    let mut cmd = Command::new(&bin);
    prepare_cli_env(&mut cmd);
    cmd.args(&args);
    // cwd 固定到统一主目录（Windows 优先 USERPROFILE，Unix 优先 HOME），不依赖 App 启动目录。
    if let Some(h) = crate::settings::home_dir() {
        cmd.current_dir(h);
    }
    let out = cli::run(&mut cmd, AGENT_TIMEOUT).map_err(|e| match e {
        CliError::Spawn(e) => format!("无法启动 Hermes Agent（{}）：{e}", bin.display()),
        CliError::Wait(e) => format!("等待子进程失败：{e}"),
        CliError::Read(e) => format!("读取子进程输出失败：{e}"),
    })?;
    let elapsed_ms = start.elapsed().as_millis() as u64;
    let (tokens, cost) = read_usage(&usage_file);
    let _ = std::fs::remove_file(&usage_file);
    if out.timed_out {
        ensure_board_unchanged(board, &before)?;
        return Err(format!(
            "Hermes Agent 超时（{} 秒未返回）；本地模型首次调用较慢，可换更快的模型重试",
            AGENT_TIMEOUT.as_secs()
        ));
    }
    if !out.success {
        ensure_board_unchanged(board, &before)?;
        let detail = if out.stderr.trim().is_empty() {
            out.stdout.trim()
        } else {
            out.stderr.trim()
        };
        return Err(format!(
            "Hermes Agent 执行失败：{}",
            detail.chars().take(400).collect::<String>()
        ));
    }
    let stdout = out.stdout;
    let summary = stdout.trim().chars().take(300).collect::<String>();
    let id = match extract_task_id(&stdout) {
        Some(id) => id,
        None => {
            let line = stdout
                .lines()
                .rev()
                .find(|l| !l.trim().is_empty())
                .unwrap_or("")
                .trim();
            let why = if line.to_ascii_uppercase().starts_with("FAILED") {
                line.trim_start_matches(|c: char| c.is_ascii_alphabetic())
                    .trim_start_matches([':', '：'])
                    .trim()
                    .to_string()
            } else {
                line.chars().take(300).collect::<String>()
            };
            ensure_board_unchanged(board, &before)?;
            return Err(format!(
                "Hermes Agent 没有创建任务：{}",
                if why.is_empty() {
                    "（无回复）".to_string()
                } else {
                    why
                }
            ));
        }
    };
    // 先让 Hermes 核实 Agent 声称的 id（返回 id 必须一致），再比对整板快照。
    let t = verify_task(board, &id)?;
    let after = snapshot_board(board)?;
    verify_agent_creation(&before, &after, &t.id)?;
    Ok(AgentCreated {
        id: t.id,
        title: t.title,
        status: t.status,
        assignee: t.assignee,
        project_id: t.project_id,
        model: model.trim().to_string(),
        provider: provider.trim().to_string(),
        elapsed_ms,
        total_tokens: tokens,
        cost_usd: cost,
        summary,
    })
}

/// 自然语言建卡（含操作审计留痕，FlowLens-50）。
#[allow(clippy::too_many_arguments)]
pub fn run(
    board: &str,
    instruction: &str,
    model: &str,
    provider: &str,
    assignees: &[String],
    projects: &[(String, String, String)],
    default_assignee: Option<&str>,
    default_project: Option<&str>,
) -> Result<AgentCreated, String> {
    let r = run_inner(
        board,
        instruction,
        model,
        provider,
        assignees,
        projects,
        default_assignee,
        default_project,
    );
    let note = match &r {
        Ok(c) => format!("模型 {model} · {}", c.title),
        Err(e) => e.clone(),
    };
    crate::audit::record("agent_create", board, r.is_ok(), &note);
    r
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prompt_contains_context_and_rules() {
        let p = build_prompt(
            "dev",
            "给 manong 建个任务：修登录页，P1",
            &["laoliu".into(), "manong".into()],
            &[("p_1".into(), "cloudpivot".into(), "云枢 CloudPivot".into())],
            Some("manong"),
            Some("p_1"),
        );
        assert!(p.contains("看板：dev"));
        assert!(p.contains("laoliu, manong"));
        assert!(p.contains("- p_1 / cloudpivot / 云枢 CloudPivot"));
        assert!(p.contains("默认负责人（用户指令里没点名负责人时用它）：manong"));
        assert!(p.contains("默认项目 id（用户指令里没点名项目时传它）：p_1"));
        assert!(p.contains("CREATED <任务id>"));
        assert!(p.contains("不要修改、完成、删除"));
        assert!(p.contains("给 manong 建个任务：修登录页，P1"));
        let p2 = build_prompt("dev", "随便", &[], &[], None, None);
        assert!(p2.contains("默认负责人：不指派"));
        assert!(p2.contains("默认项目：不关联项目"));
        assert!(p2.contains("指令里点名了负责人") && p2.contains("指令里没点名就用「默认项目」"));
    }

    #[test]
    fn args_shape_and_validation() {
        let a = build_args("deepseek-chat", "deepseek", "PROMPT", "/tmp/u.json").unwrap();
        assert_eq!(
            a,
            vec![
                "-z",
                "PROMPT",
                "-t",
                "kanban",
                "--ignore-rules",
                "-m",
                "deepseek-chat",
                "--provider",
                "deepseek",
                "--usage-file",
                "/tmp/u.json"
            ]
        );
        let a = build_args("magnitude-local/hf:x/y.gguf", "custom:magnitude", "p", "u").unwrap();
        assert!(a.contains(&"custom:magnitude".to_string()));
        assert!(build_args("", "deepseek", "p", "u").is_err());
        assert!(build_args("-rf", "deepseek", "p", "u").is_err());
        assert!(build_args("x y", "deepseek", "p", "u").is_err());
        assert!(build_args("m", "--provider", "p", "u").is_err());
    }

    #[test]
    fn extract_ids() {
        assert_eq!(
            extract_task_id("CREATED t_e935e9da | 修一下登录页").as_deref(),
            Some("t_e935e9da")
        );
        assert_eq!(
            extract_task_id("好了：任务 t_0123abcd 已创建").as_deref(),
            Some("t_0123abcd")
        );
        assert_eq!(
            extract_task_id("CREATED t_abcdef1 | x").as_deref(),
            Some("t_abcdef1")
        );
        assert_eq!(extract_task_id("FAILED 需要补充：要建什么任务"), None);
        assert_eq!(extract_task_id("任务 t_xxx 占位"), None);
        assert_eq!(extract_task_id("task t_abc"), None);
        assert_eq!(extract_task_id("at_1234567"), None);
    }

    fn tcell(s: &str) -> Cell {
        Cell::Text(s.as_bytes().to_vec())
    }

    fn row(pairs: &[(&str, &str)]) -> Row {
        pairs
            .iter()
            .map(|(k, v)| (k.to_string(), tcell(v)))
            .collect()
    }

    /// 一张有 2 个已有任务、1 条依赖、1 条评论、2 条事件、1 条 run 的基础看板快照。
    fn base_snapshot() -> BoardSnapshot {
        let mut tasks = BTreeMap::new();
        tasks.insert(
            "t_old1".to_string(),
            row(&[("id", "t_old1"), ("title", "旧任务"), ("status", "todo")]),
        );
        tasks.insert(
            "t_old2".to_string(),
            row(&[("id", "t_old2"), ("title", "下游任务"), ("status", "ready")]),
        );
        let mut links = BTreeSet::new();
        links.insert(("t_old1".to_string(), "t_old2".to_string()));
        let mut comments = BTreeMap::new();
        comments.insert(
            row(&[
                ("task_id", "t_old1"),
                ("author", "manong"),
                ("body", "看过了"),
            ]),
            1,
        );
        let mut events = BTreeMap::new();
        events.insert(
            "e1".to_string(),
            row(&[("id", "e1"), ("task_id", "t_old1"), ("kind", "created")]),
        );
        events.insert(
            "e2".to_string(),
            row(&[("id", "e2"), ("task_id", "t_old2"), ("kind", "linked")]),
        );
        let mut runs = BTreeMap::new();
        runs.insert(
            "r1".to_string(),
            row(&[("id", "r1"), ("task_id", "t_old1"), ("status", "done")]),
        );
        BoardSnapshot {
            tasks,
            links,
            comments,
            events,
            runs,
        }
    }

    /// 在调用前快照上模拟 Hermes 正常建一张新卡：新增任务行 + 新卡自己的 created 事件。
    fn with_new_task(before: &BoardSnapshot, new_id: &str) -> BoardSnapshot {
        let mut s = before.clone();
        s.tasks.insert(
            new_id.to_string(),
            row(&[("id", new_id), ("title", "新任务"), ("status", "todo")]),
        );
        s.events.insert(
            "e_new".to_string(),
            row(&[("id", "e_new"), ("task_id", new_id), ("kind", "created")]),
        );
        s
    }

    #[test]
    fn verify_accepts_exactly_one_new_verified_task() {
        let before = base_snapshot();
        let after = with_new_task(&before, "t_new1");
        verify_agent_creation(&before, &after, "t_new1").unwrap();
    }

    #[test]
    fn verify_rejects_extra_new_tasks_and_zero_new_tasks() {
        let before = base_snapshot();

        // 额外新增第 2 张
        let mut extra = with_new_task(&before, "t_new1");
        extra.tasks.insert(
            "t_extra".to_string(),
            row(&[
                ("id", "t_extra"),
                ("title", "偷偷多建的"),
                ("status", "todo"),
            ]),
        );
        let err = verify_agent_creation(&before, &extra, "t_new1").unwrap_err();
        assert!(err.contains("应恰好新增 1 张"), "{err}");
        assert!(err.contains("实际新增 2 张"), "{err}");
        assert!(err.contains("t_extra"), "{err}");

        // 一张都没新增（比如只改了别的 / 只回复了假 id）
        let err = verify_agent_creation(&before, &before, "t_new1").unwrap_err();
        assert!(err.contains("实际新增 0 张"), "{err}");

        // 新增的那张不是 verify_task 核实到的 id
        let after = with_new_task(&before, "t_new1");
        let err = verify_agent_creation(&before, &after, "t_other").unwrap_err();
        assert!(err.contains("不一致"), "{err}");
        assert!(err.contains("t_new1") && err.contains("t_other"), "{err}");
    }

    #[test]
    fn verify_rejects_modified_or_deleted_existing_task() {
        let before = base_snapshot();

        let mut modified = with_new_task(&before, "t_new1");
        modified
            .tasks
            .get_mut("t_old1")
            .unwrap()
            .insert("status".to_string(), tcell("done"));
        let err = verify_agent_creation(&before, &modified, "t_new1").unwrap_err();
        assert!(err.contains("已有任务 t_old1 被修改"), "{err}");

        // 任意字段（不只是状态）变化都要抓到
        let mut title_changed = with_new_task(&before, "t_new1");
        title_changed
            .tasks
            .get_mut("t_old2")
            .unwrap()
            .insert("title".to_string(), tcell("被改标题"));
        let err = verify_agent_creation(&before, &title_changed, "t_new1").unwrap_err();
        assert!(err.contains("已有任务 t_old2 被修改"), "{err}");

        let mut deleted = with_new_task(&before, "t_new1");
        deleted.tasks.remove("t_old2");
        let err = verify_agent_creation(&before, &deleted, "t_new1").unwrap_err();
        assert!(err.contains("已有任务 t_old2 被删除"), "{err}");
    }

    #[test]
    fn verify_rejects_dependency_changes() {
        let before = base_snapshot();

        let mut added = with_new_task(&before, "t_new1");
        added
            .links
            .insert(("t_old2".to_string(), "t_old1".to_string()));
        let err = verify_agent_creation(&before, &added, "t_new1").unwrap_err();
        assert!(err.contains("依赖关系发生变化"), "{err}");
        assert!(err.contains("新增 1 条"), "{err}");

        let mut removed = with_new_task(&before, "t_new1");
        removed.links.clear();
        let err = verify_agent_creation(&before, &removed, "t_new1").unwrap_err();
        assert!(err.contains("依赖关系发生变化"), "{err}");
        assert!(err.contains("删除 1 条"), "{err}");

        // 连到新任务上的边同样不允许（建卡不应顺手建依赖）
        let mut linked_new = with_new_task(&before, "t_new1");
        linked_new
            .links
            .insert(("t_old1".to_string(), "t_new1".to_string()));
        let err = verify_agent_creation(&before, &linked_new, "t_new1").unwrap_err();
        assert!(err.contains("依赖关系发生变化"), "{err}");
    }

    #[test]
    fn verify_rejects_comment_changes() {
        let before = base_snapshot();

        let mut added = with_new_task(&before, "t_new1");
        added.comments.insert(
            row(&[
                ("task_id", "t_old2"),
                ("author", "agent"),
                ("body", "多评一句"),
            ]),
            1,
        );
        let err = verify_agent_creation(&before, &added, "t_new1").unwrap_err();
        assert!(err.contains("评论发生变化"), "{err}");
        assert!(err.contains("新增 1 条"), "{err}");

        let mut modified = with_new_task(&before, "t_new1");
        modified.comments.clear();
        modified.comments.insert(
            row(&[
                ("task_id", "t_old1"),
                ("author", "manong"),
                ("body", "被篡改的评论"),
            ]),
            1,
        );
        let err = verify_agent_creation(&before, &modified, "t_new1").unwrap_err();
        assert!(err.contains("评论发生变化"), "{err}");
        assert!(
            err.contains("新增 1 条") && err.contains("删除 1 条"),
            "{err}"
        );

        let mut deleted = with_new_task(&before, "t_new1");
        deleted.comments.clear();
        let err = verify_agent_creation(&before, &deleted, "t_new1").unwrap_err();
        assert!(err.contains("评论发生变化"), "{err}");
        assert!(err.contains("删除 1 条"), "{err}");
    }

    #[test]
    fn verify_rejects_existing_event_and_run_changes() {
        let before = base_snapshot();

        // 已有任务的已有事件被改 / 被删
        let mut ev_modified = with_new_task(&before, "t_new1");
        ev_modified
            .events
            .get_mut("e1")
            .unwrap()
            .insert("kind".to_string(), tcell("deleted"));
        let err = verify_agent_creation(&before, &ev_modified, "t_new1").unwrap_err();
        assert!(err.contains("已有任务 t_old1 的任务事件被修改"), "{err}");

        let mut ev_deleted = with_new_task(&before, "t_new1");
        ev_deleted.events.remove("e2");
        let err = verify_agent_creation(&before, &ev_deleted, "t_new1").unwrap_err();
        assert!(err.contains("已有任务 t_old2 的任务事件被删除"), "{err}");

        // 给已有任务 / 未知任务新增事件都不允许
        for task in ["t_old1", "t_ghost"] {
            let mut ev_extra = with_new_task(&before, "t_new1");
            ev_extra.events.insert(
                "e_extra".to_string(),
                row(&[("id", "e_extra"), ("task_id", task), ("kind", "edited")]),
            );
            let err = verify_agent_creation(&before, &ev_extra, "t_new1").unwrap_err();
            assert!(err.contains("额外任务事件"), "{err}");
            assert!(err.contains(task), "{err}");
        }

        // 已有任务的 run 被改 / 被删 / 被额外插入
        let mut run_modified = with_new_task(&before, "t_new1");
        run_modified
            .runs
            .get_mut("r1")
            .unwrap()
            .insert("status".to_string(), tcell("crashed"));
        let err = verify_agent_creation(&before, &run_modified, "t_new1").unwrap_err();
        assert!(err.contains("已有任务 t_old1 的运行记录被修改"), "{err}");

        let mut run_deleted = with_new_task(&before, "t_new1");
        run_deleted.runs.clear();
        let err = verify_agent_creation(&before, &run_deleted, "t_new1").unwrap_err();
        assert!(err.contains("运行记录被删除"), "{err}");

        let mut run_extra = with_new_task(&before, "t_new1");
        run_extra.runs.insert(
            "r_extra".to_string(),
            row(&[
                ("id", "r_extra"),
                ("task_id", "t_old2"),
                ("status", "running"),
            ]),
        );
        let err = verify_agent_creation(&before, &run_extra, "t_new1").unwrap_err();
        assert!(err.contains("额外运行记录"), "{err}");
    }

    #[test]
    fn parse_verified_task_requires_matching_id() {
        let stdout = r#"{"task":{"id":"t_abc123","title":"修登录页","status":"ready","assignee":"manong","project_id":"p_1"}}"#;
        let t = parse_verified_task(stdout, "t_abc123").unwrap();
        assert_eq!(t.id, "t_abc123");
        assert_eq!(t.title, "修登录页");
        assert_eq!(t.status, "ready");
        assert_eq!(t.assignee.as_deref(), Some("manong"));
        assert_eq!(t.project_id.as_deref(), Some("p_1"));

        // 顶层对象（没有 task 包一层）也支持
        let t = parse_verified_task(r#"{"id":"t_abc123","title":"x"}"#, "t_abc123").unwrap();
        assert_eq!(t.id, "t_abc123");

        let err = parse_verified_task(
            r#"{"task":{"id":"t_other1","title":"别的任务"}}"#,
            "t_abc123",
        )
        .unwrap_err();
        assert!(err.contains("不一致"), "{err}");
        assert!(
            err.contains("t_other1") && err.contains("t_abc123"),
            "{err}"
        );

        // 返回里缺 id 不能拿声称 id 兜底
        let err = parse_verified_task(r#"{"title":"缺 id"}"#, "t_abc123").unwrap_err();
        assert!(err.contains("没有任务编号"), "{err}");
        assert!(parse_verified_task("not json", "t_abc123").is_err());
    }

    #[test]
    fn snapshot_conn_reads_dynamic_columns_and_detects_changes() {
        let con = Connection::open_in_memory().unwrap();
        con.execute_batch(
            r#"
            CREATE TABLE tasks (
                id TEXT PRIMARY KEY, title TEXT, body TEXT, status TEXT,
                priority INTEGER, extra_future_col TEXT
            );
            CREATE TABLE task_links (
                parent_id TEXT, child_id TEXT, PRIMARY KEY (parent_id, child_id)
            );
            CREATE TABLE task_comments (
                task_id TEXT, author TEXT, body TEXT, created_at INTEGER
            );
            CREATE TABLE task_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT, run_id INTEGER,
                kind TEXT, payload TEXT, created_at INTEGER
            );
            CREATE TABLE task_runs (
                id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT, profile TEXT,
                status TEXT, outcome TEXT, started_at INTEGER, ended_at INTEGER,
                summary TEXT, error TEXT, metadata TEXT
            );
            INSERT INTO tasks VALUES ('t_a', '旧任务', '正文', 'todo', 1, NULL);
            INSERT INTO tasks VALUES ('t_b', '下游', '', 'ready', 0, 'x');
            INSERT INTO task_links VALUES ('t_a', 't_b');
            INSERT INTO task_comments VALUES ('t_a', 'me', '评论文本', 100);
            INSERT INTO task_events (task_id, run_id, kind, payload, created_at)
                VALUES ('t_a', 1, 'created', '{}', 100);
            INSERT INTO task_runs (task_id, profile, status, outcome, started_at, ended_at, summary, error, metadata)
                VALUES ('t_a', 'p', 'done', 'completed', 100, 200, 'ok', NULL, NULL);
            "#,
        )
        .unwrap();

        let before = snapshot_conn(&con).unwrap();
        assert_eq!(before.tasks.len(), 2);
        assert!(before
            .links
            .contains(&("t_a".to_string(), "t_b".to_string())));
        assert_eq!(before.comments.values().sum::<usize>(), 1);
        assert_eq!(before.events.len(), 1);
        assert_eq!(before.runs.len(), 1);
        // 动态列确实被采集进快照
        assert_eq!(
            before.tasks["t_b"].get("extra_future_col"),
            Some(&tcell("x"))
        );

        // 正常新增任务 + 新任务自己的 created 事件：通过
        con.execute_batch(
            r#"
            INSERT INTO tasks VALUES ('t_new', '新任务', '', 'todo', 0, NULL);
            INSERT INTO task_events (task_id, run_id, kind, payload, created_at)
                VALUES ('t_new', NULL, 'created', '{}', 300);
            "#,
        )
        .unwrap();
        let after = snapshot_conn(&con).unwrap();
        verify_agent_creation(&before, &after, "t_new").unwrap();

        // 改已有任务的任意一列（哪怕不是常见列）都要被抓到
        con.execute(
            "UPDATE tasks SET extra_future_col='changed' WHERE id='t_b'",
            [],
        )
        .unwrap();
        let modified = snapshot_conn(&con).unwrap();
        let err = verify_agent_creation(&before, &modified, "t_new").unwrap_err();
        assert!(err.contains("已有任务 t_b 被修改"), "{err}");
        con.execute("UPDATE tasks SET extra_future_col='x' WHERE id='t_b'", [])
            .unwrap();

        // 给已有任务多写一条事件（即使新任务也正常创建了）必须失败
        con.execute_batch(
            "INSERT INTO task_events (task_id, run_id, kind, payload, created_at)              VALUES ('t_a', NULL, 'edited', '{}', 301);",
        )
        .unwrap();
        let extra_event = snapshot_conn(&con).unwrap();
        let err = verify_agent_creation(&before, &extra_event, "t_new").unwrap_err();
        assert!(err.contains("额外任务事件"), "{err}");

        // 删已有任务的评论也必须失败
        con.execute("DELETE FROM task_comments WHERE task_id='t_a'", [])
            .unwrap();
        let comment_gone = snapshot_conn(&con).unwrap();
        // 评论校验在前，先命中评论变化
        let err = verify_agent_creation(&before, &comment_gone, "t_new").unwrap_err();
        assert!(err.contains("评论发生变化"), "{err}");
    }

    #[test]
    fn snapshot_fails_closed_when_required_tables_are_missing() {
        let con = Connection::open_in_memory().unwrap();
        con.execute_batch("CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT);")
            .unwrap();
        let err = snapshot_conn(&con).unwrap_err();
        assert!(err.contains("缺少表 task_links"), "{err}");
    }
}
