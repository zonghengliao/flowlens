//! Agent 架构视图数据源（仅本机模式，全程只读）。
//!
//! 汇总三样东西：
//!   · 所有 Agent（~/.hermes/profiles/<name>/profile.yaml 的 description / group）
//!   · 谁在工作（复用 live::list_live 的运行中会话：当前任务标题 / 模型 / 活跃描述）
//!   · 最近在执行的命令（从各 profile state.db 的 assistant tool_calls 抽
//!     terminal 命令或工具动作，按时间排序，给前端做滚动命令流）
//!
//! 不写任何文件、不改任何库；数据库用只读连接打开。
use crate::hermes::{hermes_home, open_ro};
use crate::text::trim_chars;
use rusqlite::params;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

/// 命令流回看窗口：最近 30 分钟内的工具调用。
const CMD_WINDOW_SECS: i64 = 1800;
/// 每个会话最多取的 tool_call 行数。
const MAX_ROWS_PER_SESSION: i64 = 40;
/// 每个 profile 最多回看的活跃会话数。
const MAX_SESSIONS_PER_PROFILE: usize = 3;
/// 全局命令流保留条数（取最新）。
const MAX_COMMANDS: usize = 240;
/// 单个 Agent 节点上滚动展示的最近命令条数。
const MAX_RECENT_PER_AGENT: usize = 6;
/// 命令摘要单行最大字符数。
const MAX_CMD_CHARS: usize = 180;

fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AgentCmd {
    pub id: String,
    pub agent: String,
    pub ts: i64,
    pub tool: String,
    pub text: String,
    pub session_id: String,
    pub session_title: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AgentInfo {
    pub name: String,
    pub role: String,
    pub description: String,
    pub team: String,
    pub team_label: String,
    pub lead: bool,
    pub root: bool,
    pub working: bool,
    pub session_id: String,
    pub session_title: String,
    pub source: String,
    pub model: String,
    pub started_at: i64,
    pub activity_at: i64,
    pub activity_desc: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub task_id: Option<String>,
    pub recent: Vec<AgentCmd>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AgentsData {
    pub generated_at: i64,
    pub profiles_scanned: i64,
    pub agents: Vec<AgentInfo>,
    pub commands: Vec<AgentCmd>,
    pub working_count: usize,
    pub total_count: usize,
}

/// 从 profile.yaml 里读一个顶层标量字段（description / group 这类单行值）。
pub fn yaml_scalar(text: &str, key: &str) -> String {
    let prefix = format!("{key}:");
    for line in text.lines() {
        let t = line.trim_start();
        if let Some(rest) = t.strip_prefix(&prefix) {
            let v = rest.trim().trim_matches('"').trim_matches('\'').trim();
            if !v.is_empty() {
                return v.to_string();
            }
        }
    }
    String::new()
}

/// (team key, 中文团队名)：按 profile.yaml 的 group 归类；group 缺失时按描述猜。
/// 合法的 team key 固定为 dev / stock / writing / other；root 单独标记。
pub fn team_of(name: &str, group: &str, desc: &str) -> (String, String) {
    if name == "laoliu" {
        return ("root".to_string(), "主协调".to_string());
    }
    let g = group.trim();
    let label = if !g.is_empty() {
        g.to_string()
    } else if desc.contains("股票") {
        "股票团队".to_string()
    } else if desc.contains("写作") || desc.contains("公文") || desc.contains("小说") {
        "写作团队".to_string()
    } else if desc.contains("开发") || desc.contains("架构") || desc.contains("测试") {
        "开发团队".to_string()
    } else {
        "独立 / 辅助".to_string()
    };
    let key = if label.contains("开发") || label.contains("研发") {
        "dev"
    } else if label.contains("股票") || label.contains("投研") {
        "stock"
    } else if label.contains("写作") || label.contains("内容") {
        "writing"
    } else {
        "other"
    };
    (key.to_string(), label)
}

/// 团队总管：名字在固定名单里，或描述里带「总管」。
pub fn is_lead(name: &str, desc: &str) -> bool {
    matches!(name, "manong" | "jiucai" | "chief-writer") || desc.contains("总管")
}

/// 卡片上的短角色名：取 description 冒号前那段（「后端开发工程师：…」→「后端开发工程师」）。
pub fn short_role(name: &str, desc: &str) -> String {
    if name == "laoliu" {
        return "总协调 · 主助手".to_string();
    }
    let d = desc.trim();
    if d.is_empty() {
        return "Agent".to_string();
    }
    let head = d
        .split(['：', ':'])
        .next()
        .unwrap_or(d)
        .trim()
        .trim_end_matches(" - ")
        .trim();
    if head.is_empty() {
        "Agent".to_string()
    } else {
        trim_chars(head, 20)
    }
}

fn one_line(s: &str) -> String {
    let mut out = String::new();
    let mut prev_space = false;
    for ch in s.chars() {
        if ch == '\n' || ch == '\r' || ch == '\t' {
            if !prev_space {
                out.push(' ');
                prev_space = true;
            }
        } else {
            out.push(ch);
            prev_space = ch == ' ';
        }
    }
    out.trim().to_string()
}

/// 把一次 tool_call 压成单行摘要：终端类直接给命令，其它给「动作 + 关键参数」。
pub fn summarize_tool(name: &str, args_json: &str) -> String {
    let v: Value = serde_json::from_str(args_json).unwrap_or(Value::Null);
    let s = |k: &str| -> Option<String> {
        v.get(k)
            .and_then(|x| x.as_str())
            .map(|x| x.trim().to_string())
            .filter(|x| !x.is_empty())
    };
    let head = |x: &str| -> String {
        let line = x.lines().next().unwrap_or("").trim().to_string();
        one_line(&line)
    };
    /* 聚合工具（tool_call）：把每次子调用按各自规则摘要，最多展示前 3 个 */
    if name == "tool_call" {
        if let Some(calls) = v.get("calls").and_then(|c| c.as_array()) {
            let mut parts: Vec<String> = Vec::new();
            for it in calls.iter().take(3) {
                let sub = it.get("name").and_then(|x| x.as_str()).unwrap_or("call");
                let args = it
                    .get("arguments")
                    .map(|a| a.to_string())
                    .unwrap_or_default();
                parts.push(summarize_tool(sub, &args));
            }
            if calls.len() > 3 {
                parts.push(format!("…共 {} 项", calls.len()));
            }
            if !parts.is_empty() {
                return trim_chars(&one_line(&parts.join(" ; ")), MAX_CMD_CHARS);
            }
        }
    }
    let raw = match name {
        "terminal" | "bash" | "shell" | "run_command" => s("command").map(|c| head(&c)),
        "execute_code" | "python" => s("code").map(|c| head(&c)),
        "read_file" | "view_file" => s("path")
            .or_else(|| s("file_path"))
            .map(|p| format!("读取 {p}")),
        "write_file" | "create_file" => s("path")
            .or_else(|| s("file_path"))
            .map(|p| format!("写入 {p}")),
        "patch" | "edit_file" | "str_replace" => s("path")
            .or_else(|| s("file_path"))
            .map(|p| format!("修改 {p}")),
        "search_files" | "grep" => match (s("pattern"), s("path")) {
            (Some(p), Some(d)) => Some(format!("搜索 {p} @ {d}")),
            (Some(p), None) => Some(format!("搜索 {p}")),
            _ => None,
        },
        "web_search" => s("query").map(|q| format!("检索 {q}")),
        "web_fetch" => s("url").map(|u| format!("抓取 {u}")),
        "tool_search" => v.get("queries").and_then(|q| q.as_array()).map(|arr| {
            let qs: Vec<String> = arr
                .iter()
                .filter_map(|x| x.as_str())
                .map(|x| trim_chars(x, 40))
                .collect();
            format!("查找工具：{}", qs.join("、"))
        }),
        "process_manage" => {
            let action = s("action").unwrap_or_else(|| "poll".to_string());
            let sid = s("session_id").or_else(|| s("process_id"));
            Some(match sid {
                Some(id) => format!("进程 {} {id}", action),
                None => format!("进程 {action}"),
            })
        }
        _ => None,
    };
    let text = raw.unwrap_or_else(|| {
        /* 未知工具不回显参数值（可能含敏感串），只给工具名与参数项数 */
        match &v {
            Value::Object(m) if !m.is_empty() => format!("{name}（{} 项参数）", m.len()),
            _ => name.to_string(),
        }
    });
    trim_chars(&one_line(&text), MAX_CMD_CHARS)
}

/// 解析一条 assistant 消息里的 tool_calls JSON（数组），返回 (call_id, tool 名, 摘要)。
pub fn parse_tool_calls(raw: &str, fallback_id: &str) -> Vec<(String, String, String)> {
    let v: Value = match serde_json::from_str(raw) {
        Ok(v) => v,
        Err(_) => return Vec::new(),
    };
    let items = match v.as_array() {
        Some(a) => a,
        None => return Vec::new(),
    };
    let mut out = Vec::new();
    for (i, it) in items.iter().enumerate() {
        let func = it.get("function").unwrap_or(it);
        let name = func
            .get("name")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if name.is_empty() {
            continue;
        }
        let args = match func.get("arguments") {
            Some(Value::String(s)) => s.clone(),
            Some(other) => other.to_string(),
            None => String::new(),
        };
        let id = it
            .get("call_id")
            .or_else(|| it.get("id"))
            .and_then(|x| x.as_str())
            .map(|s| s.to_string())
            .unwrap_or_else(|| format!("{fallback_id}-{i}"));
        let summary = summarize_tool(&name, &args);
        out.push((id, name, summary));
    }
    out
}

/// 一个 profile 里最近活跃的会话：`(session_id, title)`。
fn recent_sessions(db: &Path, cutoff: i64) -> Vec<(String, String)> {
    let Ok(con) = open_ro(db) else {
        return Vec::new();
    };
    let sql = "SELECT id, coalesce(title,'') FROM sessions \
               WHERE coalesce(cast(last_activity_at as integer),0) >= ?1 \
               ORDER BY last_activity_at DESC LIMIT ?2";
    let Ok(mut stmt) = con.prepare(sql) else {
        return Vec::new();
    };
    let rows = stmt.query_map(params![cutoff, MAX_SESSIONS_PER_PROFILE as i64], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
    });
    match rows {
        Ok(it) => it.flatten().collect(),
        Err(_) => Vec::new(),
    }
}

/// 某个会话在窗口期内最近的 tool_calls，解析成命令流条目。
fn session_commands(
    con: &rusqlite::Connection,
    agent: &str,
    session_id: &str,
    session_title: &str,
    cutoff: i64,
) -> Vec<AgentCmd> {
    let sql = "SELECT id, coalesce(cast(timestamp as integer),0), tool_calls FROM messages \
               WHERE session_id = ?1 AND role = 'assistant' \
                 AND tool_calls IS NOT NULL AND tool_calls != '' \
                 AND coalesce(cast(timestamp as integer),0) >= ?2 \
               ORDER BY id DESC LIMIT ?3";
    let Ok(mut stmt) = con.prepare(sql) else {
        return Vec::new();
    };
    let rows = stmt.query_map(params![session_id, cutoff, MAX_ROWS_PER_SESSION], |r| {
        Ok((
            r.get::<_, i64>(0)?,
            r.get::<_, i64>(1)?,
            r.get::<_, String>(2)?,
        ))
    });
    let mut out = Vec::new();
    if let Ok(it) = rows {
        for (mid, ts, raw) in it.flatten() {
            let fb = format!("m{mid}");
            for (cid, tool, text) in parse_tool_calls(&raw, &fb) {
                out.push(AgentCmd {
                    id: cid,
                    agent: agent.to_string(),
                    ts,
                    tool,
                    text,
                    session_id: session_id.to_string(),
                    session_title: session_title.to_string(),
                });
            }
        }
    }
    out.reverse();
    out
}

fn mk_agent(
    name: &str,
    desc: &str,
    group: &str,
    working: Option<&crate::model::LiveSession>,
) -> AgentInfo {
    let (team, team_label) = team_of(name, group, desc);
    let root = team == "root";
    let lead = !root && is_lead(name, desc);
    let a = match working {
        Some(s) => AgentInfo {
            name: name.to_string(),
            role: short_role(name, desc),
            description: desc.to_string(),
            team,
            team_label,
            lead,
            root,
            working: true,
            session_id: s.session_id.clone(),
            session_title: {
                let t = s.title.trim();
                if t.is_empty() {
                    format!("会话 {}", trim_chars(&s.session_id, 14))
                } else {
                    t.to_string()
                }
            },
            source: s.source.clone(),
            model: s.model.clone(),
            started_at: s.started_at,
            activity_at: s.activity_at,
            activity_desc: s.detail.clone(),
            task_id: s.task_id.clone(),
            recent: Vec::new(),
        },
        None => AgentInfo {
            name: name.to_string(),
            role: short_role(name, desc),
            description: desc.to_string(),
            team,
            team_label,
            lead,
            root,
            working: false,
            session_id: String::new(),
            session_title: String::new(),
            source: String::new(),
            model: String::new(),
            started_at: 0,
            activity_at: 0,
            activity_desc: String::new(),
            task_id: None,
            recent: Vec::new(),
        },
    };
    a
}

pub fn overview() -> Result<AgentsData, String> {
    let now = now_secs();
    let cutoff = now - CMD_WINDOW_SECS;
    let pdir = hermes_home().join("profiles");

    // 运行中会话按 profile 归并：同一 profile 多条只留最后活跃的那条
    let live = crate::live::list_live()?;
    let mut running: HashMap<String, crate::model::LiveSession> = HashMap::new();
    for s in live.running {
        let key = s.profile.clone();
        match running.get(&key) {
            Some(prev) if prev.activity_at >= s.activity_at => {}
            _ => {
                running.insert(key, s);
            }
        }
    }

    let mut names: Vec<String> = Vec::new();
    if let Ok(rd) = std::fs::read_dir(&pdir) {
        for e in rd.flatten() {
            let p = e.path();
            if !p.is_dir() {
                continue;
            }
            let name = e.file_name().to_string_lossy().to_string();
            if name.starts_with('.') {
                continue;
            }
            names.push(name);
        }
    }
    names.sort();

    let mut agents: Vec<AgentInfo> = Vec::new();
    let mut commands: Vec<AgentCmd> = Vec::new();
    let mut scanned = 0i64;

    for name in &names {
        let dir = pdir.join(name);
        let yaml = std::fs::read_to_string(dir.join("profile.yaml")).unwrap_or_default();
        let desc = yaml_scalar(&yaml, "description");
        let group = yaml_scalar(&yaml, "group");
        scanned += 1;
        let working = running.get(name);
        let mut info = mk_agent(name, &desc, &group, working);

        let db = dir.join("state.db");
        if db.exists() {
            let mut sids: Vec<(String, String)> = Vec::new();
            if let Some(w) = working {
                let title = if w.title.trim().is_empty() {
                    format!("会话 {}", trim_chars(&w.session_id, 14))
                } else {
                    w.title.trim().to_string()
                };
                sids.push((w.session_id.clone(), title));
            }
            for (sid, title) in recent_sessions(&db, cutoff) {
                if !sids.iter().any(|(x, _)| x == &sid) {
                    sids.push((sid, title));
                }
            }
            if !sids.is_empty() {
                if let Ok(con) = open_ro(&db) {
                    for (sid, title) in &sids {
                        let mut cs = session_commands(&con, name, sid, title, cutoff);
                        info.recent.append(&mut cs);
                    }
                }
            }
        }
        info.recent
            .sort_by(|a, b| a.ts.cmp(&b.ts).then(a.id.cmp(&b.id)));
        if info.recent.len() > MAX_RECENT_PER_AGENT {
            let start = info.recent.len() - MAX_RECENT_PER_AGENT;
            info.recent = info.recent[start..].to_vec();
        }
        commands.append(&mut info.recent.clone());
        agents.push(info);
    }

    // 适配器 Agent（非 profile 目录，如 Codex）：运行中且没建对应 profile 卡片时补一张
    for (pname, s) in &running {
        if names.iter().any(|n| n == pname) {
            continue;
        }
        let mut info = mk_agent(pname, "外部 Harness 适配器", "独立 / 辅助", Some(s));
        info.role = format!("{} 适配器", pname);
        info.recent.clear();
        agents.push(info);
    }

    commands.sort_by(|a, b| a.ts.cmp(&b.ts).then(a.id.cmp(&b.id)));
    commands.dedup_by(|a, b| a.id == b.id);
    if commands.len() > MAX_COMMANDS {
        commands = commands[commands.len() - MAX_COMMANDS..].to_vec();
    }

    let working_count = agents.iter().filter(|a| a.working).count();
    let total_count = agents.len();
    Ok(AgentsData {
        generated_at: now,
        profiles_scanned: scanned,
        agents,
        commands,
        working_count,
        total_count,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn yaml_scalar_reads_first_value() {
        let y = "name: manong\ndescription: \"开发团队总管：统筹开发任务\"\nui_meta:\n  group: 开发团队\n";
        assert_eq!(yaml_scalar(y, "description"), "开发团队总管：统筹开发任务");
        assert_eq!(yaml_scalar(y, "group"), "开发团队");
        assert_eq!(yaml_scalar(y, "missing"), "");
    }

    #[test]
    fn team_of_groups_and_fallbacks() {
        assert_eq!(team_of("laoliu", "", "老六").0, "root");
        assert_eq!(team_of("manong", "开发团队", "").0, "dev");
        assert_eq!(team_of("jiucai", "股票团队", "").0, "stock");
        assert_eq!(team_of("chief-writer", "写作团队", "").0, "writing");
        // group 为空时按描述猜
        assert_eq!(team_of("x", "", "股票研究助理").0, "stock");
        assert_eq!(team_of("y", "", "本地模型开发代理").0, "dev");
        assert_eq!(team_of("z", "", "什么也不是").0, "other");
    }

    #[test]
    fn lead_and_role() {
        assert!(is_lead("manong", ""));
        assert!(is_lead("foo", "某团队总管：管人"));
        assert!(!is_lead("architect", "系统架构师：设计"));
        assert_eq!(
            short_role("architect", "系统架构师：系统架构设计、选型"),
            "系统架构师"
        );
        assert_eq!(
            short_role("laoliu", "老六 - 默认中文AI助手"),
            "总协调 · 主助手"
        );
        assert_eq!(short_role("dev-local", ""), "Agent");
    }

    #[test]
    fn summarize_terminal_and_others() {
        assert_eq!(
            summarize_tool(
                "terminal",
                r#"{"command":"cd /tmp && cargo test --locked\n第二行"}"#
            ),
            "cd /tmp && cargo test --locked"
        );
        assert_eq!(
            summarize_tool("read_file", r#"{"path":"app/src/main.js"}"#),
            "读取 app/src/main.js"
        );
        assert_eq!(
            summarize_tool(
                "patch",
                r#"{"path":"README.md","old_string":"a","new_string":"b"}"#
            ),
            "修改 README.md"
        );
        assert_eq!(
            summarize_tool(
                "search_files",
                r#"{"pattern":"openAgents","path":"app/src"}"#
            ),
            "搜索 openAgents @ app/src"
        );
        assert_eq!(summarize_tool("some_tool", "{}"), "some_tool");
        // 超长命令截断
        let long = format!(r#"{{"command":"echo {}"}}"#, "x".repeat(400));
        assert!(summarize_tool("terminal", &long).chars().count() <= MAX_CMD_CHARS);
    }

    #[test]
    fn parse_tool_calls_extracts_each_call() {
        let raw = r#"[{"id":"call_1","type":"function","function":{"name":"terminal","arguments":"{\"command\":\"ls -la\"}"}},
                      {"call_id":"call_2","function":{"name":"read_file","arguments":"{\"path\":\"a.rs\"}"}}]"#;
        let out = parse_tool_calls(raw, "fb");
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].0, "call_1");
        assert_eq!(out[0].2, "ls -la");
        assert_eq!(out[1].0, "call_2");
        assert_eq!(out[1].2, "读取 a.rs");
        assert!(parse_tool_calls("not json", "fb").is_empty());
        assert!(parse_tool_calls("[]", "fb").is_empty());
    }
}
