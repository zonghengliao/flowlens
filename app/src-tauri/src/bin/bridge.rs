//! flowlens-bridge: 无 GUI 的只读命令桥（stdin/stdout JSON 行），给前端 e2e 点击走查用。
//!
//! 协议：每行一个 JSON 请求 `{"id": 1, "cmd": "get_flow", "args": {...}}`，
//! 每行一个 JSON 响应 `{"id": 1, "ok": true, "data": ...}` 或 `{"id": 1, "ok": false, "error": "..."}`。
//!
//! 只实现只读命令（与 lib.rs 的 `#[tauri::command]` 同名同参）；写命令一律返回错误，
//! 这样走查脚本不可能改到真实看板数据。窗口 / 托盘 / 通知类副作用命令做空操作桩。
use flowlens_lib::{
    agents, audit, autostart, cost, doctor, failsig, gitinfo, harness_status, hermes, inbox, live,
    models, query, search, settings, stall, task_action, task_create, task_link, tasklog, usage,
};
use serde_json::{json, Value};
use std::io::{BufRead, Write};

/// 取字符串参数：同时认 camelCase 与 snake_case（Tauri 会把前端 camelCase 转 snake_case）。
fn arg_str(a: &Value, key: &str) -> Option<String> {
    let camel: String = key
        .split('_')
        .enumerate()
        .map(|(i, p)| {
            if i == 0 {
                p.to_string()
            } else {
                let mut c = p.chars();
                match c.next() {
                    Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
                    None => String::new(),
                }
            }
        })
        .collect();
    a.get(key)
        .or_else(|| a.get(&camel))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
}

fn arg_u64(a: &Value, key: &str) -> Option<u64> {
    let camel: String = key
        .split('_')
        .enumerate()
        .map(|(i, p)| {
            if i == 0 {
                p.to_string()
            } else {
                let mut c = p.chars();
                match c.next() {
                    Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
                    None => String::new(),
                }
            }
        })
        .collect();
    a.get(key)
        .or_else(|| a.get(&camel))
        .and_then(|v| v.as_u64())
}

fn to_val<T: serde::Serialize>(x: &T) -> Result<Value, String> {
    serde_json::to_value(x).map_err(|e| e.to_string())
}

/// 写路径 e2e 双保险：必须显式 FLOWLENS_E2E_WRITE=1，且 FLOWLENS_HOME 指向临时目录（不能是真实 ~/.hermes）。
/// 纯函数，便于单测锁死「开关必须为 1 才放行」的方向。
fn write_allowed(
    flag: Option<&str>,
    flowlens_home: Option<&str>,
    real_hermes: &std::path::Path,
) -> bool {
    if flag != Some("1") {
        return false;
    }
    let Some(home) = flowlens_home.filter(|s| !s.trim().is_empty()) else {
        return false;
    };
    let home = std::path::PathBuf::from(home);
    let h = std::fs::canonicalize(&home).unwrap_or(home);
    let r = std::fs::canonicalize(real_hermes).unwrap_or_else(|_| real_hermes.to_path_buf());
    h != r && !h.starts_with(&r)
}

fn e2e_write_allowed() -> bool {
    let flag = std::env::var("FLOWLENS_E2E_WRITE").ok();
    let home = std::env::var("FLOWLENS_HOME").ok();
    let real = flowlens_lib::settings::home_dir()
        .unwrap_or_default()
        .join(".hermes");
    write_allowed(flag.as_deref(), home.as_deref(), &real)
}

