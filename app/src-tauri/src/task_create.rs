//! 新建 kanban 任务 —— FlowLens 唯一的写入路径。
//!
//! 不直接写 SQLite，而是调用本机 Hermes 官方 kanban CLI：
//!
//! ```text
//! hermes kanban --board <board> create --json --created-by flowlens
//!        [--body <说明>] [--assignee <负责人>] [--project <项目>]
//!        [--model <模型> [--provider <提供方>]] <标题>
//! ```
//!
//! 为什么走 CLI 而不是拉起一次大模型 Agent：实测 `hermes -z` 一次约 30 秒、
//! 消耗 token，还会把没指派的任务落成 blocked；而 `hermes kanban create` 就是
//! Hermes 本体写任务的同一入口（同一个库、同一套编号 / 事件 / 校验），不到 1 秒。
//! 参数以 argv 数组传入、不经过 shell，标题和说明里的引号 / 换行不会被当作命令。
//! CLI 的 stdout 是 JSON（任务对象），解析出 id / title / status 返回给前端。

use crate::cli::{self, CliError};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

pub const TITLE_MAX: usize = 200;
pub const BODY_MAX: usize = 4000;
const RUN_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CreatedTask {
    pub id: String,
    pub title: String,
    pub status: String,
    pub assignee: Option<String>,
    pub project_id: Option<String>,
}

/// 看板名称校验（两条写入路径共用）。
pub fn valid_board(board: &str) -> bool {
    let board = board.trim();
    !board.is_empty()
        && board
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// 校验并拼出 `hermes kanban ... create` 的完整参数（不含可执行文件本身）。
pub fn build_args(
    board: &str,
    title: &str,
    body: Option<&str>,
    assignee: Option<&str>,
    project: Option<&str>,
    model: Option<&str>,
    provider: Option<&str>,
) -> Result<Vec<String>, String> {
    let board = board.trim();
    if board.is_empty()
        || !board
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err("看板名称不合法".to_string());
    }
    let title = title.trim();
    if title.is_empty() {
        return Err("标题不能为空".to_string());
    }
    if title.chars().count() > TITLE_MAX {
        return Err(format!("标题太长（最多 {TITLE_MAX} 字）"));
    }
    if title.starts_with('-') {
        return Err("标题不能以 - 开头".to_string());
    }
    if title.contains('\n') || title.contains('\r') {
        return Err("标题不能换行".to_string());
    }

    let mut a: Vec<String> = vec![
        "kanban".to_string(),
        "--board".to_string(),
        board.to_string(),
        "create".to_string(),
        "--json".to_string(),
        "--created-by".to_string(),
        "flowlens".to_string(),
    ];

    if let Some(b) = body.map(str::trim).filter(|s| !s.is_empty()) {
        if b.chars().count() > BODY_MAX {
            return Err(format!("说明太长（最多 {BODY_MAX} 字）"));
        }
        a.push("--body".to_string());
        a.push(b.to_string());
    }
    if let Some(s) = assignee.map(str::trim).filter(|s| !s.is_empty()) {
        if !s
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        {
            return Err("负责人名称不合法".to_string());
        }
        a.push("--assignee".to_string());
        a.push(s.to_string());
    }
    if let Some(p) = project.map(str::trim).filter(|s| !s.is_empty()) {
        if p.starts_with('-') || p.chars().any(|c| c.is_whitespace() || c.is_control()) {
            return Err("项目标识不合法".to_string());
        }
        a.push("--project".to_string());
        a.push(p.to_string());
    }

    // 表单模式可选：固定这张卡的执行模型（worker 用 -m / --provider 覆盖，不改 profile 配置）
    let model = model.map(str::trim).filter(|s| !s.is_empty());
    let provider = provider.map(str::trim).filter(|s| !s.is_empty());
    if provider.is_some() && model.is_none() {
        return Err("指定 provider 前必须先指定模型".to_string());
    }
    if let Some(m) = model {
        if m.chars().count() > 160
            || m.starts_with('-')
            || m.chars().any(|c| c.is_whitespace() || c.is_control())
        {
            return Err("模型标识不合法".to_string());
        }
        a.push("--model".to_string());
        a.push(m.to_string());
        if let Some(p) = provider {
            if p.chars().count() > 80
                || p.starts_with('-')
                || !p.chars().all(|c| {
                    c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == ':' || c == '.'
                })
            {
                return Err("模型提供方不合法".to_string());
            }
            a.push("--provider".to_string());
            a.push(p.to_string());
        }
    }

    // 标题永远放在最后（CLI 的位置参数）
    a.push(title.to_string());
    Ok(a)
}

