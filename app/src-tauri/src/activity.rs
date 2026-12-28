//! Reduce a worker session's messages (state.db) into a compact activity feed.
use crate::hermes::open_ro;
use crate::model::{Activity, Item, SessionMeta, Stats};
use crate::text::{classify, summarize, take_chars, trim_chars};
use rusqlite::Connection;
use serde_json::Value;
use std::collections::{BTreeSet, HashMap, HashSet};
use std::path::Path;

/// 本地 / 远程共用的最近消息窗口：避免一次归约整段长会话。
pub const ACTIVITY_MESSAGE_LIMIT: usize = 500;
/// 窗口正好切在工具结果中间时，向前回看匹配 tool_call 的最大步长。
const CALL_LOOKBACK_CHUNK: usize = 64;

pub struct MsgRow {
    pub mid: i64,
    pub role: String,
    pub tool_call_id: Option<String>,
    pub content: Option<String>,
    pub tool_calls: Option<String>,
    pub ts: f64,
}

fn map_msg_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<MsgRow> {
    Ok(MsgRow {
        mid: r.get(0)?,
        role: r.get::<_, Option<String>>(1)?.unwrap_or_default(),
        tool_call_id: r.get(2)?,
        content: r.get(3)?,
        tool_calls: r.get(4)?,
        ts: r.get::<_, Option<f64>>(5)?.unwrap_or(0.0),
    })
}

fn query_recent_desc(
    con: &Connection,
    session_id: &str,
    before_id: Option<i64>,
    limit: usize,
) -> Result<Vec<MsgRow>, String> {
    if limit == 0 {
        return Ok(Vec::new());
    }
    let mut rows_v = Vec::new();
    if let Some(before) = before_id {
        let mut stmt = con
            .prepare(
                "SELECT id, role, tool_call_id, content, tool_calls, timestamp \
                 FROM messages WHERE session_id=? AND active=1 AND id < ? \
                 ORDER BY id DESC LIMIT ?",
            )
            .map_err(|e| format!("messages 查询失败：{e}"))?;
        let rows = stmt
            .query_map(
                rusqlite::params![session_id, before, limit as i64],
                map_msg_row,
            )
            .map_err(|e| format!("messages 查询失败：{e}"))?;
        for row in rows {
            rows_v.push(row.map_err(|e| format!("messages 查询失败：{e}"))?);
        }
    } else {
        let mut stmt = con
            .prepare(
                "SELECT id, role, tool_call_id, content, tool_calls, timestamp \
                 FROM messages WHERE session_id=? AND active=1 ORDER BY id DESC LIMIT ?",
            )
            .map_err(|e| format!("messages 查询失败：{e}"))?;
        let rows = stmt
            .query_map(rusqlite::params![session_id, limit as i64], map_msg_row)
            .map_err(|e| format!("messages 查询失败：{e}"))?;
        for row in rows {
            rows_v.push(row.map_err(|e| format!("messages 查询失败：{e}"))?);
        }
    }
    Ok(rows_v)
}

fn tc_call_id(tc: &Value) -> &str {
    tc.get("call_id")
        .and_then(Value::as_str)
        .or_else(|| tc.get("id").and_then(Value::as_str))
        .unwrap_or("")
}

/// 窗口内出现、但对应 assistant tool_calls 不在窗口里的 call_id。
fn missing_call_ids(rows: &[MsgRow]) -> Vec<String> {
    let mut defined: HashSet<String> = HashSet::new();
    for m in rows.iter().filter(|m| m.role == "assistant") {
        let Some(raw) = m.tool_calls.as_deref() else {
            continue;
        };
        let Ok(tcs) = serde_json::from_str::<Vec<Value>>(raw) else {
            continue;
        };
        for tc in tcs {
            let cid = tc_call_id(&tc);
            if !cid.is_empty() {
                defined.insert(cid.to_string());
            }
        }
    }
    let mut missing = BTreeSet::new();
    for m in rows.iter().filter(|m| m.role == "tool") {
        let Some(cid) = m.tool_call_id.as_deref() else {
            continue;
        };
        if !cid.is_empty() && !defined.contains(cid) {
            missing.insert(cid.to_string());
        }
    }
    missing.into_iter().collect()
}

/// 读取最近 `limit` 条 active 消息（时间正序）；若最老的一条是工具结果，
/// 向前补齐它对应的 assistant tool_calls，避免截断窗口把关联切断。
fn load_recent_messages(
    con: &Connection,
    session_id: &str,
    limit: usize,
) -> Result<Vec<MsgRow>, String> {
    let limit = limit.max(1);
    let mut rows = query_recent_desc(con, session_id, None, limit)?;
    rows.reverse();
    let mut lookback_budget = limit;
    while lookback_budget > 0 && !rows.is_empty() && !missing_call_ids(&rows).is_empty() {
        let oldest = rows[0].mid;
        let take = CALL_LOOKBACK_CHUNK.min(lookback_budget);
        let mut older = query_recent_desc(con, session_id, Some(oldest), take)?;
        if older.is_empty() {
            break;
        }
        lookback_budget -= older.len();
        older.reverse();
        older.append(&mut rows);
        rows = older;
    }
    Ok(rows)
}

