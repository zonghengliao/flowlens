//! 远程 Hermes 数据源：走 hermes 自带 HTTP API（Bearer session token），不用 SSH。
//!
//! 端点（hermes serve / dashboard 网关）：
//!   GET /api/plugins/kanban/boards
//!   GET /api/plugins/kanban/board?board=X&include_archived=1
//!   GET /api/plugins/kanban/projects?all_agents=true
//!   GET /api/plugins/kanban/tasks/{id}?board=X
//!   GET /api/plugins/kanban/stats?board=X
//!   GET /api/sessions/{id}
//!   GET /api/sessions/{id}/messages?limit=500&order=oldest
//!   GET /api/profiles/sessions?profile=all&order=recent&limit=200&archived=exclude&exclude_sources=cron
use crate::activity::{build_items, MsgRow};
use crate::model::*;
use crate::text::{ev_detail, trim_chars};
use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeSet, HashMap};
use std::time::{Duration, Instant};

const BAD_OUTCOMES: [&str; 7] = [
    "crashed",
    "timed_out",
    "gave_up",
    "spawn_failed",
    "rate_limited",
    "blocked",
    "reclaimed",
];
const ERROR_WINDOW_SECS: i64 = 24 * 3600;

/// 复评 P2-3：明文 http 会把 Bearer 令牌放在网络上传，只允许两类场景——
/// 本机回环（http://127.0.0.1 / localhost / [::1]）或用户显式勾选「允许明文连接」。
///
/// 从地址里取主机名（小写，去掉 userinfo、端口与 IPv6 方括号）。
pub fn url_host(base: &str) -> String {
    let b = base.trim();
    let after = match b.find("://") {
        Some(i) => &b[i + 3..],
        None => b,
    };
    let authority = after.split(['/', '?', '#']).next().unwrap_or("");
    let hostport = authority.rsplit('@').next().unwrap_or("");
    if let Some(rest) = hostport.strip_prefix('[') {
        return rest.split(']').next().unwrap_or("").to_ascii_lowercase();
    }
    hostport
        .split(':')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase()
}

/// 主机名是否本机回环（localhost / *.localhost / 127.0.0.0-8 / ::1）。
pub fn is_loopback_host(host: &str) -> bool {
    let h = host
        .trim_matches(|c| c == '[' || c == ']')
        .to_ascii_lowercase();
    h == "localhost" || h.ends_with(".localhost") || h == "::1" || h.starts_with("127.")
}

/// 明文 http 且主机不是本机回环 → 需要用户显式确认风险（UI 勾选后传 `allow_insecure=true`）。
pub fn needs_insecure_ack(base: &str) -> bool {
    let b = base.trim().to_ascii_lowercase();
    b.starts_with("http://") && !is_loopback_host(&url_host(base))
}

/// 校验地址的明文风险：未确认时拒绝并给出可操作提示。
pub fn check_insecure_ack(base: &str, allow_insecure: bool) -> Result<(), String> {
    if needs_insecure_ack(base) && !allow_insecure {
        return Err(format!(
            "明文 http 会把连接令牌明文发到 {}。请改用 https://，或确认这是可信内网并勾选「允许明文连接」",
            url_host(base)
        ));
    }
    Ok(())
}

pub struct Remote {
    pub base: String,
    pub token: String,
    client: reqwest::blocking::Client,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TestReport {
    pub ok: bool,
    pub latency_ms: u64,
    pub boards: i64,
    pub detail: String,
    pub base: String,
}

fn enc(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

fn js(v: &Value, k: &str) -> String {
    match v.get(k) {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Null) | None => String::new(),
        Some(other) => other.to_string(),
    }
}

fn ji(v: &Value, k: &str) -> Option<i64> {
    match v.get(k) {
        Some(Value::Number(n)) => n.as_i64().or_else(|| n.as_f64().map(|f| f as i64)),
        Some(Value::String(s)) => s.parse::<i64>().ok(),
        _ => None,
    }
}

fn jf(v: &Value, k: &str) -> f64 {
    match v.get(k) {
        Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0),
        Some(Value::String(s)) => s.parse::<f64>().unwrap_or(0.0),
        _ => 0.0,
    }
}

impl Remote {
    pub fn new(base: &str, token: &str, allow_insecure: bool) -> Result<Remote, String> {
        let base = base.trim().trim_end_matches('/').to_string();
        if base.is_empty() {
            return Err("远程模式未配置地址".to_string());
        }
        if !(base.starts_with("http://") || base.starts_with("https://")) {
            return Err("远程地址必须以 http:// 或 https:// 开头".to_string());
        }
        check_insecure_ack(&base, allow_insecure)?;
        let client = reqwest::blocking::Client::builder()
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(30))
            .no_proxy()
            .user_agent(format!("FlowLens/{}", env!("CARGO_PKG_VERSION")))
            .build()
            .map_err(|e| format!("初始化 HTTP 客户端失败：{e}"))?;
        Ok(Remote {
            base,
            token: token.trim().to_string(),
            client,
        })
    }

    fn get(&self, path: &str, timeout: Option<Duration>) -> Result<Value, String> {
        let url = format!("{}{}", self.base, path);
        let mut req = self.client.get(&url).header("Accept", "application/json");
        if !self.token.is_empty() {
            req = req.bearer_auth(&self.token);
        }
        if let Some(t) = timeout {
            req = req.timeout(t);
        }
        let resp = req.send().map_err(|e| {
            if e.is_connect() || e.is_timeout() {
                format!("无法连接远程 Hermes（{}）：连接失败或超时", self.base)
            } else {
                format!("请求远程 Hermes 失败：{e}")
            }
        })?;
        let st = resp.status();
        let code = st.as_u16();
        if code == 401 || code == 403 {
            return Err(
                "远程 Hermes 拒绝访问（401）：令牌无效或已过期，请在「连接设置」里更新".to_string(),
            );
        }
        if code == 404 {
            return Err(format!("远程 Hermes 不支持该接口（404）：{path}"));
        }
        if !st.is_success() {
            let body = resp.text().unwrap_or_default();
            return Err(format!(
                "远程 Hermes 返回 {}：{}",
                code,
                trim_chars(body.trim(), 200)
            ));
        }
        resp.json::<Value>()
            .map_err(|e| format!("解析远程响应失败：{e}"))
    }
}