/// 从 CLI stdout 里解析任务对象（容忍 JSON 前面混进日志行）。
pub fn parse_created(out: &str) -> Result<CreatedTask, String> {
    let (Some(a), Some(b)) = (out.find('{'), out.rfind('}')) else {
        return Err(format!(
            "Hermes 返回内容无法解析：{}",
            out.trim().chars().take(160).collect::<String>()
        ));
    };
    if b < a {
        return Err("Hermes 返回内容无法解析".to_string());
    }
    let v: serde_json::Value = serde_json::from_str(&out[a..=b])
        .map_err(|e| format!("解析 Hermes 返回 JSON 失败：{e}"))?;
    let id = v
        .get("id")
        .and_then(|x| x.as_str())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Hermes 返回里没有任务编号".to_string())?;
    Ok(CreatedTask {
        id: id.to_string(),
        title: v
            .get("title")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string(),
        status: v
            .get("status")
            .and_then(|x| x.as_str())
            .unwrap_or("ready")
            .to_string(),
        assignee: v.get("assignee").and_then(|x| x.as_str()).map(String::from),
        project_id: v
            .get("project_id")
            .and_then(|x| x.as_str())
            .map(String::from),
    })
}

/// worker 身份变量：从 FlowLens 自己作为 Hermes worker 启动时继承下来，必须从所有
/// Hermes CLI 子进程中剥掉，否则 CLI 会按 worker 身份拒绝改动 / 把写入限制在别的任务上。
pub const WORKER_ENV_VARS: [&str; 4] = [
    "HERMES_KANBAN_TASK",
    "HERMES_KANBAN_DB",
    "HERMES_DELEGATED_CHILD_CONTEXT",
    "HERMES_KANBAN_BOARD",
];

/// 应用 CLI 环境清理 / 隔离（纯函数，`FLOWLENS_HOME` 显式传入便于单测）：
/// - 剥掉 [`WORKER_ENV_VARS`] 里的 worker 身份变量；
/// - `FLOWLENS_HOME` 去空白后非空时，把 `HERMES_KANBAN_HOME` 指到同一个根，
///   避免 CLI 写回真实 `~/.hermes`；未设置 / 纯空白时不覆盖既有值。
pub fn apply_cli_env(cmd: &mut Command, flowlens_home: Option<&str>) {
    for k in WORKER_ENV_VARS {
        cmd.env_remove(k);
    }
    if let Some(v) = flowlens_home.map(str::trim).filter(|s| !s.is_empty()) {
        cmd.env("HERMES_KANBAN_HOME", v);
    }
}

/// 本机 Hermes CLI 子进程环境（所有 Hermes CLI 调用统一经过这里）。
pub fn prepare_cli_env(cmd: &mut Command) {
    apply_cli_env(cmd, std::env::var("FLOWLENS_HOME").ok().as_deref());
}

