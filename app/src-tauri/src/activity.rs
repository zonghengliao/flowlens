//! Reduce a worker session's messages (state.db) into a compact activity feed.
use crate::hermes::open_ro;
use crate::model::{Activity, Item, SessionMeta, Stats};
use crate::text::{classify, summarize, take_chars, trim_chars};
use rusqlite::Connection;
use serde_json::Value;
use std::path::Path;

pub struct MsgRow {
    pub mid: i64,
    pub role: String,
    pub tool_call_id: Option<String>,
    pub content: Option<String>,
    pub tool_calls: Option<String>,
    pub ts: f64,
}

pub fn build_activity(
    state_db: &Path,
    session_id: &str,
    workspace: &str,
) -> Result<(Vec<Item>, Stats, Option<SessionMeta>), String> {
    let con = open_ro(state_db)?;
    let mut rows_v: Vec<MsgRow> = Vec::new();
    {
        let mut stmt = con
            .prepare(
                "SELECT id, role, tool_name, tool_call_id, content, tool_calls, timestamp \
                 FROM messages WHERE session_id=? AND active=1 ORDER BY id ASC",
            )
            .map_err(|e| format!("messages 查询失败：{e}"))?;
        let rows = stmt
            .query_map(rusqlite::params![session_id], |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, Option<String>>(1)?.unwrap_or_default(),
                    r.get::<_, Option<String>>(3)?,
                    r.get::<_, Option<String>>(4)?,
                    r.get::<_, Option<String>>(5)?,
                    r.get::<_, Option<f64>>(6)?.unwrap_or(0.0),
                ))
            })
            .map_err(|e| format!("messages 查询失败：{e}"))?;
        for row in rows.flatten() {
            let (mid, role, tool_call_id, content, tool_calls, ts) = row;
            rows_v.push(MsgRow {
                mid,
                role,
                tool_call_id,
                content,
                tool_calls,
                ts,
            });
        }
    }
    let (items, stats) = build_items(rows_v, workspace);
    let sess = session_meta(&con, session_id);
    Ok((items, stats, sess))
}

/// 纯函数：消息行 → 活动条目 + 统计（本地 SQLite 与远程 HTTP 共用）。
pub fn build_items(rows: Vec<MsgRow>, workspace: &str) -> (Vec<Item>, Stats) {
    let mut items: Vec<Item> = Vec::new();
    let mut by_call: std::collections::HashMap<String, usize> = std::collections::HashMap::new();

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
                    let cid = tc
                        .get("call_id")
                        .and_then(|v| v.as_str())
                        .or_else(|| tc.get("id").and_then(|v| v.as_str()))
                        .unwrap_or("")
                        .to_string();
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
