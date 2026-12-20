//! Text helpers: command cleanup, path shortening, tool result classification.
//! Ported 1:1 from prototype/build_data.py so the probe CLI and the app agree.
use crate::model::Info;
use serde_json::Value;

pub fn trim_chars(s: &str, n: usize) -> String {
    let t = s.trim();
    let count = t.chars().count();
    if count <= n {
        t.to_string()
    } else {
        let keep: String = t.chars().take(n.saturating_sub(1)).collect();
        format!("{}…", keep)
    }
}

pub fn take_chars(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}

pub fn rel_path(p: &str, ws: &str) -> String {
    let mut p = p.to_string();
    if !ws.is_empty() {
        let w = ws.trim_end_matches('/');
        let prefix = format!("{}/", w);
        if p.starts_with(&prefix) {
            p = p[prefix.len()..].to_string();
        }
    }
    let parts: Vec<&str> = p.split('/').collect();
    if parts.len() > 4 {
        format!("…/{}", parts[parts.len() - 3..].join("/"))
    } else {
        p
    }
}

fn is_env_prefix(seg: &str) -> bool {
    for w in ["cd", "export", "source", "set", "unset", "true", "echo"] {
        if let Some(rest) = seg.strip_prefix(w) {
            if w == "set" {
                // "set -e" / "set -o pipefail" counts; bare "set x=1" does not
                if rest.starts_with(" -") {
                    return true;
                }
                continue;
            }
            match rest.chars().next() {
                None => return true,
                Some(c) if !(c.is_alphanumeric() || c == '_') => return true,
                _ => {}
            }
        }
    }
    false
}

fn strip_tail(s: &str) -> String {
    let t = s.trim_end();
    if let Some(pos) = t.rfind('|') {
        let after = t[pos + 1..].trim();
        if let Some(rest) = after.strip_prefix("tail") {
            let n = rest.trim();
            if let Some(digits) = n.strip_prefix('-') {
                if !digits.is_empty() && digits.chars().all(|c| c.is_ascii_digit()) {
                    let mut head = t[..pos].trim_end().to_string();
                    loop {
                        let mut changed = false;
                        for pat in ["2>&1", ">&1", "1>&2"] {
                            if let Some(h) = head.strip_suffix(pat) {
                                head = h.trim_end().to_string();
                                changed = true;
                            }
                        }
                        if !changed {
                            break;
                        }
                    }
                    return head;
                }
            }
        }
    }
    t.to_string()
}

pub fn clean_cmd(cmd: &str) -> String {
    let stripped = cmd.trim();
    let line = stripped.lines().next().unwrap_or("");
    let parts: Vec<&str> = line.split("&&").map(|x| x.trim()).collect();
    let keep: Vec<&str> = parts
        .iter()
        .copied()
        .filter(|x| !is_env_prefix(x))
        .collect();
    let joined = if keep.is_empty() {
        line.to_string()
    } else {
        keep.join(" && ")
    };
    trim_chars(&strip_tail(&joined), 160)
}

pub fn summarize(name: &str, args: &serde_json::Map<String, Value>, ws: &str) -> String {
    let s = |k: &str| {
        args.get(k)
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string()
    };
    match name {
        "terminal" => clean_cmd(&s("command")),
        "patch" | "write_file" | "read_file" => {
            let rel = rel_path(&s("path"), ws);
            if rel.is_empty() {
                name.to_string()
            } else {
                format!("{} {}", name, rel)
            }
        }
        "search_files" => format!("search {}", take_chars(&s("pattern"), 40)),
        _ => {
            for k in ["path", "command", "query", "prompt", "title"] {
                if let Some(v) = args.get(k) {
                    let text = match v {
                        Value::String(x) => x.clone(),
                        other => other.to_string(),
                    };
                    return format!("{} {}", name, take_chars(&text, 70));
                }
            }
            name.to_string()
        }
    }
}

fn last_lines(s: &str, n: usize) -> String {
    let lines: Vec<&str> = s.trim().lines().collect();
    let start = lines.len().saturating_sub(n);
    lines[start..].join("\n")
}

fn err_text(res: &Value) -> String {
    for k in ["error", "lint", "message"] {
        match res.get(k) {
            Some(Value::String(s)) if !s.is_empty() => return s.clone(),
            Some(Value::Null) | None => {}
            Some(other) => return other.to_string(),
        }
    }
    String::new()
}