/// 按平台列出用户主目录下常见的 Hermes 可执行文件候选（纯函数，便于单测）。
/// Windows 上可执行文件通常带 `.exe`（pip / pipx）或 `.cmd` / `.bat`（npm 包装），
/// 不能只查无后缀的 `hermes`。
fn hermes_home_candidates(home: &Path, windows: bool) -> Vec<PathBuf> {
    let dirs = [
        home.join(".local").join("bin"),
        home.join(".hermes")
            .join("hermes-agent")
            .join(".hermes")
            .join("bin"),
    ];
    let names: &[&str] = if windows {
        &["hermes.exe", "hermes.cmd", "hermes.bat", "hermes"]
    } else {
        &["hermes"]
    };
    let mut out = Vec::new();
    for dir in &dirs {
        for name in names {
            out.push(dir.join(name));
        }
    }
    out
}

/// 找本机 hermes 可执行文件（Finder / 开始菜单启动的 App PATH 很干净，不能只靠 `hermes`）。
pub fn hermes_bin() -> PathBuf {
    if let Ok(v) = std::env::var("FLOWLENS_HERMES_BIN") {
        if !v.trim().is_empty() {
            return PathBuf::from(v);
        }
    }
    if let Some(home) = crate::settings::home_dir() {
        for p in hermes_home_candidates(&home, cfg!(target_os = "windows")) {
            if p.is_file() {
                return p;
            }
        }
    }
    for c in ["/opt/homebrew/bin/hermes", "/usr/local/bin/hermes"] {
        if Path::new(c).is_file() {
            return PathBuf::from(c);
        }
    }
    PathBuf::from("hermes")
}

/// 真正创建任务：起 hermes 子进程，最多等 30 秒。
fn create_inner(
    board: &str,
    title: &str,
    body: Option<&str>,
    assignee: Option<&str>,
    project: Option<&str>,
    model: Option<&str>,
    provider: Option<&str>,
) -> Result<CreatedTask, String> {
    let args = build_args(board, title, body, assignee, project, model, provider)?;
    let bin = hermes_bin();
    let mut cmd = Command::new(&bin);
    prepare_cli_env(&mut cmd);
    cmd.args(&args);
    let out = cli::run(&mut cmd, RUN_TIMEOUT).map_err(|e| match e {
        CliError::Spawn(e) => format!("无法启动 Hermes（{}）：{e}", bin.display()),
        CliError::Wait(e) => format!("等待 Hermes 失败：{e}"),
        CliError::Read(e) => format!("读取 Hermes 输出失败：{e}"),
    })?;
    if out.timed_out {
        return Err("Hermes 创建任务超时（30 秒）".to_string());
    }
    if !out.success {
        let msg = out.stderr.trim();
        let msg = if msg.is_empty() {
            out.stdout.trim()
        } else {
            msg
        };
        return Err(format!(
            "Hermes 创建失败：{}",
            msg.chars().take(300).collect::<String>()
        ));
    }
    parse_created(&out.stdout)
}