fn dispatch(cmd: &str, a: &Value) -> Result<Value, String> {
    match cmd {
        "list_boards" => to_val(&hermes::list_boards()?),
        "list_projects" => {
            let board = arg_str(a, "board").ok_or("缺少 board")?;
            to_val(&hermes::list_projects(&board)?)
        }
        "get_flow" => {
            let board = arg_str(a, "board").ok_or("缺少 board")?;
            let project = arg_str(a, "project").ok_or("缺少 project")?;
            to_val(&hermes::get_flow(&board, &project)?)
        }
        "task_events" => {
            let board = arg_str(a, "board").ok_or("缺少 board")?;
            let task_id = arg_str(a, "task_id").ok_or("缺少 task_id")?;
            let before_id = arg_u64(a, "before_id").map(|x| x as i64);
            let limit = arg_u64(a, "limit").map(|x| x as u32);
            to_val(&hermes::task_events(&board, &task_id, before_id, limit)?)
        }
        "task_body" => {
            let board = arg_str(a, "board").ok_or("缺少 board")?;
            let task_id = arg_str(a, "task_id").ok_or("缺少 task_id")?;
            to_val(&hermes::task_body(&board, &task_id)?)
        }
        "locate_task" => {
            let task_id = arg_str(a, "task_id").ok_or("缺少 task_id")?;
            to_val(&hermes::locate_task(&task_id)?)
        }
        "flow_rev" => {
            let board = arg_str(a, "board").ok_or("缺少 board")?;
            let project = arg_str(a, "project").ok_or("缺少 project")?;
            to_val(&hermes::flow_rev(&board, &project)?)
        }
        "list_models" => to_val(&models::list_models()),
        "list_live" => to_val(&live::list_live()?),
        "agents_overview" => to_val(&agents::overview()?),
        "git_info" => {
            let path = arg_str(a, "path").ok_or("缺少 path")?;
            to_val(&gitinfo::info(&path))
        }
        "git_commits" => {
            let path = arg_str(a, "path").ok_or("缺少 path")?;
            let task_id = arg_str(a, "task_id").ok_or("缺少 task_id")?;
            to_val(&gitinfo::commits(&path, &task_id, 20))
        }
        "task_log" => {
            let board = arg_str(a, "board").ok_or("缺少 board")?;
            let task_id = arg_str(a, "task_id").ok_or("缺少 task_id")?;
            let max_bytes = arg_u64(a, "max_bytes").map(|x| x as u32);
            let from_offset = arg_u64(a, "from_offset");
            to_val(&tasklog::task_log(&board, &task_id, max_bytes, from_offset))
        }
        "run_doctor" => {
            let board = arg_str(a, "board").ok_or("缺少 board")?;
            to_val(&doctor::report(&board))
        }
        "inbox_scan" => {
            let slow = arg_u64(a, "slow_secs").map(|x| x as i64);
            let st = arg_u64(a, "stall_secs").map(|x| x as i64);
            to_val(&inbox::scan(
                slow.unwrap_or(stall::SLOW_DEFAULT_SECS),
                st.unwrap_or(stall::STALL_DEFAULT_SECS),
            ))
        }
        "stall_scan" => {
            let board = arg_str(a, "board").ok_or("缺少 board")?;
            let slow = arg_u64(a, "slow_secs").map(|x| x as i64);
            let st = arg_u64(a, "stall_secs").map(|x| x as i64);
            // FlowLens-56：都不传 → 自适应阈值
            let r = if slow.is_none() && st.is_none() {
                stall::scan_adaptive(&board, stall::SLOW_DEFAULT_SECS, stall::STALL_DEFAULT_SECS)?
            } else {
                stall::scan(
                    &board,
                    slow.unwrap_or(stall::SLOW_DEFAULT_SECS),
                    st.unwrap_or(stall::STALL_DEFAULT_SECS),
                )?
            };
            to_val(&r)
        }
        "failure_signatures" => {
            let board = arg_str(a, "board").ok_or("缺少 board")?;
            to_val(&failsig::scan(&board)?)
        }
        "cost_attr" => {
            let board = arg_str(a, "board").ok_or("缺少 board")?;
            let days = arg_u64(a, "days").unwrap_or(30) as u32;
            to_val(&cost::scan(&board, days))
        }
        "run_query" => {
            let target = arg_str(a, "target").ok_or("缺少 target")?;
            let board = arg_str(a, "board").unwrap_or_default();
            let sql = arg_str(a, "sql").ok_or("缺少 sql")?;
            to_val(&query::run_query(&target, &board, &sql))
        }
        "audit_list" => {
            let limit = arg_u64(a, "limit").unwrap_or(audit::MAX_ENTRIES as u64) as usize;
            to_val(&audit::list(limit))
        }
        "usage_daily" => {
            let board = arg_str(a, "board").ok_or("缺少 board")?;
            let days = arg_u64(a, "days").unwrap_or(30) as u32;
            to_val(&usage::usage_daily(&board, days)?)
        }
        "usage_daily_project" => {
            let board = arg_str(a, "board").unwrap_or_default();
            let project = arg_str(a, "project").unwrap_or_default();
            let days = arg_u64(a, "days").unwrap_or(7) as u32;
            to_val(&usage::usage_daily_project(&board, &project, days)?)
        }
        "usage_machine" => {
            let days = arg_u64(a, "days").unwrap_or(7) as u32;
            to_val(&usage::usage_machine(days)?)
        }
        "global_search" => {
            let q = arg_str(a, "q").unwrap_or_default();
            let limit = arg_u64(a, "limit").unwrap_or(80) as u32;
            to_val(&search::global_search(&q, limit)?)
        }
        "autostart_status" => to_val(&autostart::status()),
        "autostart_set" => {
            let enabled = a
                .get("enabled")
                .and_then(|v| v.as_bool())
                .ok_or("缺少 enabled")?;
            if std::env::var("FLOWLENS_AUTOSTART_DIR")
                .map(|s| !s.trim().is_empty())
                .unwrap_or(false)
            {
                to_val(&autostart::set(enabled)?)
            } else {
                Err(
                    "e2e 桥接仅在设置 FLOWLENS_AUTOSTART_DIR 测试目录时允许切换开机自启"
                        .to_string(),
                )
            }
        }
        "get_settings" => to_val(&settings::load().view()),
        /* 写路径 e2e：只有显式 FLOWLENS_E2E_WRITE=1 且临时 home 才放行真正写入 */
        "create_task" | "task_action" | "task_link" | "task_unlink" if e2e_write_allowed() => {
            match cmd {
                "create_task" => {
                    let board = arg_str(a, "board").ok_or("缺少 board")?;
                    let title = arg_str(a, "title").ok_or("缺少 title")?;
                    let body = arg_str(a, "body");
                    let assignee = arg_str(a, "assignee");
                    let project = arg_str(a, "project");
                    let model = arg_str(a, "model");
                    let provider = arg_str(a, "provider");
                    to_val(&task_create::create(
                        &board,
                        &title,
                        body.as_deref(),
                        assignee.as_deref(),
                        project.as_deref(),
                        model.as_deref(),
                        provider.as_deref(),
                    )?)
                }
                "task_action" => {
                    let board = arg_str(a, "board").ok_or("缺少 board")?;
                    let task_id = arg_str(a, "task_id").ok_or("缺少 task_id")?;
                    let action = arg_str(a, "action").ok_or("缺少 action")?;
                    let payload = a.get("payload").cloned().unwrap_or_else(|| json!({}));
                    to_val(&task_action::run(&board, &task_id, &action, &payload)?)
                }
                _ => {
                    let board = arg_str(a, "board").ok_or("缺少 board")?;
                    let parent = arg_str(a, "parent").ok_or("缺少 parent")?;
                    let child = arg_str(a, "child").ok_or("缺少 child")?;
                    to_val(&task_link::run(
                        &board,
                        &parent,
                        &child,
                        cmd == "task_unlink",
                    )?)
                }
            }
        }
        /* 构建信息（复评 P2-7）：与 lib.rs 的 app_version 同字段，e2e 里也能验「关于」版本行 */
        "app_version" => {
            let epoch: i64 = env!("FLOWLENS_BUILD_TIME").parse().unwrap_or(0);
            Ok(json!({
                "version": env!("CARGO_PKG_VERSION"),
                "sha": env!("FLOWLENS_GIT_SHA"),
                "buildNo": env!("FLOWLENS_BUILD_NO"),
                "builtAt": flowlens_lib::fmt_utc(epoch),
                "builtAtEpoch": epoch,
            }))
        }
        "get_harness_settings" => to_val(&harness_status::view(&settings::load().harness)),
        "probe_harness" => {
            let cfg = settings::load().harness;
            to_val(&harness_status::status(&cfg, doctor::now_sec()))
        }
        "notify_get" => to_val(&settings::load().notify),
        /* 副作用 / 窗口 / 托盘 / 通知类：走查时做空操作桩 */
        "set_mode"
        | "set_tray_title"
        | "system_notify"
        | "open_external_link"
        | "quit_app"
        | "open_board_window"
        | "island_layout"
        | "island_after_move"
        | "island_restore"
        | "save_settings"
        | "save_harness_settings"
        | "notify_set" => Ok(Value::Null),
        "island_visible" | "island_state" => Ok(json!(false)),
        /* 写入类与模型调用：桥接默认拒绝（走查不碰真实数据、不耗 token） */
        "create_task" | "create_board" | "create_project" | "ensure_project" | "task_action"
        | "task_link" | "task_unlink" | "agent_create_task" | "audit_clear" | "save_png_export"
        | "save_text_export" | "notify_send" | "notify_test" | "test_connection" | "ai_summary"
        | "diagnose_task" => Err(format!("e2e 桥接不执行写入/模型命令：{cmd}")),
        other => Err(format!("e2e 桥接未实现命令：{other}")),
    }
}