/// 试连：校验地址 + 令牌，返回耗时和看板数。
pub fn test(url: &str, token: &str, allow_insecure: bool) -> Result<TestReport, String> {
    let r = Remote::new(url, token, allow_insecure)?;
    let t = Instant::now();
    let v = r.get("/api/plugins/kanban/boards", Some(Duration::from_secs(8)))?;
    let ms = t.elapsed().as_millis() as u64;
    let boards = v
        .get("boards")
        .and_then(|b| b.as_array())
        .map(|a| a.len())
        .unwrap_or(0) as i64;
    if v.get("boards").and_then(|b| b.as_array()).is_none() {
        return Err(
            "远程响应不是 kanban 看板接口（缺少 boards 字段）——地址是否指向 Hermes dashboard？"
                .to_string(),
        );
    }
    Ok(TestReport {
        ok: true,
        latency_ms: ms,
        boards,
        detail: format!("已连接 · {} 个看板 · {} ms", boards, ms),
        base: r.base.clone(),
    })
}

pub fn list_boards(r: &Remote) -> Result<Vec<BoardInfo>, String> {
    let v = r.get("/api/plugins/kanban/boards", None)?;
    let arr = v
        .get("boards")
        .and_then(|b| b.as_array())
        .cloned()
        .unwrap_or_default();
    let mut out: Vec<BoardInfo> = Vec::new();
    for b in arr {
        if b.get("archived").and_then(|x| x.as_bool()).unwrap_or(false) {
            continue;
        }
        let slug = js(&b, "slug");
        if slug.is_empty() {
            continue;
        }
        let mut statuses: Vec<StatusCount> = Vec::new();
        if let Some(map) = b.get("counts").and_then(|c| c.as_object()) {
            for (k, val) in map {
                let c = val.as_i64().unwrap_or(0);
                if c > 0 {
                    statuses.push(StatusCount {
                        status: k.clone(),
                        count: c,
                    });
                }
            }
        }
        statuses.sort_by_key(|a| std::cmp::Reverse(a.count));
        out.push(BoardInfo {
            slug,
            path: format!("{} · 远程", r.base),
            statuses,
        });
    }
    Ok(out)
}

pub fn list_projects(r: &Remote, board: &str) -> Result<Vec<ProjectInfo>, String> {
    let mut v = r.get("/api/plugins/kanban/projects?all_agents=true", None)?;
    if v.get("projects")
        .and_then(|p| p.as_array())
        .map(|a| a.is_empty())
        .unwrap_or(true)
    {
        v = r.get("/api/plugins/kanban/projects", None)?;
    }
    let arr = v
        .get("projects")
        .and_then(|p| p.as_array())
        .cloned()
        .unwrap_or_default();
    let mut all: Vec<ProjectInfo> = Vec::new();
    let mut seen: BTreeSet<String> = BTreeSet::new();
    for p in arr {
        let id = js(&p, "id");
        if id.is_empty() || !seen.insert(id.clone()) {
            continue;
        }
        let slug = {
            let s = js(&p, "slug");
            if s.is_empty() {
                id.clone()
            } else {
                s
            }
        };
        let name = {
            let n = js(&p, "name");
            if n.is_empty() {
                id.clone()
            } else {
                n
            }
        };
        all.push(ProjectInfo {
            id,
            slug,
            name,
            primary_path: js(&p, "primary_path"),
            board_slug: String::new(),
            profile: js(&p, "profile"),
        });
    }
    let boards = r.get("/api/plugins/kanban/boards", None)?;
    let meta = boards
        .get("boards")
        .and_then(|b| b.as_array())
        .and_then(|bs| bs.iter().find(|b| js(b, "slug") == board));
    let mut task_projects: Vec<String> = Vec::new();
    if let Ok(bd) = r.get(
        &format!(
            "/api/plugins/kanban/board?board={}&include_archived=1",
            enc(board)
        ),
        Some(Duration::from_secs(15)),
    ) {
        if let Some(cols) = bd.get("columns").and_then(|c| c.as_array()) {
            for col in cols {
                if let Some(ts) = col.get("tasks").and_then(|t| t.as_array()) {
                    for t in ts {
                        let pid = js(t, "project_id");
                        if !pid.is_empty() && !task_projects.contains(&pid) {
                            task_projects.push(pid);
                        }
                    }
                }
            }
        }
    }
    Ok(filter_projects_for_board(&all, board, meta, &task_projects))
}

/// 从 owner_admitted 的 db 路径里取 profile 名：.../profiles/<name>/state.db
fn profile_from_db(db: &str) -> String {
    let norm = db.replace('\\', "/");
    let parts: Vec<&str> = norm.split('/').collect();
    for i in 0..parts.len() {
        if parts[i] == "profiles" && i + 1 < parts.len() {
            return parts[i + 1].to_string();
        }
    }
    String::new()
}

struct Row {
    id: String,
    title: String,
    body: String,
    status: String,
    assignee: String,
    /// 看板接口返回的任务优先级（缺省按 0 处理）
    priority: i64,
    created_at: i64,
    started_at: Option<i64>,
    completed_at: Option<i64>,
    current_run_id: Option<i64>,
    workspace: String,
    branch: String,
    project_id: String,
    result: String,
    has_links: bool,
}

fn parse_row(v: &Value) -> Row {
    let lc = v.get("link_counts");
    let has_links = match lc {
        Some(x) => ji(x, "parents").unwrap_or(0) + ji(x, "children").unwrap_or(0) > 0,
        None => true,
    };
    Row {
        id: js(v, "id"),
        title: js(v, "title"),
        body: js(v, "body"),
        status: js(v, "status"),
        assignee: js(v, "assignee"),
        priority: ji(v, "priority").unwrap_or(0),
        created_at: ji(v, "created_at").unwrap_or(0),
        started_at: ji(v, "started_at"),
        completed_at: ji(v, "completed_at"),
        current_run_id: ji(v, "current_run_id"),
        workspace: js(v, "workspace_path"),
        branch: js(v, "branch_name"),
        project_id: js(v, "project_id"),
        result: js(v, "result"),
        has_links,
    }
}

struct Detail {
    runs: Vec<Run>,
    events: Vec<Value>,
    comments: Vec<Value>,
    parents: Vec<String>,
    children: Vec<String>,
}