/// 新建任务（含操作审计留痕，FlowLens-50）。
pub fn create(
    board: &str,
    title: &str,
    body: Option<&str>,
    assignee: Option<&str>,
    project: Option<&str>,
    model: Option<&str>,
    provider: Option<&str>,
) -> Result<CreatedTask, String> {
    let r = create_inner(board, title, body, assignee, project, model, provider);
    crate::audit::record("create_task", board, r.is_ok(), title);
    r
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 用真实子进程验证 `apply_cli_env` 写进 Command 的环境：worker 变量必须被 unset，
    /// FLOWLENS_HOME（非空）必须映射成 HERMES_KANBAN_HOME，未设置 / 纯空白时不覆盖既有值。
    #[cfg(unix)]
    #[test]
    fn apply_cli_env_strips_worker_vars_and_maps_flowlens_home() {
        const SCRIPT: &str = r#"
for name in HERMES_KANBAN_TASK HERMES_KANBAN_DB HERMES_DELEGATED_CHILD_CONTEXT HERMES_KANBAN_BOARD HERMES_KANBAN_HOME UNRELATED_VAR; do
  eval "is_set=\${$name+x}"
  if [ "$is_set" = x ]; then
    eval "value=\$$name"
    printf '%s=set:%s\n' "$name" "$value"
  else
    printf '%s=unset\n' "$name"
  fi
done
"#;

        fn probe(flowlens_home: Option<&str>) -> String {
            let mut cmd = Command::new("sh");
            cmd.args(["-c", SCRIPT])
                .env("HERMES_KANBAN_TASK", "t_12345678")
                .env("HERMES_KANBAN_DB", "/real/hermes/kanban.db")
                .env("HERMES_DELEGATED_CHILD_CONTEXT", "1")
                .env("HERMES_KANBAN_BOARD", "real-board")
                .env("HERMES_KANBAN_HOME", "/existing/home")
                .env("UNRELATED_VAR", "keep");
            apply_cli_env(&mut cmd, flowlens_home);
            let out = cmd.output().expect("应能启动 sh");
            assert!(
                out.status.success(),
                "{}",
                String::from_utf8_lossy(&out.stderr)
            );
            String::from_utf8_lossy(&out.stdout).into_owned()
        }

        let mapped = probe(Some("  /tmp/flowlens-home  "));
        for k in WORKER_ENV_VARS {
            assert!(
                mapped.contains(&format!("{k}=unset")),
                "{k} 应被清理：{mapped}"
            );
        }
        assert!(
            mapped.contains("HERMES_KANBAN_HOME=set:/tmp/flowlens-home"),
            "{mapped}"
        );
        assert!(mapped.contains("UNRELATED_VAR=set:keep"), "{mapped}");

        for none in [None, Some("   ")] {
            let kept = probe(none);
            for k in WORKER_ENV_VARS {
                assert!(kept.contains(&format!("{k}=unset")), "{k} 应被清理：{kept}");
            }
            assert!(
                kept.contains("HERMES_KANBAN_HOME=set:/existing/home"),
                "{kept}"
            );
        }
    }

    #[test]
    fn hermes_home_candidates_cover_platform_executable_names() {
        let home = Path::new("/Users/me");
        let unix = hermes_home_candidates(home, false);
        assert_eq!(unix.len(), 2);
        assert_eq!(unix[0], home.join(".local").join("bin").join("hermes"));
        assert_eq!(
            unix[1],
            home.join(".hermes")
                .join("hermes-agent")
                .join(".hermes")
                .join("bin")
                .join("hermes")
        );

        let win = hermes_home_candidates(home, true);
        // Windows 优先 .exe → .cmd → .bat → 无后缀
        assert_eq!(win[0], home.join(".local").join("bin").join("hermes.exe"));
        assert_eq!(win[1], home.join(".local").join("bin").join("hermes.cmd"));
        assert_eq!(win[2], home.join(".local").join("bin").join("hermes.bat"));
        assert!(win.contains(
            &home
                .join(".hermes")
                .join("hermes-agent")
                .join(".hermes")
                .join("bin")
                .join("hermes.exe")
        ));
    }

    #[test]
    fn args_basic_and_order() {
        let a = build_args("dev", "  修一下登录页  ", None, None, None, None, None).unwrap();
        assert_eq!(
            a,
            vec![
                "kanban",
                "--board",
                "dev",
                "create",
                "--json",
                "--created-by",
                "flowlens",
                "修一下登录页"
            ]
        );
    }

    #[test]
    fn args_with_all_fields_as_separate_argv() {
        let a = build_args(
            "dev",
            "标题 \"带引号\" $(rm -rf /)",
            Some("  第一行\n第二行  "),
            Some("manong"),
            Some("p_5e3b67a3"),
            Some("deepseek-reasoner"),
            Some("deepseek"),
        )
        .unwrap();
        // 标题 / 说明各占一个 argv，不经 shell，不会发生命令替换
        assert_eq!(a.last().unwrap(), "标题 \"带引号\" $(rm -rf /)");
        let bi = a.iter().position(|x| x == "--body").unwrap();
        assert_eq!(a[bi + 1], "第一行\n第二行");
        let ai = a.iter().position(|x| x == "--assignee").unwrap();
        assert_eq!(a[ai + 1], "manong");
        let pi = a.iter().position(|x| x == "--project").unwrap();
        assert_eq!(a[pi + 1], "p_5e3b67a3");
        let mi = a.iter().position(|x| x == "--model").unwrap();
        assert_eq!(a[mi + 1], "deepseek-reasoner");
        let pvi = a.iter().position(|x| x == "--provider").unwrap();
        assert_eq!(a[pvi + 1], "deepseek");
        assert_eq!(a.len(), 7 + 2 + 2 + 2 + 2 + 2 + 1);
    }

    #[test]
    fn args_validation() {
        assert!(build_args("", "t", None, None, None, None, None).is_err());
        assert!(build_args("dev;rm", "t", None, None, None, None, None).is_err());
        assert!(build_args("dev", "   ", None, None, None, None, None).is_err());
        assert!(build_args("dev", "-rf", None, None, None, None, None).is_err());
        assert!(build_args("dev", "a\nb", None, None, None, None, None).is_err());
        assert!(build_args(
            "dev",
            &"长".repeat(TITLE_MAX + 1),
            None,
            None,
            None,
            None,
            None
        )
        .is_err());
        assert!(build_args(
            "dev",
            "t",
            Some(&"x".repeat(BODY_MAX + 1)),
            None,
            None,
            None,
            None
        )
        .is_err());
        assert!(build_args("dev", "t", None, Some("a b"), None, None, None).is_err());
        assert!(build_args("dev", "t", None, None, Some("-p"), None, None).is_err());
        assert!(build_args("dev", "t", None, None, Some("p 1"), None, None).is_err());
        assert!(build_args("dev_1-x", "t", None, None, None, None, None).is_ok());
    }

    #[test]
    fn args_model_and_provider() {
        let a = build_args(
            "dev",
            "t",
            None,
            None,
            None,
            Some("  deepseek-reasoner "),
            Some("deepseek"),
        )
        .unwrap();
        let mi = a.iter().position(|x| x == "--model").unwrap();
        assert_eq!(a[mi + 1], "deepseek-reasoner");
        let pi = a.iter().position(|x| x == "--provider").unwrap();
        assert_eq!(a[pi + 1], "deepseek");
        assert_eq!(a.last().unwrap(), "t");

        // 本地 provider 的 custom:<name> 与带斜杠的模型 id 也能通过
        assert!(build_args(
            "dev",
            "t",
            None,
            None,
            None,
            Some("hf:lmstudio-community/Qwen4-35B-A3B-GGUF/Qwen4-35B-A3B-Q8_0.gguf"),
            Some("custom:magnitude"),
        )
        .is_ok());

        assert!(build_args("dev", "t", None, None, None, None, Some("deepseek")).is_err());
        assert!(build_args("dev", "t", None, None, None, Some("-m"), None).is_err());
        assert!(build_args("dev", "t", None, None, None, Some("a b"), None).is_err());
        assert!(build_args("dev", "t", None, None, None, Some("m"), Some("p;rm")).is_err());
    }

    #[test]
    fn parse_plain_and_noisy_json() {
        let raw = r#"{"id":"t_abc123","title":"修登录页","status":"ready","assignee":"manong","project_id":"p_1"}"#;
        let r = parse_created(raw).unwrap();
        assert_eq!(r.id, "t_abc123");
        assert_eq!(r.title, "修登录页");
        assert_eq!(r.status, "ready");
        assert_eq!(r.assignee.as_deref(), Some("manong"));
        assert_eq!(r.project_id.as_deref(), Some("p_1"));

        let noisy = format!("warming up...\n{}\ndone\n", raw);
        assert_eq!(parse_created(&noisy).unwrap().id, "t_abc123");

        let r = parse_created(r#"{"id":"t_x"}"#).unwrap();
        assert_eq!(r.assignee, None);
        assert_eq!(r.status, "ready");
        assert!(parse_created("no json here").is_err());
        assert!(parse_created(r#"{"title":"缺 id"}"#).is_err());
    }
}
