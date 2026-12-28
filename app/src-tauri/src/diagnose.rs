//! 单卡 AI 诊断：只读采集任务现场（任务行、最近 runs、最近事件、日志尾部），拼中文提示词，
//! 交给本机 Hermes 做一次问答，结果只回前端展示，不落盘、不写日志。
//!
//! 复用 `ai_brief::ask`（同一个 hermes_bin / 240s 超时 / argv 数组 / `-t search` 最小只读工具集 / `--ignore-rules` /
//! 不可信数据约束头由 ai_brief 自动加；复评 P2-2），
//! 采集失败的各块降级为空串/空列表，不阻断诊断。
use crate::ai_brief;
use crate::hermes::{board_db_path, open_ro};
use crate::model::event_label;
use crate::task_create::valid_board;
use crate::tasklog;
use rusqlite::params;
use std::path::Path;

/// 事件里 detail 用到的摘要：payload 取几个常见键，截断 200 字。
fn payload_summary(raw: &str) -> String {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(raw) else {
        return String::new();
    };
    let mut parts: Vec<String> = Vec::new();
    for k in [
        "reason", "error", "message", "summary", "outcome", "model", "provider", "note", "detail",
        "status", "assignee", "cost_usd", "tokens", "prompt",
    ] {
        if let Some(x) = v.get(k) {
            let s = match x {
                serde_json::Value::String(s) => s.clone(),
                other => other.to_string(),
            };
            if !s.is_empty() {
                parts.push(format!("{k}={s}"));
            }
        }
    }
    if parts.is_empty() {
        raw.chars().take(200).collect()
    } else {
        parts.join(" ")
    }
}

/// 拼中文诊断提示词（纯函数，便于单测）：body ≤1500 字、事件 detail ≤200 字、日志 ≤6000 字。
#[allow(clippy::too_many_arguments)]
pub fn build_prompt(
    title: &str,
    status: &str,
    assignee: &str,
    body: &str,
    result: &str,
    last_error: &str,
    runs: &[(String, String, String, String)], // profile, outcome, summary, error
    events: &[(String, String)],               // label, detail
    log_tail: &str,
) -> String {
    let cut = |s: &str, n: usize| -> String {
        let t = s.trim();
        if t.chars().count() <= n {
            t.to_string()
        } else {
            format!("{}…（已截断）", t.chars().take(n).collect::<String>())
        }
    };
    let mut p = String::new();
    p.push_str("你是 Hermes kanban 任务的排查助手。请根据下面的任务现场（全部来自本机看板只读数据），用中文输出三段：\n");
    p.push_str("1) 现状：用两三句说清这张卡现在怎么了；\n");
    p.push_str("2) 最可能原因：按把握从高到低列 1~3 条，每条说明依据（引用现场里的具体信息）；\n");
    p.push_str("3) 建议下一步：列 2~4 条具体可执行的命令/操作。\n");
    p.push_str("要求：只依据下面给出的信息，信息不足就直说，不要编造不存在的日志、提交或数据；不要输出寒暄。\n\n");
    // 诊断现场带上 FlowLens 构建标识（复评 P2-7）：帖给 AI 的现场可追溯是哪一版采的
    p.push_str(&format!(
        "## FlowLens\n- 版本 {} · {}\n\n",
        env!("CARGO_PKG_VERSION"),
        crate::build_tag()
    ));
    p.push_str("## 任务\n");
    p.push_str(&format!(
        "- 标题：{}\n- 状态：{}\n- 负责人：{}\n",
        title, status, assignee
    ));
    if !body.trim().is_empty() {
        p.push_str(&format!("- 描述：{}\n", cut(body, 1500)));
    }
    if !result.trim().is_empty() {
        p.push_str(&format!("- 结果：{}\n", cut(result, 600)));
    }
    if !last_error.trim().is_empty() {
        p.push_str(&format!("- 最近失败错误：{}\n", cut(last_error, 800)));
    }
    p.push_str("\n## 最近运行\n");
    if runs.is_empty() {
        p.push_str("（无运行记录）\n");
    } else {
        for (i, (profile, outcome, summary, error)) in runs.iter().enumerate() {
            let mut line = format!("{}. profile={profile} outcome={outcome}", i + 1);
            if !summary.trim().is_empty() {
                line.push_str(&format!(" summary={}", cut(summary, 200)));
            }
            if !error.trim().is_empty() {
                line.push_str(&format!(" error={}", cut(error, 300)));
            }
            p.push_str(&line);
            p.push('\n');
        }
    }
    p.push_str("\n## 最近事件\n");
    if events.is_empty() {
        p.push_str("（无事件记录）\n");
    } else {
        for (label, detail) in events {
            if detail.trim().is_empty() {
                p.push_str(&format!("- {label}\n"));
            } else {
                p.push_str(&format!("- {label}：{}\n", cut(detail, 200)));
            }
        }
    }
    p.push_str("\n## 运行日志尾部\n");
    let log = log_tail.trim();
    if log.is_empty() {
        p.push_str("（无日志或日志为空）\n");
    } else {
        p.push_str("```\n");
        p.push_str(&cut(log, 6000));
        if !log.ends_with('\n') {
            p.push('\n');
        }
        p.push_str("```\n");
    }
    p
}