fn fetch_detail(r: &Remote, board: &str, task_id: &str) -> Result<Detail, String> {
    let v = r.get(
        &format!(
            "/api/plugins/kanban/tasks/{}?board={}",
            enc(task_id),
            enc(board)
        ),
        None,
    )?;
    let runs: Vec<Run> = v
        .get("runs")
        .and_then(|x| x.as_array())
        .map(|a| {
            a.iter()
                .map(|x| Run {
                    id: ji(x, "id").unwrap_or(0),
                    profile: js(x, "profile"),
                    status: js(x, "status"),
                    outcome: js(x, "outcome"),
                    started_at: ji(x, "started_at"),
                    ended_at: ji(x, "ended_at"),
                    summary: trim_chars(&js(x, "summary"), 600),
                    error: trim_chars(&js(x, "error"), 300),
                })
                .collect()
        })
        .unwrap_or_default();
    let events = v
        .get("events")
        .and_then(|x| x.as_array())
        .cloned()
        .unwrap_or_default();
    let comments = v
        .get("comments")
        .and_then(|x| x.as_array())
        .cloned()
        .unwrap_or_default();
    let links = v.get("links");
    let parents = links
        .and_then(|l| l.get("parents"))
        .and_then(|x| x.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|s| s.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();
    let children = links
        .and_then(|l| l.get("children"))
        .and_then(|x| x.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|s| s.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();
    Ok(Detail {
        runs,
        events,
        comments,
        parents,
        children,
    })
}

fn payload_obj(v: Option<&Value>) -> serde_json::Map<String, Value> {
    match v {
        Some(Value::Object(m)) => m.clone(),
        Some(Value::String(s)) => serde_json::from_str::<Value>(s)
            .ok()
            .and_then(|x| x.as_object().cloned())
            .unwrap_or_default(),
        _ => serde_json::Map::new(),
    }
}

fn build_remote_activity(
    r: &Remote,
    sid: &str,
    profile: &str,
    db: &str,
    task_id: &str,
    run_id: i64,
    workspace: &str,
) -> Result<Activity, String> {
    let pq = if profile.is_empty() {
        String::new()
    } else {
        format!("profile={}&", enc(profile))
    };
    let msgs = r.get(
        &format!(
            "/api/sessions/{}/messages?{}limit=500&order=oldest",
            enc(sid),
            pq
        ),
        None,
    )?;
    let rows: Vec<MsgRow> = msgs
        .get("messages")
        .and_then(|m| m.as_array())
        .map(|a| {
            a.iter()
                .filter(|m| m.get("active").and_then(|x| x.as_bool()).unwrap_or(true))
                .map(|m| MsgRow {
                    mid: ji(m, "id").unwrap_or(0),
                    role: js(m, "role"),
                    tool_call_id: m
                        .get("tool_call_id")
                        .and_then(|x| x.as_str())
                        .map(|s| s.to_string()),
                    content: m
                        .get("content")
                        .and_then(|x| x.as_str())
                        .map(|s| s.to_string()),
                    tool_calls: m
                        .get("tool_calls")
                        .and_then(|x| x.as_array())
                        .filter(|a| !a.is_empty())
                        .map(|a| Value::Array(a.clone()).to_string()),
                    ts: jf(m, "timestamp"),
                })
                .collect()
        })
        .unwrap_or_default();
    let (items, stats) = build_items(rows, workspace);
    let total = items.len();

    let meta = r
        .get(
            &format!(
                "/api/sessions/{}{}",
                enc(sid),
                if profile.is_empty() {
                    String::new()
                } else {
                    format!("?profile={}", enc(profile))
                }
            ),
            None,
        )
        .ok()
        .and_then(|v| {
            // 可能包了一层 {session: {...}}，也可能直接是会话对象
            let s = v.get("session").cloned().unwrap_or(v.clone());
            let has_any = s.get("id").is_some() || s.get("message_count").is_some();
            if !has_any {
                return None;
            }
            Some(SessionMeta {
                last_activity_at: jf(&s, "last_activity_at"),
                last_activity_desc: js(&s, "last_activity_description"),
                message_count: ji(&s, "message_count").unwrap_or(0),
                tool_call_count: ji(&s, "tool_call_count").unwrap_or(0),
                ended: s.get("ended_at").map(|x| !x.is_null()).unwrap_or(false),
                model: js(&s, "model"),
            })
        });

    Ok(Activity {
        task_id: task_id.to_string(),
        run_id: Some(run_id),
        session_id: sid.to_string(),
        db: db.to_string(),
        items,
        stats,
        total,
        session: meta,
    })
}

pub fn get_flow(r: &Remote, board: &str, project_id: &str) -> Result<Flow, String> {
    let project = list_projects(r, board)
        .ok()
        .and_then(|v| v.into_iter().find(|p| p.id == project_id))
        .unwrap_or_else(|| ProjectInfo {
            id: project_id.to_string(),
            slug: project_id.to_string(),
            name: project_id.to_string(),
            primary_path: String::new(),
            board_slug: board.to_string(),
            profile: String::new(),
        });

    let bv = r.get(
        &format!(
            "/api/plugins/kanban/board?board={}&include_archived=1",
            enc(board)
        ),
        None,
    )?;
    let mut all_rows: HashMap<String, Row> = HashMap::new();
    if let Some(cols) = bv.get("columns").and_then(|c| c.as_array()) {
        for c in cols {
            if let Some(tasks) = c.get("tasks").and_then(|t| t.as_array()) {
                for t in tasks {
                    let row = parse_row(t);
                    if !row.id.is_empty() {
                        all_rows.insert(row.id.clone(), row);
                    }
                }
            }
        }
    }

    let mut trows: Vec<Row> = all_rows
        .values()
        .filter(|x| x.project_id == project_id)
        .map(|x| Row {
            id: x.id.clone(),
            title: x.title.clone(),
            body: x.body.clone(),
            status: x.status.clone(),
            assignee: x.assignee.clone(),
            priority: x.priority,
            created_at: x.created_at,
            started_at: x.started_at,
            completed_at: x.completed_at,
            current_run_id: x.current_run_id,
            workspace: x.workspace.clone(),
            branch: x.branch.clone(),
            project_id: x.project_id.clone(),
            result: x.result.clone(),
            has_links: x.has_links,
        })
        .collect();
    trows.sort_by_key(|x| x.created_at);

    // 链接：看板行不带 link id，只有 link_counts —— 对可能有链接的任务逐个取详情
    let mut edges: Vec<Edge> = Vec::new();
    let mut boundary_ids: BTreeSet<String> = BTreeSet::new();
    let ids: BTreeSet<String> = trows.iter().map(|t| t.id.clone()).collect();

    // 详情：项目内任务全取（runs/events/comments/links）；边界节点单独补齐
    let mut details: HashMap<String, Detail> = HashMap::new();
    for t in &trows {
        if !t.has_links {
            // 没有链接的子任务也仍需要 runs/events/comments → 一样取详情，但数据量小
        }
        match fetch_detail(r, board, &t.id) {
            Ok(d) => {
                for p in &d.parents {
                    let pi = ids.contains(p);
                    let ci = true;
                    edges.push(Edge {
                        source: p.clone(),
                        target: t.id.clone(),
                        boundary: !pi && ci,
                    });
                    if !pi {
                        boundary_ids.insert(p.clone());
                    }
                }
                for c in &d.children {
                    let ci = ids.contains(c);
                    edges.push(Edge {
                        source: t.id.clone(),
                        target: c.clone(),
                        boundary: !ci,
                    });
                    if !ci {
                        boundary_ids.insert(c.clone());
                    }
                }
                details.insert(t.id.clone(), d);
            }
            Err(e) => {
                // 单个任务详情失败不阻断整图，但如果是鉴权/连接错误就直接上报
                if e.contains("401") || e.contains("无法连接") {
                    return Err(e);
                }
            }
        }
    }
    // 去重（同一对父子可能从两边各看一遍）
    let mut seen_edge: BTreeSet<(String, String)> = BTreeSet::new();
    edges.retain(|e| seen_edge.insert((e.source.clone(), e.target.clone())));

    let mut brows: Vec<Row> = Vec::new();
    for bid in &boundary_ids {
        if ids.contains(bid) {
            continue;
        }
        if let Some(x) = all_rows.get(bid) {
            brows.push(Row {
                id: x.id.clone(),
                title: x.title.clone(),
                body: x.body.clone(),
                status: x.status.clone(),
                assignee: x.assignee.clone(),
                priority: x.priority,
                created_at: x.created_at,
                started_at: x.started_at,
                completed_at: x.completed_at,
                current_run_id: x.current_run_id,
                workspace: x.workspace.clone(),
                branch: x.branch.clone(),
                project_id: x.project_id.clone(),
                result: x.result.clone(),
                has_links: x.has_links,
            });
        }
    }
    brows.sort_by_key(|x| x.created_at);

    let mut owner_adm: HashMap<(String, i64), serde_json::Map<String, Value>> = HashMap::new();
    let mut nodes: Vec<Node> = Vec::new();
    for (r_i, row) in trows.iter().chain(brows.iter()).enumerate() {
        let is_boundary = r_i >= trows.len();
        let det = details.get(&row.id);
        let runs: Vec<Run> = det.map(|d| d.runs.clone()).unwrap_or_default();
        let failures = runs
            .iter()
            .filter(|x| BAD_OUTCOMES.contains(&x.outcome.as_str()))
            .count() as i64;
        let summary = runs
            .iter()
            .rev()
            .find(|x| x.outcome == "completed" && !x.summary.is_empty())
            .map(|x| x.summary.clone())
            .or_else(|| {
                runs.last().and_then(|x| {
                    if BAD_OUTCOMES.contains(&x.outcome.as_str()) && !x.error.is_empty() {
                        Some(x.error.clone())
                    } else if !x.summary.is_empty() {
                        Some(x.summary.clone())
                    } else {
                        None
                    }
                })
            })
            .unwrap_or_default();
        let orphan = row.status == "running"
            && match row.current_run_id {
                Some(cr) => runs
                    .iter()
                    .find(|x| x.id == cr)
                    .map(|x| x.ended_at.is_some())
                    .unwrap_or(false),
                None => false,
            };

        let mut events: Vec<Ev> = Vec::new();
        let mut comments: Vec<Comment> = Vec::new();
        let mut event_total: i64 = 0;
        if let Some(d) = det {
            let mut evs: Vec<&Value> = d
                .events
                .iter()
                .filter(|e| js(e, "kind") != "heartbeat")
                .filter(|e| e.get("active").and_then(|x| x.as_bool()).unwrap_or(true))
                .collect();
            evs.sort_by_key(|e| ji(e, "id").unwrap_or(0));
            for e in &evs {
                if js(e, "kind") == "owner_admitted" {
                    if let Some(rid) = ji(e, "run_id") {
                        let map = payload_obj(e.get("payload"));
                        owner_adm.insert((row.id.clone(), rid), map);
                    }
                }
            }
            events.extend(evs.iter().map(|e| ev_from_value(e)));
            event_total = events.len() as i64;
            if events.len() > 60 {
                events = events.split_off(events.len() - 60);
            }
            for c in &d.comments {
                comments.push(Comment {
                    author: js(c, "author"),
                    ts: ji(c, "created_at").unwrap_or(0),
                    body: trim_chars(&js(c, "body"), 1200),
                });
            }
        }

        nodes.push(Node {
            id: row.id.clone(),
            title: row.title.clone(),
            status: row.status.clone(),
            assignee: row.assignee.clone(),
            priority: row.priority,
            created_at: row.created_at,
            started_at: row.started_at,
            completed_at: row.completed_at,
            current_run_id: row.current_run_id,
            failures,
            run_count: runs.len() as i64,
            boundary: is_boundary,
            orphan,
            body: trim_chars(&row.body, 1500),
            workspace: row.workspace.clone(),
            branch: row.branch.clone(),
            summary: trim_chars(&summary, 400),
            result: trim_chars(&row.result, 400),
            runs,
            events,
            event_total,
            comments,
            // 远程模式拿不到本机 state.db，用量留空
            usage: None,
        });
    }

    // 运行中任务的活动流：owner_admitted → HTTP 拉会话消息
    let mut activity: Option<Activity> = None;
    for n in &nodes {
        if n.status != "running" || n.orphan {
            continue;
        }
        let Some(cr) = n.current_run_id else { continue };
        let Some(payload) = owner_adm.get(&(n.id.clone(), cr)) else {
            continue;
        };
        let db = payload
            .get("db")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string();
        let sid = payload
            .get("session_id")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string();
        if sid.is_empty() || db.is_empty() {
            continue;
        }
        let prof = profile_from_db(&db);
        if let Ok(act) = build_remote_activity(r, &sid, &prof, &db, &n.id, cr, &n.workspace) {
            if !act.items.is_empty() || act.session.is_some() {
                activity = Some(act);
                break;
            }
        }
    }

    Ok(Flow {
        board: board.to_string(),
        board_path: format!("{} · 远程", r.base),
        project,
        generated_at: now_ts(),
        nodes,
        edges,
        activity,
    })
}

/// 远程事件 → 界面 Ev（与 get_flow / 事件分页共用一套映射，避免两处走样）。
fn ev_from_value(e: &Value) -> Ev {
    let kind = js(e, "kind");
    let map = payload_obj(e.get("payload"));
    Ev {
        id: ji(e, "id"),
        label: event_label(&kind).to_string(),
        tone: event_tone(&kind).to_string(),
        ts: ji(e, "created_at").unwrap_or(0),
        run_id: ji(e, "run_id"),
        detail: ev_detail(&kind, &map),
        st: event_status(&kind, &map),
        kind,
    }
}

/// 把远程 `/tasks/{id}` 的全量事件按本机 `task_events` 的口径切一页（纯函数）：
/// 去掉 heartbeat 与非 active 事件；`total` = 过滤后总数（与游标无关）；
/// `before_id` 只留 id 更小的（向前翻）；返回 id 降序的一页，`has_more` = 还有更早的。
fn slice_events(raw: &[Value], before_id: Option<i64>, limit: usize) -> TaskEventsPage {
    let mut evs: Vec<Ev> = raw
        .iter()
        .filter(|e| js(e, "kind") != "heartbeat")
        .filter(|e| e.get("active").and_then(|x| x.as_bool()).unwrap_or(true))
        .map(ev_from_value)
        .collect();
    let total = evs.len() as i64;
    evs.sort_by_key(|e| e.id.unwrap_or(0));
    if let Some(b) = before_id {
        evs.retain(|e| e.id.is_some_and(|id| id < b));
    }
    let mut page: Vec<Ev> = evs.into_iter().rev().collect();
    let has_more = page.len() > limit;
    page.truncate(limit);
    TaskEventsPage {
        events: page,
        total,
        has_more,
    }
}

/// 远程抽屉事件分页：远程接口没有分页参数，`/tasks/{id}` 一次返回该任务全部事件，
/// 这里按其 id 做与本机一致的向前切片（只读、不造数）。
pub fn task_events(
    r: &Remote,
    board: &str,
    task_id: &str,
    before_id: Option<i64>,
    limit: Option<u32>,
) -> Result<TaskEventsPage, String> {
    let d = fetch_detail(r, board, task_id)?;
    let lim = limit.unwrap_or(100).clamp(1, 500) as usize;
    Ok(slice_events(&d.events, before_id, lim))
}

fn hash_str(s: &str) -> String {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    s.hash(&mut h);
    format!("{:016x}", h.finish())
}

/// 远程轮询指纹：只打小接口（/stats + /workers/active + /boards），不拉整板。
pub fn flow_rev(r: &Remote, board: &str, project_id: &str) -> Result<String, String> {
    let stats = r.get(
        &format!("/api/plugins/kanban/stats?board={}", enc(board)),
        None,
    )?;
    let workers = r.get(
        &format!("/api/plugins/kanban/workers/active?board={}", enc(board)),
        None,
    )?;
    let boards = r.get("/api/plugins/kanban/boards", None)?;
    let mut parts: Vec<String> = Vec::new();
    parts.push(format!("p={}", project_id));
    parts.push(format!(
        "s={}",
        stats.get("by_status").cloned().unwrap_or(Value::Null)
    ));
    parts.push(format!(
        "a={}",
        stats.get("by_assignee").cloned().unwrap_or(Value::Null)
    ));
    if let Some(ws) = workers.get("workers").and_then(|w| w.as_array()) {
        for w in ws {
            parts.push(format!(
                "w={},{},{},{}",
                js(w, "task_id"),
                js(w, "run_id"),
                js(w, "task_status"),
                js(w, "last_heartbeat_at")
            ));
        }
    }
    if let Some(bs) = boards.get("boards").and_then(|b| b.as_array()) {
        for b in bs {
            if js(b, "slug") == board {
                parts.push(format!(
                    "c={}",
                    b.get("counts").cloned().unwrap_or(Value::Null)
                ));
            }
        }
    }
    // counts 只在状态/数量变化时变；改标题、改描述等编辑要另看事件号，否则非运行任务改字不会刷新。
    if let Some(ev) = board_event_id(r, board) {
        parts.push(format!("ev={ev}"));
    }
    Ok(hash_str(&parts.join("|")))
}

/// 看板最新事件号（每 20 秒最多拉一次 board，避免 1.5 秒轮询把整板拖垮）。
fn board_event_id(r: &Remote, board: &str) -> Option<i64> {
    static CACHE: std::sync::OnceLock<std::sync::Mutex<HashMap<String, (Instant, i64)>>> =
        std::sync::OnceLock::new();
    let key = format!("{}|{}", r.base, board);
    let cache = CACHE.get_or_init(|| std::sync::Mutex::new(HashMap::new()));
    if let Ok(guard) = cache.lock() {
        if let Some((at, id)) = guard.get(&key) {
            if at.elapsed() < Duration::from_secs(20) {
                return Some(*id);
            }
        }
    }
    let path = format!("/api/plugins/kanban/board?board={}", enc(board));
    let id = match r.get(&path, Some(Duration::from_secs(15))) {
        Ok(v) => ji(&v, "latest_event_id").unwrap_or(0),
        Err(_) => return None,
    };
    if let Ok(mut guard) = cache.lock() {
        guard.insert(key, (Instant::now(), id));
    }
    Some(id)
}

/// 远程项目列表拿不到 board_slug；用板元数据 project_id + 该板任务里出现的 project_id 分板。
pub fn filter_projects_for_board(
    all: &[ProjectInfo],
    board: &str,
    meta: Option<&Value>,
    task_projects: &[String],
) -> Vec<ProjectInfo> {
    let mut want: BTreeSet<String> = task_projects.iter().cloned().collect();
    let mut board_pid = String::new();
    let mut board_pname = String::new();
    let mut board_prof = String::new();
    if let Some(m) = meta {
        board_pid = js(m, "project_id");
        board_pname = js(m, "project_name");
        board_prof = js(m, "project_profile");
        if !board_pid.is_empty() {
            want.insert(board_pid.clone());
        }
    }
    let mut out: Vec<ProjectInfo> = all
        .iter()
        .filter(|p| want.contains(&p.id))
        .cloned()
        .collect();
    for p in &mut out {
        p.board_slug = board.to_string();
    }
    if out.is_empty() && !board_pname.is_empty() {
        let id = if !board_pid.is_empty() {
            board_pid
        } else {
            format!("board:{board}")
        };
        out.push(ProjectInfo {
            id: id.clone(),
            slug: id,
            name: board_pname,
            primary_path: String::new(),
            board_slug: board.to_string(),
            profile: board_prof,
        });
    }
    out.sort_by_cached_key(|a| a.name.to_lowercase());
    out
}

pub fn list_live(r: &Remote, boards: &[String]) -> Result<LiveData, String> {
    let now = now_ts() as i64;
    let cutoff = now - ERROR_WINDOW_SECS;
    let pq = if boards.is_empty() {
        "/api/plugins/kanban/workers/active".to_string()
    } else {
        format!(
            "/api/plugins/kanban/workers/active?board={}",
            enc(&boards[0])
        )
    };
    let mut title_task: HashMap<String, String> = HashMap::new();
    let mut btitles: Vec<String> = boards.to_vec();
    if btitles.is_empty() {
        btitles.push(String::new());
    }
    for b in &btitles {
        let path = if b.is_empty() {
            "/api/plugins/kanban/workers/active".to_string()
        } else {
            format!("/api/plugins/kanban/workers/active?board={}", enc(b))
        };
        if let Ok(w) = r.get(&path, Some(Duration::from_secs(8))) {
            if let Some(arr) = w.get("workers").and_then(|x| x.as_array()) {
                for x in arr {
                    let t = js(x, "task_title").trim().to_string();
                    let id = js(x, "task_id");
                    if !t.is_empty() && !id.is_empty() {
                        title_task.entry(t).or_insert(id);
                    }
                }
            }
        }
    }
    let _ = pq;

    let v = r.get(
        "/api/profiles/sessions?profile=all&order=recent&limit=200&archived=exclude&exclude_sources=cron",
        None,
    )?;
    let arr = v
        .get("sessions")
        .and_then(|s| s.as_array())
        .cloned()
        .unwrap_or_default();
    let mut running: Vec<LiveSession> = Vec::new();
    let mut errors: Vec<LiveSession> = Vec::new();
    for s in arr {
        let is_active = s
            .get("is_active")
            .and_then(|x| x.as_bool())
            .unwrap_or(false);
        let sid = js(&s, "id");
        if sid.is_empty() {
            continue;
        }
        let title = js(&s, "title").trim().to_string();
        let source = js(&s, "source");
        let started_at = jf(&s, "started_at") as i64;
        let activity_at = {
            let a = jf(&s, "last_activity_at") as i64;
            if a > 0 {
                a
            } else {
                started_at
            }
        };
        let end_reason = js(&s, "end_reason");
        let task_id = if source == "kanban" && !title.is_empty() {
            title_task.get(&title).cloned()
        } else {
            None
        };
        if is_active {
            let d = js(&s, "last_activity_description").trim().to_string();
            running.push(
                LiveSession {
                    profile: js(&s, "profile"),
                    session_id: sid,
                    title,
                    source,
                    model: js(&s, "model"),
                    state: "running".to_string(),
                    detail: if d.is_empty() {
                        "运行中…".to_string()
                    } else {
                        d
                    },
                    started_at,
                    activity_at,
                    task_id,
                    harness: String::new(),
                    harness_label: String::new(),
                    provider: String::new(),
                }
                .with_harness(),
            );
        } else if end_reason.eq_ignore_ascii_case("error")
            || end_reason.eq_ignore_ascii_case("failed")
        {
            if activity_at < cutoff {
                continue;
            }
            errors.push(
                LiveSession {
                    profile: js(&s, "profile"),
                    session_id: sid,
                    title,
                    source,
                    model: js(&s, "model"),
                    state: "error".to_string(),
                    detail: "运行失败".to_string(),
                    started_at,
                    activity_at,
                    task_id,
                    harness: String::new(),
                    harness_label: String::new(),
                    provider: String::new(),
                }
                .with_harness(),
            );
        }
    }
    running.sort_by_key(|a| std::cmp::Reverse(a.activity_at));
    errors.sort_by_key(|a| std::cmp::Reverse(a.activity_at));
    let scanned = v
        .get("profile_totals")
        .and_then(|p| p.as_object())
        .map(|m| m.len() as i64)
        .unwrap_or(0);
    Ok(LiveData {
        running,
        errors,
        generated_at: now,
        profiles_scanned: scanned,
        errors_note: Some("远程接口不提供失败回合明细，报错会话仅本地模式可见".to_string()),
    })
}

/// 远程轻量体检（FlowLens-55）：一次性读看板接口，回报延迟 + 各状态任务计数。
/// 只读；不碰本机数据库/日志。字段与本地 `doctor` 的队列口径一致（ready = ready/todo）。
#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BoardProbe {
    pub latency_ms: u64,
    pub total: i64,
    pub running: i64,
    pub blocked: i64,
    pub ready: i64,
    pub done: i64,
    pub cancelled: i64,
    pub archived: i64,
    pub other: i64,
}

/// 从看板接口响应里数状态（纯函数，便于单测）。
pub fn count_board_payload(v: &Value) -> BoardProbe {
    let mut p = BoardProbe::default();
    if let Some(cols) = v.get("columns").and_then(|c| c.as_array()) {
        for c in cols {
            if let Some(tasks) = c.get("tasks").and_then(|t| t.as_array()) {
                for t in tasks {
                    let row = parse_row(t);
                    if row.id.is_empty() {
                        continue;
                    }
                    p.total += 1;
                    match row.status.as_str() {
                        "running" => p.running += 1,
                        "blocked" => p.blocked += 1,
                        "ready" | "todo" => p.ready += 1,
                        "done" => p.done += 1,
                        "cancelled" => p.cancelled += 1,
                        "archived" => p.archived += 1,
                        _ => p.other += 1,
                    }
                }
            }
        }
    }
    p
}

pub fn board_probe(r: &Remote, board: &str) -> Result<BoardProbe, String> {
    let t0 = std::time::Instant::now();
    let v = r.get(
        &format!(
            "/api/plugins/kanban/board?board={}&include_archived=1",
            enc(board)
        ),
        Some(Duration::from_secs(10)),
    )?;
    let mut p = count_board_payload(&v);
    p.latency_ms = t0.elapsed().as_millis() as u64;
    Ok(p)
}

/// 远程 worker 停滞近似探测（FlowLens-58）：`GET /api/plugins/kanban/workers/active?board=X`。
/// 只读：只数活跃 worker、按 API 返回的启动时间算运行最久时长（无心跳字段，故称「近似」）。
#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorkersProbe {
    pub active: i64,
    pub max_run_secs: Option<i64>,
    pub has_heartbeat: bool,
    pub max_idle_secs: Option<i64>,
}

