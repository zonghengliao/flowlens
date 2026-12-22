//! Serde data model shared by Tauri commands, the probe CLI and (via JSON) the frontend.
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct StatusCount {
    pub status: String,
    pub count: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct BoardInfo {
    pub slug: String,
    pub path: String,
    pub statuses: Vec<StatusCount>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInfo {
    pub id: String,
    pub slug: String,
    pub name: String,
    pub primary_path: String,
    pub board_slug: String,
    pub profile: String,
}

/// 跨看板定位任务：只返回定位所需的最小信息（任务号 / 所属看板与项目 / 标题 / 状态）。
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TaskLocation {
    pub board: String,
    pub project: String,
    pub task_id: String,
    pub title: String,
    pub status: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Run {
    pub id: i64,
    pub profile: String,
    pub status: String,
    pub outcome: String,
    pub started_at: Option<i64>,
    pub ended_at: Option<i64>,
    pub summary: String,
    pub error: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Ev {
    /// task_events.id：事件后端分页的游标（before_id 取它）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<i64>,
    pub kind: String,
    pub label: String,
    pub tone: String,
    pub ts: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub run_id: Option<i64>,
    pub detail: String,
    /// 该事件发生后任务所处的状态（时间线回放用；None = 事件不改状态）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub st: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Comment {
    pub author: String,
    pub ts: i64,
    pub body: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
/// 任务节点累计的 token 用量与费用（只读汇总自各 profile 的 state.db sessions 表）。
pub struct NodeUsage {
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub cache_read_tokens: i64,
    pub cache_write_tokens: i64,
    pub reasoning_tokens: i64,
    pub cost_usd: f64,
    pub model: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Node {
    pub id: String,
    pub title: String,
    pub status: String,
    pub assignee: String,
    /// 任务优先级（tasks.priority，越大越优先；缺省 0）。
    /// serde(default)：远程 JSON 缺该字段时按 0 处理。
    #[serde(default)]
    pub priority: i64,
    pub created_at: i64,
    pub started_at: Option<i64>,
    pub completed_at: Option<i64>,
    pub current_run_id: Option<i64>,
    pub failures: i64,
    pub run_count: i64,
    pub boundary: bool,
    /// tasks.status says running but the current run is already closed (zombie claim).
    pub orphan: bool,
    pub body: String,
    pub workspace: String,
    pub branch: String,
    pub summary: String,
    /// tasks.result：验收通过时写的验收结论（仅本机模式有；远程 JSON 缺该字段时为空）。
    #[serde(default)]
    pub result: String,
    pub runs: Vec<Run>,
    pub events: Vec<Ev>,
    /// 该任务全部非 heartbeat 事件数（本地模式实查；远程可能为 0 = 未知）。
    #[serde(default)]
    pub event_total: i64,
    pub comments: Vec<Comment>,
    /// 该任务所有 run 的 token 用量与费用；无任何会话引用时为 None。
    /// serde(default)：远程 JSON 缺该字段时也能反序列化。
    #[serde(default)]
    pub usage: Option<NodeUsage>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct TaskEventsPage {
    /// 最新在前（id 降序），页内按时间倒序展示。
    pub events: Vec<Ev>,
    /// 该任务非 heartbeat 事件总数。
    pub total: i64,
    pub has_more: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Edge {
    pub source: String,
    pub target: String,
    pub boundary: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct Stats {
    pub ok: i64,
    pub failed: i64,
    pub running: i64,
    pub note: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exit: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tail: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub added: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub removed: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bytes: Option<i64>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    /// "tool" | "note"
    pub kind: String,
    pub id: String,
    pub ts: f64,
    /// "ok" | "failed" | "running"
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tool: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub summary: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub full: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dur: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub info: Option<Info>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SessionMeta {
    pub last_activity_at: f64,
    pub last_activity_desc: String,
    pub message_count: i64,
    pub tool_call_count: i64,
    pub ended: bool,
    pub model: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Activity {
    pub task_id: String,
    pub run_id: Option<i64>,
    pub session_id: String,
    pub db: String,
    pub items: Vec<Item>,
    pub stats: Stats,
    pub total: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session: Option<SessionMeta>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Flow {
    pub board: String,
    pub board_path: String,
    pub project: ProjectInfo,
    pub generated_at: f64,
    pub nodes: Vec<Node>,
    pub edges: Vec<Edge>,
    pub activity: Option<Activity>,
}

pub fn now_ts() -> f64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs_f64())
        .unwrap_or(0.0)
}

// ---------- human labels (match prototype/build_data.py) ----------

pub fn status_label(s: &str) -> &'static str {
    match s {
        "triage" => "待分诊",
        "todo" => "待办",
        "scheduled" => "已排期",
        "ready" => "就绪",
        "running" => "执行中",
        "blocked" => "阻塞",
        "review" => "待审",
        "done" => "已完成",
        "archived" => "已归档",
        _ => "未知",
    }
}

pub fn event_label(kind: &str) -> &'static str {
    match kind {
        "created" => "创建任务",
        "dependency_wait" => "等待依赖",
        "promoted" => "进入就绪",
        "claimed" => "领取任务",
        "spawned" => "启动 worker",
        "owner_admitted" => "会话就绪",
        "worker_bound" => "绑定 worker",
        "worker_result" => "worker 返回",
        "worker_lost" => "worker 失联",
        "completed" => "完成",
        "crashed" => "崩溃",
        "timed_out" => "超时",
        "gave_up" => "放弃",
        "reclaimed" => "回收",
        "rate_limited" => "限流",
        "blocked" => "阻塞",
        "unblocked" => "解除阻塞",
        "block_loop_detected" => "检测到阻塞循环",
        "commented" => "评论",
        "edited" => "编辑",
        "linked" => "建立依赖",
        "unlinked" => "解除依赖",
        "specified" => "补充说明",
        "decomposed" => "拆分子任务",
        "status" => "状态变更",
        "attached" => "添加附件",
        "respawn_guarded" => "重试守卫",
        "terminal_worker_reaped" => "清理 worker",
        "archived" => "归档",
        _ => "事件",
    }
}

/// 该事件发生后任务所处的状态（时间线回放在内存重建历史用；None = 这条事件不改变任务状态）。
/// 取值优先用 payload 里 kanban 自己写入的字段（created/status/retry_status/resume_status），
/// 没有才按事件语义兜底，避免猜测覆盖真实值。
pub fn event_status(
    kind: &str,
    map: &serde_json::Map<String, serde_json::Value>,
) -> Option<String> {
    let s = |k: &str| -> Option<String> {
        map.get(k)
            .and_then(|v| v.as_str())
            .filter(|x| !x.is_empty())
            .map(|x| x.to_string())
    };
    match kind {
        "created" => Some(s("status").unwrap_or_else(|| "todo".into())),
        "promoted" => Some("ready".into()),
        "claimed" | "spawned" | "owner_admitted" | "worker_bound" | "worker_started" => {
            Some("running".into())
        }
        "completed" => Some("done".into()),
        "blocked" | "block_loop_detected" | "gave_up" => Some("blocked".into()),
        "unblocked" => Some(
            s("resume_status")
                .or_else(|| s("status"))
                .unwrap_or_else(|| "ready".into()),
        ),
        "crashed" | "timed_out" | "rate_limited" | "reclaimed" | "worker_lost" => {
            Some(s("retry_status").unwrap_or_else(|| "ready".into()))
        }
        "dependency_wait" => {
            if map
                .get("demoted")
                .and_then(|v| v.as_bool())
                .unwrap_or(false)
            {
                Some("todo".into())
            } else {
                None
            }
        }
        "status" => s("status"),
        "archived" => Some("archived".into()),
        "cancelled" => Some("cancelled".into()),
        _ => None,
    }
}

pub fn event_tone(kind: &str) -> &'static str {
    match kind {
        "completed" | "worker_result" => "ok",
        "crashed" | "timed_out" | "gave_up" | "worker_lost" | "block_loop_detected" | "blocked" => {
            "bad"
        }
        "dependency_wait"
        | "reclaimed"
        | "rate_limited"
        | "respawn_guarded"
        | "terminal_worker_reaped" => "warn",
        "promoted" | "claimed" | "owner_admitted" | "spawned" | "worker_bound" | "status"
        | "unblocked" | "worker_started" => "info",
        _ => "neutral",
    }
}

pub fn run_label(outcome: &str, status: &str) -> String {
    let key = if outcome.is_empty() { status } else { outcome };
    match key {
        "completed" => "完成".into(),
        "running" => "执行中".into(),
        "review_requested" => "待审".into(),
        "rate_limited" => "限流".into(),
        "blocked" => "阻塞".into(),
        "reclaimed" => "回收".into(),
        "scheduled" => "已排期".into(),
        "crashed" => "崩溃".into(),
        "timed_out" => "超时".into(),
        "gave_up" => "放弃".into(),
        "spawn_failed" => "启动失败".into(),
        "cancelled" => "取消".into(),
        other => other.to_string(),
    }
}

/// 活动会话（正在运行 / 报错）——跨 profile 扫描 session_admissions 得出。
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct LiveSession {
    pub profile: String,
    pub session_id: String,
    pub title: String,
    pub source: String,
    pub model: String,
    /// "running" | "error"
    pub state: String,
    /// running: 当前活动描述；error: 失败原因
    pub detail: String,
    pub started_at: i64,
    pub activity_at: i64,
    /// kanban 来源的会话可按标题匹配到看板任务（点回流程图节点）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub task_id: Option<String>,
    /// harness 归一标识：deepseek / codex / local / hermes
    #[serde(default)]
    pub harness: String,
    #[serde(default)]
    pub harness_label: String,
    #[serde(default)]
    pub provider: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct LiveData {
    pub running: Vec<LiveSession>,
    pub errors: Vec<LiveSession>,
    pub generated_at: i64,
    pub profiles_scanned: i64,
    /// 当前数据源对「报错会话」的说明（远程接口拿不到失败回合明细时给前端提示）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub errors_note: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 构造一份远程 JSON 风格的节点（可带/可省略 priority 字段）。
    fn node_json(with_priority: bool) -> serde_json::Value {
        let mut v = serde_json::json!({
            "id": "t1",
            "title": "任务",
            "status": "ready",
            "assignee": "backend-developer",
            "createdAt": 100,
            "startedAt": null,
            "completedAt": null,
            "currentRunId": null,
            "failures": 0,
            "runCount": 0,
            "boundary": false,
            "orphan": false,
            "body": "",
            "workspace": "",
            "branch": "",
            "summary": "",
            "runs": [],
            "events": [],
            "comments": [],
            "usage": null
        });
        if with_priority {
            v["priority"] = serde_json::json!(3);
        }
        v
    }

    #[test]
    fn node_priority_defaults_and_serializes() {
        // 远程旧版 JSON 缺 priority → serde(default) 归 0
        let n: Node = serde_json::from_value(node_json(false)).unwrap();
        assert_eq!(n.priority, 0);
        // 带 priority → 原样解析
        let n: Node = serde_json::from_value(node_json(true)).unwrap();
        assert_eq!(n.priority, 3);
        // 序列化输出带 "priority" 整数键，前端/探针可直接读到
        let s = serde_json::to_value(&n).unwrap();
        assert_eq!(s["priority"], serde_json::json!(3));
    }

    fn map_of(v: serde_json::Value) -> serde_json::Map<String, serde_json::Value> {
        v.as_object().cloned().unwrap_or_default()
    }

    #[test]
    fn event_status_reads_payload_and_falls_back() {
        // created 用 payload 里 kanban 写的 status（ready / todo），不瞎猜
        let m = map_of(serde_json::json!({"status": "ready", "assignee": "x"}));
        assert_eq!(event_status("created", &m).as_deref(), Some("ready"));
        let m = map_of(serde_json::json!({}));
        assert_eq!(event_status("created", &m).as_deref(), Some("todo"));
        // 领取 → 执行中；完成 → done；阻塞 → blocked
        assert_eq!(event_status("claimed", &m).as_deref(), Some("running"));
        assert_eq!(event_status("completed", &m).as_deref(), Some("done"));
        assert_eq!(event_status("blocked", &m).as_deref(), Some("blocked"));
        // 失败类事件优先用 retry_status，缺省 ready
        let m = map_of(serde_json::json!({"retry_status": "todo"}));
        assert_eq!(event_status("timed_out", &m).as_deref(), Some("todo"));
        let m = map_of(serde_json::json!({"failures": 2}));
        assert_eq!(event_status("gave_up", &m).as_deref(), Some("blocked"));
        // 解除阻塞优先 resume_status
        let m = map_of(serde_json::json!({"status": "todo", "resume_status": "ready"}));
        assert_eq!(event_status("unblocked", &m).as_deref(), Some("ready"));
        // 不改状态的事件返回 None（回放时保持上一状态）
        let m = map_of(serde_json::json!({"author": "x"}));
        assert_eq!(event_status("commented", &m), None);
        assert_eq!(event_status("worker_result", &m), None);
        // dependency_wait 只有被降级（demoted）才回到 todo
        let m = map_of(serde_json::json!({"demoted": true}));
        assert_eq!(event_status("dependency_wait", &m).as_deref(), Some("todo"));
        let m = map_of(serde_json::json!({"demoted": false}));
        assert_eq!(event_status("dependency_wait", &m), None);
    }
}