fn main() {
    let stdin = std::io::stdin();
    let stdout = std::io::stdout();
    let mut out = stdout.lock();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        let req: Value = match serde_json::from_str(line) {
            Ok(v) => v,
            Err(e) => {
                let _ = writeln!(
                    out,
                    "{}",
                    json!({"id": null, "ok": false, "error": e.to_string()})
                );
                let _ = out.flush();
                continue;
            }
        };
        let id = req.get("id").cloned().unwrap_or(Value::Null);
        let cmd = req.get("cmd").and_then(|v| v.as_str()).unwrap_or("");
        let args = req.get("args").cloned().unwrap_or(Value::Null);
        let resp = match dispatch(cmd, &args) {
            Ok(data) => json!({"id": id, "ok": true, "data": data}),
            Err(error) => json!({"id": id, "ok": false, "error": error}),
        };
        let _ = writeln!(out, "{}", resp);
        let _ = out.flush();
    }
}

#[cfg(test)]
mod tests {
    use super::write_allowed;
    use std::path::Path;

    #[test]
    fn write_allowed_requires_flag_and_sandbox_home() {
        let real = Path::new("/home/u/.hermes");
        let tmp = std::env::temp_dir().join("flowlens-write-allowed-probe");
        let tmp_s = tmp.to_string_lossy().to_string();
        // 开关必须是显式 "1"
        assert!(!write_allowed(None, Some(&tmp_s), real));
        assert!(!write_allowed(Some("0"), Some(&tmp_s), real));
        assert!(!write_allowed(Some("true"), Some(&tmp_s), real));
        // 必须指到临时 home，且不能是真实 ~/.hermes 或其子目录
        assert!(!write_allowed(Some("1"), None, real));
        assert!(!write_allowed(Some("1"), Some(""), real));
        assert!(!write_allowed(Some("1"), Some("/home/u/.hermes"), real));
        assert!(!write_allowed(
            Some("1"),
            Some("/home/u/.hermes/kanban"),
            real
        ));
        // 双条件齐备才放行
        assert!(write_allowed(Some("1"), Some(&tmp_s), real));
    }
}