/// 纯函数：从 workers/active 的 JSON 算活跃数与运行/空闲最久时长。
/// 兼容 `{"workers":[...]}` 与顶层数组；时间字段秒级 epoch（启动时间取 `started_at`/`startedAt`，
/// 心跳取 `last_heartbeat_at`/`heartbeat_at`/`last_seen_at`，有就用、没有如实返回 `has_heartbeat=false`）。
pub fn count_workers_payload(v: &Value, now: i64) -> WorkersProbe {
    let arr = v
        .get("workers")
        .and_then(|x| x.as_array())
        .or_else(|| v.as_array());
    let mut p = WorkersProbe::default();
    let Some(arr) = arr else { return p };
    for w in arr {
        if !w.is_object() {
            continue;
        }
        p.active += 1;
        let st = {
            let a = jf(w, "started_at");
            if a > 0.0 {
                a
            } else {
                jf(w, "startedAt")
            }
        };
        if st > 0.0 {
            let run = (now - st as i64).max(0);
            p.max_run_secs = Some(p.max_run_secs.map_or(run, |m: i64| m.max(run)));
        }
        let hb = {
            let mut x = jf(w, "last_heartbeat_at");
            if x <= 0.0 {
                x = jf(w, "heartbeat_at");
            }
            if x <= 0.0 {
                x = jf(w, "last_seen_at");
            }
            x
        };
        if hb > 0.0 {
            p.has_heartbeat = true;
            let idle = (now - hb as i64).max(0);
            p.max_idle_secs = Some(p.max_idle_secs.map_or(idle, |m: i64| m.max(idle)));
        }
    }
    p
}