pub fn build_activity(
    state_db: &Path,
    session_id: &str,
    workspace: &str,
) -> Result<(Vec<Item>, Stats, Option<SessionMeta>), String> {
    let con = open_ro(state_db)?;
    let rows_v = load_recent_messages(&con, session_id, ACTIVITY_MESSAGE_LIMIT)?;
    let (items, stats) = build_items(rows_v, workspace);
    let sess = session_meta(&con, session_id);
    Ok((items, stats, sess))
}

/// 纯函数：消息行 → 活动条目 + 统计（本地 SQLite 与远程 HTTP 共用）。
pub fn build_items(rows: Vec<MsgRow>, workspace: &str) -> (Vec<Item>, Stats) {
    let mut items: Vec<Item> = Vec::new();
    let mut by_call: HashMap<String, usize> = HashMap::new();

    for m in rows {
        let (mid, role, _tool_name, tool_call_id, content, tool_calls, ts) = (
            m.mid,
            m.role,
            None::<String>,
            m.tool_call_id,
            m.content,
            m.tool_calls,
            m.ts,
        );
        if role == "assistant" {
            let text = content.unwrap_or_default().trim().to_string();
            if !text.is_empty() {
                items.push(Item {
                    kind: "note".into(),
                    id: format!("m{}", mid),
                    ts,
                    status: "note".into(),
                    tool: None,
                    summary: None,
                    text: Some(trim_chars(&text, 600)),
                    full: Some(take_chars(&text, 3000)),
                    dur: None,
                    info: None,
                });
            }
            if let Some(raw) = tool_calls {
                let tcs: Vec<Value> = serde_json::from_str(&raw).unwrap_or_default();
                for tc in tcs {
                    let func = tc.get("function").cloned().unwrap_or(Value::Null);
                    let name = func
                        .get("name")
                        .and_then(|v| v.as_str())
                        .or_else(|| tc.get("name").and_then(|v| v.as_str()))
                        .unwrap_or("?")
                        .to_string();
                    let args_val = match func.get("arguments") {
                        Some(Value::String(s)) => {
                            serde_json::from_str::<Value>(s).unwrap_or(Value::Null)
                        }
                        Some(v) => v.clone(),
                        None => Value::Null,
                    };
                    let args_map = args_val.as_object().cloned().unwrap_or_default();
                    let cid = tc_call_id(&tc).to_string();
                    let idx = items.len();
                    items.push(Item {
                        kind: "tool".into(),
                        id: cid.clone(),
                        ts,
                        status: "running".into(),
                        tool: Some(name.clone()),
                        summary: Some(summarize(&name, &args_map, workspace)),
                        text: None,
                        full: None,
                        dur: None,
                        info: None,
                    });
                    if !cid.is_empty() {
                        by_call.insert(cid, idx);
                    }
                }
            }
        } else if role == "tool" {
            let cid = tool_call_id.unwrap_or_default();
            let Some(idx) = by_call.get(&cid).copied() else {
                continue;
            };
            let it = &mut items[idx];
            it.dur = Some(((ts - it.ts).max(0.0) * 10.0).round() / 10.0);
            let res: Value = content
                .as_deref()
                .and_then(|c| serde_json::from_str::<Value>(c).ok())
                .unwrap_or(Value::Null);
            let tool = it.tool.clone().unwrap_or_default();
            let (st, info) = classify(&tool, &res);
            it.status = st.to_string();
            it.info = Some(info);
        }
    }

    let mut stats = Stats::default();
    for it in &items {
        match it.status.as_str() {
            "ok" => stats.ok += 1,
            "failed" => stats.failed += 1,
            "running" => stats.running += 1,
            _ => stats.note += 1,
        }
    }

    (items, stats)
}