/// (status, info) for a tool result payload.
pub fn classify(tool: &str, res: &Value) -> (&'static str, Info) {
    let mut info = Info::default();
    match tool {
        "terminal" => {
            let code = res.get("exit_code").and_then(|v| v.as_i64());
            let err = match res.get("error") {
                Some(Value::String(s)) if !s.is_empty() => Some(s.clone()),
                Some(Value::Null) | None => None,
                Some(other) => Some(other.to_string()),
            };
            let ok = (code.is_none() || code == Some(0)) && err.is_none();
            info.exit = code;
            if !ok {
                let out = res
                    .get("output")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let combined = match &err {
                    Some(e) if !e.is_empty() => format!("{}\n{}", out, e),
                    _ => out,
                };
                info.tail = Some(trim_chars(&last_lines(&combined, 8), 900));
            }
            (if ok { "ok" } else { "failed" }, info)
        }
        "patch" => {
            let ok = res
                .get("success")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let diff = res.get("diff").and_then(|v| v.as_str()).unwrap_or("");
            let mut added = 0i64;
            let mut removed = 0i64;
            for l in diff.lines() {
                if l.starts_with('+') && !l.starts_with("+++") {
                    added += 1;
                } else if l.starts_with('-') && !l.starts_with("---") {
                    removed += 1;
                }
            }
            info.added = Some(added);
            info.removed = Some(removed);
            if !ok {
                info.tail = Some(trim_chars(&err_text(res), 600));
            }
            (if ok { "ok" } else { "failed" }, info)
        }
        "write_file" => {
            let verified = res
                .get("verified")
                .and_then(|v| v.as_bool())
                .unwrap_or(true);
            let has_err = matches!(res.get("error"), Some(Value::String(s)) if !s.is_empty())
                || matches!(res.get("error"), Some(v) if !v.is_null());
            let ok = verified && !has_err;
            info.bytes = res.get("bytes_written").and_then(|v| v.as_i64());
            if !ok {
                info.tail = Some(trim_chars(&err_text(res), 600));
            }
            (if ok { "ok" } else { "failed" }, info)
        }
        "read_file" => {
            if res
                .get("not_found")
                .and_then(|v| v.as_bool())
                .unwrap_or(false)
            {
                info.tail = Some("file not found".into());
                return ("failed", info);
            }
            ("ok", info)
        }
        _ => {
            let has_err = match res.get("error") {
                Some(Value::Null) | None => false,
                Some(Value::String(s)) => !s.is_empty(),
                Some(_) => true,
            };
            if has_err {
                info.tail = Some(trim_chars(&err_text(res), 600));
                return ("failed", info);
            }
            ("ok", info)
        }
    }
}

// ---------- event detail ----------

fn g(p: &serde_json::Map<String, Value>, keys: &[&str]) -> Option<String> {
    for k in keys {
        match p.get(*k) {
            Some(Value::Null) | None => {}
            Some(Value::String(s)) if s.is_empty() => {}
            Some(Value::String(s)) => return Some(s.clone()),
            Some(Value::Number(n)) => return Some(n.to_string()),
            Some(Value::Bool(b)) => return Some(b.to_string()),
            Some(other) => return Some(other.to_string()),
        }
    }
    None
}

pub fn ev_detail(kind: &str, p: &serde_json::Map<String, Value>) -> String {
    let or = |v: Option<String>| v.unwrap_or_default();
    match kind {
        "dependency_wait" => format!("等待父任务 {} 完成", or(g(p, &["parent"]))),
        "claimed" => format!(
            "run #{} · lock {}",
            or(g(p, &["run_id"])),
            or(g(p, &["lock"]))
        ),
        "spawned" | "worker_bound" => format!("pid {}", or(g(p, &["pid"]))),
        "owner_admitted" => format!("pid {} · 会话已建立", or(g(p, &["pid"]))),
        "worker_result" => format!("exit={}", or(g(p, &["exit_code"]))),
        "created" => {
            let st = or(g(p, &["status"]));
            format!(
                "assignee={} · {}",
                or(g(p, &["assignee"])),
                if st.is_empty() {
                    st.clone()
                } else {
                    crate::model::status_label(&st).to_string()
                }
            )
        }
        "blocked" => trim_chars(&or(g(p, &["reason", "kind"])), 60),
        "status" => format!(
            "{} → {}",
            g(p, &["from"]).unwrap_or_else(|| "?".into()),
            g(p, &["to"]).unwrap_or_else(|| "?".into())
        ),
        "commented" => format!("{} 评论", or(g(p, &["author"]))),
        "timed_out" => "运行超时".into(),
        "crashed" => {
            let v = g(p, &["error", "reason"]).unwrap_or_else(|| "进程异常退出".into());
            trim_chars(&v, 60)
        }
        "edited" => "编辑了任务内容".into(),
        _ => String::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn clean_cmd_strips_env_and_tail() {
        assert_eq!(
            clean_cmd("cd /x && export A=1 && cargo test -p foo 2>&1 | tail -30"),
            "cargo test -p foo"
        );
        assert_eq!(clean_cmd("echo hi"), "echo hi");
        assert_eq!(rel_path("/ws/a/b/c/d/e.rs", "/ws"), "…/c/d/e.rs");
        assert_eq!(rel_path("/ws/a.rs", "/ws"), "a.rs");
    }

    #[test]
    fn classify_terminal() {
        let (st, info) = classify("terminal", &json!({"exit_code": 0, "output": "x"}));
        assert_eq!(st, "ok");
        assert_eq!(info.exit, Some(0));
        let (st, info) = classify("terminal", &json!({"exit_code": 101, "output": "l1\nl2"}));
        assert_eq!(st, "failed");
        assert_eq!(info.tail.as_deref(), Some("l1\nl2"));
    }

    #[test]
    fn classify_patch_counts_lines() {
        let (st, info) = classify(
            "patch",
            &json!({"success": true, "diff": "--- a\n+++ b\n@@\n-old\n+new\n+more"}),
        );
        assert_eq!(st, "ok");
        assert_eq!(info.added, Some(2));
        assert_eq!(info.removed, Some(1));
    }
}