/// 远程 worker 探测（只读 HTTP；10 秒超时）。
pub fn workers_probe(r: &Remote, board: &str) -> Result<WorkersProbe, String> {
    let v = r.get(
        &format!("/api/plugins/kanban/workers/active?board={}", enc(board)),
        Some(Duration::from_secs(10)),
    )?;
    Ok(count_workers_payload(&v, now_ts() as i64))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn profile_parse() {
        assert_eq!(
            profile_from_db("/Users/x/.hermes/profiles/backend-developer/state.db"),
            "backend-developer"
        );
        assert_eq!(
            profile_from_db("/home/u/.hermes/profiles/laoliu/state.db"),
            "laoliu"
        );
        assert_eq!(profile_from_db(""), "");
    }

    #[test]
    fn url_encode() {
        assert_eq!(enc("a b/c"), "a%20b%2Fc");
    }

    #[test]
    fn remote_projects_scoped_to_board() {
        let mk = |id: &str, name: &str| ProjectInfo {
            id: id.into(),
            slug: id.into(),
            name: name.into(),
            primary_path: String::new(),
            board_slug: String::new(),
            profile: String::new(),
        };
        let all = vec![mk("p1", "云枢"), mk("p2", "股票"), mk("p3", "写作")];
        let meta =
            serde_json::json!({"slug":"dev","project_id":"p1","project_name":"云枢 CloudPivot"});
        let got = filter_projects_for_board(&all, "dev", Some(&meta), &[]);
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].id, "p1");
        assert_eq!(got[0].board_slug, "dev");

        let meta2 = serde_json::json!({"slug":"stock-analysis","project_id":null});
        let got2 = filter_projects_for_board(&all, "stock-analysis", Some(&meta2), &["p2".into()]);
        assert_eq!(got2.len(), 1);
        assert_eq!(got2[0].id, "p2");

        let meta3 = serde_json::json!({"slug":"writing","project_id":null});
        assert!(filter_projects_for_board(&all, "writing", Some(&meta3), &[]).is_empty());
    }

    #[test]
    fn parse_row_reads_priority_with_default() {
        // 看板接口带 priority（整数）→ 原样读入
        let v = serde_json::json!({"id":"t1","title":"任务","status":"todo","priority":5});
        assert_eq!(parse_row(&v).priority, 5);
        // 旧版接口缺 priority / 值为 null → 归 0，不报错
        let v = serde_json::json!({"id":"t2","title":"任务","status":"todo"});
        assert_eq!(parse_row(&v).priority, 0);
        let v = serde_json::json!({"id":"t3","title":"任务","status":"todo","priority":null});
        assert_eq!(parse_row(&v).priority, 0);
        // 字符串数字也认（与 ji 口径一致）
        let v = serde_json::json!({"id":"t4","title":"任务","status":"todo","priority":"9"});
        assert_eq!(parse_row(&v).priority, 9);
    }

    #[test]
    fn board_probe_counts_statuses() {
        let v = serde_json::json!({"columns": [
            {"name": "todo", "tasks": [
                {"id": "a", "status": "ready"},
                {"id": "b", "status": "todo"},
                {"id": "c", "status": "running"},
                {"id": "d", "status": "blocked"}
            ]},
            {"name": "done", "tasks": [
                {"id": "e", "status": "done"},
                {"id": "f", "status": "cancelled"},
                {"id": "g", "status": "scheduled"}
            ]},
            {"name": "archived", "tasks": [
                {"id": "h", "status": "archived"},
                {"title": "没有 id 的行忽略"}
            ]}
        ]});
        let p = count_board_payload(&v);
        assert_eq!(p.total, 8);
        assert_eq!(p.running, 1);
        assert_eq!(p.blocked, 1);
        assert_eq!(p.ready, 2);
        assert_eq!(p.done, 1);
        assert_eq!(p.cancelled, 1);
        assert_eq!(p.archived, 1);
        assert_eq!(p.other, 1, "scheduled 归 other，不混进 ready");
        assert_eq!(count_board_payload(&serde_json::json!({})).total, 0);
    }

    #[test]
    fn workers_payload_counts_run_and_optional_heartbeat() {
        let now = 1_000_000i64;
        let v = serde_json::json!({"workers": [
            {"task_id": "t1", "started_at": now - 1800},
            {"task_id": "t2", "started_at": now - 300}
        ]});
        let p = count_workers_payload(&v, now);
        assert_eq!(p.active, 2);
        assert_eq!(p.max_run_secs, Some(1800));
        assert!(!p.has_heartbeat, "没有心跳字段就不假装有");
        assert_eq!(p.max_idle_secs, None);
        // 有心跳 → 用它算空闲
        let v2 = serde_json::json!([{"task_id": "t3", "started_at": now - 60, "last_heartbeat_at": now - 900}]);
        let q = count_workers_payload(&v2, now);
        assert_eq!(
            (q.active, q.max_run_secs, q.has_heartbeat, q.max_idle_secs),
            (1, Some(60), true, Some(900))
        );
        // 空 / 非对象 → 全 0，不 panic
        assert_eq!(
            count_workers_payload(&serde_json::json!({"workers": []}), now),
            WorkersProbe::default()
        );
        assert_eq!(
            count_workers_payload(&serde_json::json!({"workers": [1, "x"]}), now),
            WorkersProbe::default()
        );
    }

    #[test]
    fn slice_events_pages_by_id_and_skips_heartbeat() {
        let mk = |id: i64, kind: &str, active: bool| {
            serde_json::json!({
                "id": id, "kind": kind, "created_at": 1_700_000_000 + id,
                "active": active, "payload": {}
            })
        };
        let raw = vec![
            mk(1, "created", true),
            mk(2, "heartbeat", true),
            mk(3, "status_changed", true),
            mk(4, "comment", false),
            mk(5, "status_changed", true),
        ];
        // 第一页：id 降序，去 heartbeat 与非 active；total 只数有效事件
        let p = slice_events(&raw, None, 2);
        assert_eq!(p.total, 3);
        assert_eq!(
            p.events.iter().map(|e| e.id.unwrap()).collect::<Vec<_>>(),
            vec![5, 3]
        );
        assert!(p.has_more);
        // 向前翻（before_id=3）只剩 id 1，且没有更早的了
        let p2 = slice_events(&raw, Some(3), 2);
        assert_eq!(p2.total, 3);
        assert_eq!(
            p2.events.iter().map(|e| e.id.unwrap()).collect::<Vec<_>>(),
            vec![1]
        );
        assert!(!p2.has_more);
        // 游标之前没事件 → 空页、不报错
        let p3 = slice_events(&raw, Some(1), 2);
        assert!(p3.events.is_empty());
        assert!(!p3.has_more);
    }

    /* 复评 P2-3：明文 http 只放行本机回环；其它主机要显式确认风险。 */
    #[test]
    fn url_host_extracts_in_lowercase() {
        assert_eq!(url_host("http://192.168.1.10:59894/api"), "192.168.1.10");
        assert_eq!(url_host("HTTPS://Example.COM/x"), "example.com");
        assert_eq!(url_host("http://user:pw@10.0.0.5:80"), "10.0.0.5");
        assert_eq!(url_host("http://[::1]:59894"), "::1");
        assert_eq!(url_host("http://[fe80::1]/"), "fe80::1");
        assert_eq!(url_host(""), "");
    }

    #[test]
    fn loopback_hosts_are_recognized() {
        for h in [
            "localhost",
            "LOCALHOST",
            "127.0.0.1",
            "127.1.2.3",
            "::1",
            "[::1]",
        ] {
            assert!(is_loopback_host(h), "{h} 应算回环");
        }
        for h in [
            "192.168.1.10",
            "10.0.0.1",
            "example.com",
            "localhost.evil.com",
            "0.0.0.0",
        ] {
            assert!(!is_loopback_host(h), "{h} 不该算回环");
        }
    }

    #[test]
    fn https_never_needs_ack_but_plain_http_to_lan_does() {
        assert!(!needs_insecure_ack("https://192.168.1.10:59894"));
        assert!(!needs_insecure_ack("http://127.0.0.1:59894"));
        assert!(!needs_insecure_ack("http://localhost:59894/"));
        assert!(!needs_insecure_ack("http://[::1]:59894"));
        assert!(needs_insecure_ack("http://192.168.1.10:59894"));
        assert!(needs_insecure_ack("http://flowlens.lan:59894"));
        /* 缺 scheme 的地址不在这里判，交给 Remote::new 的 scheme 检查 */
        assert!(!needs_insecure_ack("192.168.1.10:59894"));
    }

    #[test]
    fn check_insecure_ack_blocks_unless_confirmed() {
        assert!(check_insecure_ack("http://192.168.1.10:59894", false).is_err());
        assert!(check_insecure_ack("http://192.168.1.10:59894", true).is_ok());
        assert!(check_insecure_ack("https://192.168.1.10:59894", false).is_ok());
        let err = check_insecure_ack("http://192.168.1.10:59894", false).unwrap_err();
        assert!(
            err.contains("192.168.1.10") && err.contains("https://"),
            "{err}"
        );

        /* 没确认时 Remote::new 也拦住（防止绕过 UI 直接写配置） */
        let Err(e) = Remote::new("http://192.168.1.10:59894", "t", false) else {
            panic!("明文 http 内网地址未确认时应被拒");
        };
        assert!(e.contains("允许明文连接"), "{e}");
        assert!(Remote::new("http://127.0.0.1:59894", "t", false).is_ok());
    }
}