pub fn session_meta(con: &Connection, session_id: &str) -> Option<SessionMeta> {
    let mut stmt = con
        .prepare(
            "SELECT last_activity_at, last_activity_description, message_count, tool_call_count, ended_at, model \
             FROM sessions WHERE id=?",
        )
        .ok()?;
    let mut rows = stmt.query(rusqlite::params![session_id]).ok()?;
    let row = rows.next().ok()??;
    let ended: Option<rusqlite::types::Value> = row.get(4).unwrap_or(None);
    Some(SessionMeta {
        last_activity_at: row.get::<_, Option<f64>>(0).unwrap_or(None).unwrap_or(0.0),
        last_activity_desc: row
            .get::<_, Option<String>>(1)
            .unwrap_or(None)
            .unwrap_or_default(),
        message_count: row.get::<_, Option<i64>>(2).unwrap_or(None).unwrap_or(0),
        tool_call_count: row.get::<_, Option<i64>>(3).unwrap_or(None).unwrap_or(0),
        ended: ended.is_some(),
        model: row
            .get::<_, Option<String>>(5)
            .unwrap_or(None)
            .unwrap_or_default(),
    })
}

pub fn empty_activity(task_id: &str, run_id: Option<i64>, session_id: &str, db: &Path) -> Activity {
    Activity {
        task_id: task_id.to_string(),
        run_id,
        session_id: session_id.to_string(),
        db: db.display().to_string(),
        items: vec![],
        stats: Stats::default(),
        total: 0,
        session: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn memory_db() -> Connection {
        let con = Connection::open_in_memory().unwrap();
        con.execute_batch(
            "CREATE TABLE messages(
                id INTEGER PRIMARY KEY,
                session_id TEXT NOT NULL,
                role TEXT NOT NULL,
                tool_name TEXT,
                tool_call_id TEXT,
                content TEXT,
                tool_calls TEXT,
                timestamp REAL NOT NULL,
                active INTEGER NOT NULL DEFAULT 1
            );",
        )
        .unwrap();
        con
    }

    fn insert_msg(
        con: &Connection,
        id: i64,
        session_id: &str,
        role: &str,
        tool_call_id: Option<&str>,
        content: Option<&str>,
        tool_calls: Option<&str>,
    ) {
        con.execute(
            "INSERT INTO messages(id, session_id, role, tool_call_id, content, tool_calls, timestamp, active) \
             VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, 1)",
            rusqlite::params![
                id,
                session_id,
                role,
                tool_call_id,
                content,
                tool_calls,
                id as f64
            ],
        )
        .unwrap();
    }

    #[test]
    fn load_recent_messages_caps_long_sessions_at_latest_n() {
        let con = memory_db();
        for id in 1..=620 {
            let text = format!("note {id}");
            insert_msg(&con, id, "s1", "assistant", None, Some(&text), None);
        }
        insert_msg(&con, 621, "other", "assistant", None, Some("other"), None);
        let rows = load_recent_messages(&con, "s1", ACTIVITY_MESSAGE_LIMIT).unwrap();
        assert_eq!(rows.len(), 500);
        assert_eq!(rows.first().map(|r| r.mid), Some(121));
        assert_eq!(rows.last().map(|r| r.mid), Some(620));
        assert!(rows.windows(2).all(|w| w[0].mid < w[1].mid));
        assert!(rows.iter().all(|r| r.role == "assistant"));
    }

    #[test]
    fn load_recent_messages_keeps_tool_call_links_across_cutoff() {
        let con = memory_db();
        let calls = r#"[{"call_id":"c1","function":{"name":"terminal","arguments":"{\"command\":\"echo 1\"}"}},{"call_id":"c2","function":{"name":"terminal","arguments":"{\"command\":\"echo 2\"}"}}]"#;
        insert_msg(&con, 1, "s1", "assistant", None, None, Some(calls));
        insert_msg(
            &con,
            2,
            "s1",
            "tool",
            Some("c1"),
            Some(r#"{"exit_code":0,"output":"1"}"#),
            None,
        );
        insert_msg(
            &con,
            3,
            "s1",
            "tool",
            Some("c2"),
            Some(r#"{"exit_code":0,"output":"2"}"#),
            None,
        );
        insert_msg(&con, 4, "s1", "assistant", None, Some("note 1"), None);
        insert_msg(&con, 5, "s1", "assistant", None, Some("note 2"), None);

        // 最近 3 条是 [id=3 tool c2, id=4 note, id=5 note]：必须向前补齐 id=1 的调用行，
        // 否则 c2 的结果会被 build_items 丢弃，更早的 c1 也失去关联。
        let rows = load_recent_messages(&con, "s1", 3).unwrap();
        assert_eq!(
            rows.iter().map(|r| r.mid).collect::<Vec<_>>(),
            vec![1, 2, 3, 4, 5]
        );
        let (items, stats) = build_items(rows, "");
        assert_eq!(
            items.iter().map(|i| i.id.as_str()).collect::<Vec<_>>(),
            vec!["c1", "c2", "m4", "m5"]
        );
        assert_eq!(stats.ok, 2);
        assert_eq!(stats.running, 0);
        assert_eq!(stats.note, 2);
    }
}