/// 采集现场并调本机 Hermes 诊断。
pub fn diagnose(
    board: &str,
    task_id: &str,
    model: Option<&str>,
    provider: Option<&str>,
) -> Result<String, String> {
    let b = board.trim();
    if !valid_board(b) {
        return Err("看板标识不合法".to_string());
    }
    if !tasklog::valid_task_id(task_id) {
        return Err("任务编号不合法".to_string());
    }
    let tid = task_id.trim();
    let db = board_db_path(b)?;
    let con = open_ro(&db)?;

    let row: Option<(String, String, String, String, String, String)> = con
        .query_row(
            "SELECT coalesce(title,''), coalesce(status,''), coalesce(assignee,''), coalesce(body,''), \
             coalesce(result,''), coalesce(last_failure_error,'') FROM tasks WHERE id=?",
            params![tid],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
        )
        .ok();
    let Some((title, status, assignee, body, result, last_error)) = row else {
        return Err(format!("找不到任务 {tid}（看板 {b}）"));
    };

    // 最近 8 条 run：按 id 倒序后再正序展示
    let mut runs: Vec<(String, String, String, String)> = Vec::new();
    if let Ok(mut stmt) = con.prepare(
        "SELECT coalesce(profile,''), coalesce(outcome,''), coalesce(summary,''), coalesce(error,'') \
         FROM task_runs WHERE task_id=? ORDER BY id DESC LIMIT 8",
    ) {
        if let Ok(rows) = stmt.query_map(params![tid], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?))
        }) {
            let mut v: Vec<_> = rows.filter_map(|r| r.ok()).collect();
            v.reverse();
            runs = v;
        }
    }

    // 最近 40 条事件：倒序取后再正序
    let mut events: Vec<(String, String)> = Vec::new();
    if let Ok(mut stmt) = con.prepare(
        "SELECT kind, coalesce(payload,'') FROM task_events WHERE task_id=? ORDER BY id DESC LIMIT 40",
    ) {
        if let Ok(rows) = stmt.query_map(params![tid], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        }) {
            let mut v: Vec<(String, String)> = rows
                .filter_map(|r| r.ok())
                .map(|(kind, payload)| {
                    (event_label(&kind).to_string(), payload_summary(&payload))
                })
                .collect();
            v.reverse();
            events = v;
        }
    }

    // 日志尾部 8KB（只读）
    let log_path = tasklog::log_dir(b).join(format!("{tid}.log"));
    let log_res = tasklog::read_tail(Path::new(&log_path), 8192);
    let log_tail = if log_res.ok {
        log_res.text
    } else {
        String::new()
    };

    let prompt = build_prompt(
        &title,
        &status,
        &assignee,
        &body,
        &result,
        &last_error,
        &runs,
        &events,
        &log_tail,
    );
    ai_brief::ask(&prompt, model, provider)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prompt_contains_every_section() {
        let runs = vec![(
            "backend-developer".to_string(),
            "failed".to_string(),
            "跑了 3 个测试".to_string(),
            "断言失败：x != y".to_string(),
        )];
        let events = vec![("认领".to_string(), "worker=abc".to_string())];
        let p = build_prompt(
            "修登录超时",
            "blocked",
            "backend-developer",
            "描述正文",
            "部分结果",
            "超时 240s",
            &runs,
            &events,
            "ERROR boom\npanic at line 3",
        );
        assert!(p.contains("修登录超时"));
        assert!(p.contains("状态：blocked"));
        assert!(p.contains("profile=backend-developer"));
        assert!(p.contains("断言失败：x != y"));
        assert!(p.contains("认领：worker=abc"));
        assert!(p.contains("ERROR boom"));
        assert!(p.contains("不要编造"));
    }

    #[test]
    fn prompt_truncates_long_body_and_log() {
        let body = "很".repeat(5000);
        let log = "x".repeat(20000);
        let p = build_prompt("T", "done", "a", &body, "", "", &[], &[], &log);
        assert!(p.contains("已截断"));
        assert!(p.len() < 20000, "len={}", p.len());
        // 日志截断到 6000 字
        assert!(p.contains("（无日志或日志为空）") == false);
    }

    #[test]
    fn prompt_marks_empty_log_and_runs() {
        let p = build_prompt("T", "todo", "a", "", "", "", &[], &[], "");
        assert!(p.contains("（无运行记录）"));
        assert!(p.contains("（无事件记录）"));
        assert!(p.contains("（无日志或日志为空）"));
    }

    #[test]
    fn payload_summary_picks_keys() {
        let s = payload_summary(r#"{"reason":"context over","model":"m","extra":"x"}"#);
        assert!(s.contains("reason=context over"));
        assert!(s.contains("model=m"));
        assert!(!s.contains("extra"));
        assert_eq!(payload_summary("not json"), "");
    }
}
