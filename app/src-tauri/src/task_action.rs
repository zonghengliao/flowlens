//! 抽屉任务轻操作 —— 经本机 Hermes 官方 kanban CLI 写入（仅本机模式）。
//!
//! 参数对照表（用 `hermes kanban <子命令> --help` 逐条核对；`--board` 是全局参数，
//! 必须紧跟 `kanban`、放在子命令之前）。下表里 argv 都省略了公共前缀
//! `kanban --board <看板>`：
//!
//! | action     | 子命令与参数                                                    | payload                        |
//! |------------|-----------------------------------------------------------------|--------------------------------|
//! | `unblock`  | `unblock <id> [--reason R]`                                     | `reason?`                      |
//! | `block`    | `block <id> [--kind K] <reason...>`（reason 是位置参数，没有 `--reason`） | `reason`（必填）、`kind?` |
//! | `promote`  | `promote <id> [reason...]`（位置参数，没有 `--reason`）           | `reason?`                      |
//! | `reassign` | `reassign <id> <profile> [--reclaim] [--reason R]`              | `to`、`reclaim?`、`reason?`    |
//! | `set_model`| `set-model <id> <model\|none> [--provider P]`                   | `model?`、`provider?`          |
//! | `priority` | `edit <id> --priority <整数>`                                   | `value`（整数）                |
//! | `archive`  | `archive <id>`                                                  | 无                             |
//!
//! 几个容易踩的点（均已对照 CLI 实现确认）：
//! - `block` / `promote` 的 `reason` 是 `nargs="*"` 位置参数，没有 `--reason` 选项；
//!   `unblock` / `reassign` 才有 `--reason`。
//! - `set-model`：`model` 省略或传 `none` 都是「清空覆盖」；只传 `--provider` 而不给真实
//!   `model` 会被 CLI 拒绝（provider 必须与 model 配对），这里先一步给出中文错误。
//! - `reassign` 对 running 的任务必须带 `--reclaim`，否则 CLI 拒绝；`to` 传 `none` 表示取消指派。
//! - `archive` 只做归档（`archive <id>`），不碰 `--rm`（那是永久删除）。
//!
//! 所有参数以 argv 数组传给子进程、绝不经过 shell；30 秒超时；成功返回 stdout 摘要，
//! 失败返回 stderr 截断（整条 ≤500 字）。
//!
//! 子进程环境原样继承（与 `task_create` 一致，这里不擅自去掉 Hermes 的围栏变量）。
//! 注意：如果 FlowLens 是从一个「worker 壳」里起的（环境里带着 `HERMES_DELEGATED_CHILD_CONTEXT`、
//! `HERMES_KANBAN_TASK`、`HERMES_KANBAN_DB`），Hermes CLI 会按 worker 身份拒绝改动
//! （`delegate_task child contexts cannot mutate…` / `worker is scoped to task …`），
//! 错误会原样透给前端。正常从桌面 / 普通终端启动 App 不会带这些变量。

use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use crate::task_create::{hermes_bin, prepare_cli_env, valid_board};

pub const REASON_MAX: usize = 500;
pub const MODEL_MAX: usize = 160;
pub const PROVIDER_MAX: usize = 80;
pub const PROFILE_MAX: usize = 64;
pub const PRIORITY_MIN: i64 = -1000;
pub const PRIORITY_MAX: i64 = 1000;
/// 失败文案的总长度上限（含前缀）。
pub const ERR_MAX: usize = 500;
/// 成功摘要的长度上限。
pub const OUT_MAX: usize = 300;
const RUN_TIMEOUT: Duration = Duration::from_secs(30);

/// `block --kind` 的合法取值（与 CLI 的 choices 一致）。
pub const BLOCK_KINDS: [&str; 4] = ["capability", "dependency", "needs_input", "transient"];

/// 任务编号校验：`t_` + 8-16 位字母数字（现有形态如 `t_128d59c6`、`t_ca558022`）。
pub fn valid_task_id(id: &str) -> bool {
    let Some(rest) = id.strip_prefix("t_") else {
        return false;
    };
    rest.chars().all(|c| c.is_ascii_alphanumeric()) && (8..=16).contains(&rest.len())
}

/// 取 payload 里的可选字符串字段：缺失 / null / 纯空白 → `None`；不是字符串 → 中文 Err。
fn opt_text(payload: &serde_json::Value, key: &str) -> Result<Option<String>, String> {
    match payload.get(key) {
        None | Some(serde_json::Value::Null) => Ok(None),
        Some(serde_json::Value::String(s)) => {
            let t = s.trim();
            if t.is_empty() {
                Ok(None)
            } else {
                Ok(Some(t.to_string()))
            }
        }
        Some(_) => Err(format!("参数 {key} 必须是字符串")),
    }
}

/// 取 payload 里的可选布尔字段：缺失 / null → `false`；不是布尔 → 中文 Err。
fn opt_bool(payload: &serde_json::Value, key: &str) -> Result<bool, String> {
    match payload.get(key) {
        None | Some(serde_json::Value::Null) => Ok(false),
        Some(serde_json::Value::Bool(b)) => Ok(*b),
        Some(_) => Err(format!("参数 {key} 必须是布尔值")),
    }
}

/// 自由文本（原因）校验：去首尾空白；拒绝过长、控制字符、以及以 `-` 开头
/// （否则会被 CLI 的 argparse 当成选项，报一句看不懂的错）。
fn clean_text(raw: &str, label: &str, max: usize) -> Result<Option<String>, String> {
    let s = raw.trim();
    if s.is_empty() {
        return Ok(None);
    }
    if s.chars().count() > max {
        return Err(format!("{label}太长（最多 {max} 字）"));
    }
    if s.starts_with('-') {
        return Err(format!("{label}不能以 - 开头（会被命令行当成选项）"));
    }
    if s.chars().any(|c| c.is_control() && c != '\n') {
        return Err(format!("{label}不能包含控制字符"));
    }
    Ok(Some(s.to_string()))
}

fn opt_reason(
    payload: &serde_json::Value,
    key: &str,
    label: &str,
) -> Result<Option<String>, String> {
    match opt_text(payload, key)? {
        Some(s) => clean_text(&s, label, REASON_MAX),
        None => Ok(None),
    }
}

fn valid_model(m: &str) -> Result<String, String> {
    if m.chars().count() > MODEL_MAX
        || m.starts_with('-')
        || m.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return Err("模型标识不合法".to_string());
    }
    Ok(m.to_string())
}

fn valid_provider(p: &str) -> Result<String, String> {
    if p.chars().count() > PROVIDER_MAX
        || p.starts_with('-')
        || !p
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | ':' | '.'))
    {
        return Err("模型提供方不合法".to_string());
    }
    Ok(p.to_string())
}

/// 改派目标：Hermes profile 名（或 `none` 取消指派）——字母数字 / `-` / `_`。
fn valid_profile(p: &str) -> Result<String, String> {
    if p.is_empty()
        || p.chars().count() > PROFILE_MAX
        || p.starts_with('-')
        || !p
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
    {
        return Err("改派目标不合法（只能填负责人名称，或 none 取消指派）".to_string());
    }
    Ok(p.to_string())
}

/// 优先级：`payload.value` 必须是整数（数字或纯整数字符串），范围 -1000 ~ 1000。
fn parse_priority(payload: &serde_json::Value) -> Result<i64, String> {
    let raw = payload
        .get("value")
        .ok_or_else(|| "缺少优先级（payload.value）".to_string())?;
    let n = match raw {
        serde_json::Value::Number(num) => num.as_i64(),
        serde_json::Value::String(s) => s.trim().parse::<i64>().ok(),
        _ => None,
    }
    .ok_or_else(|| "优先级必须是整数".to_string())?;
    if !(PRIORITY_MIN..=PRIORITY_MAX).contains(&n) {
        return Err(format!("优先级超出范围（{PRIORITY_MIN} ~ {PRIORITY_MAX}）"));
    }
    Ok(n)
}

/// 校验并拼出 `hermes kanban --board <看板> <子命令> ...` 的完整参数（不含可执行文件本身）。
pub fn build_args(
    action: &str,
    board: &str,
    task_id: &str,
    payload: &serde_json::Value,
) -> Result<Vec<String>, String> {
    let action = action.trim();
    if action.is_empty() {
        return Err("操作不能为空".to_string());
    }
    let board = board.trim();
    if !valid_board(board) {
        return Err("看板名称不合法".to_string());
    }
    let task_id = task_id.trim();
    if !valid_task_id(task_id) {
        return Err("任务编号不合法（应形如 t_128d59c6）".to_string());
    }

    // `--board` 是全局参数，紧跟 kanban、放在子命令之前
    let mut a: Vec<String> = vec![
        "kanban".to_string(),
        "--board".to_string(),
        board.to_string(),
    ];

    match action {
        // 解除阻塞：`unblock <id> [--reason R]`（--reason 是选项）
        "unblock" => {
            a.push("unblock".to_string());
            a.push(task_id.to_string());
            if let Some(r) = opt_reason(payload, "reason", "解除阻塞原因")? {
                a.push("--reason".to_string());
                a.push(r);
            }
        }
        // 标记阻塞：`block <id> [--kind K] <reason...>`（reason 是位置参数，必须非空）
        "block" => {
            let reason = opt_reason(payload, "reason", "阻塞原因")?
                .ok_or_else(|| "阻塞原因不能为空".to_string())?;
            let kind = opt_text(payload, "kind")?;
            if let Some(k) = &kind {
                if !BLOCK_KINDS.contains(&k.as_str()) {
                    return Err(
                        "阻塞类型不合法（可选 capability / dependency / needs_input / transient）"
                            .to_string(),
                    );
                }
            }
            a.push("block".to_string());
            a.push(task_id.to_string());
            if let Some(k) = kind {
                a.push("--kind".to_string());
                a.push(k);
            }
            a.push(reason);
        }
        // 重试（手动提升）：`promote <id> [reason...]`（reason 是位置参数）
        "promote" => {
            a.push("promote".to_string());
            a.push(task_id.to_string());
            if let Some(r) = opt_reason(payload, "reason", "重试原因")? {
                a.push(r);
            }
        }
        // 改派：`reassign <id> <profile> [--reclaim] [--reason R]`
        "reassign" => {
            let to =
                opt_text(payload, "to")?.ok_or_else(|| "缺少改派目标（payload.to）".to_string())?;
            let to = valid_profile(&to)?;
            let reclaim = opt_bool(payload, "reclaim")?;
            let reason = opt_reason(payload, "reason", "改派原因")?;
            a.push("reassign".to_string());
            a.push(task_id.to_string());
            a.push(to);
            if reclaim {
                a.push("--reclaim".to_string());
            }
            if let Some(r) = reason {
                a.push("--reason".to_string());
                a.push(r);
            }
        }
        // 改模型：`set-model <id> <model|none> [--provider P]`
        // model 省略 / 空 / `none` 都是清空覆盖；provider 只能配真实 model。
        "set_model" => {
            let model_raw = opt_text(payload, "model")?;
            let provider_raw = opt_text(payload, "provider")?;
            let clearing = match model_raw.as_deref() {
                None => true,
                Some(m) => m.eq_ignore_ascii_case("none"),
            };
            if clearing {
                if provider_raw.is_some() {
                    return Err(
                        "清空模型时不能同时指定 provider（provider 必须与 model 配对）".to_string(),
                    );
                }
                a.push("set-model".to_string());
                a.push(task_id.to_string());
                a.push("none".to_string());
            } else {
                let model = valid_model(model_raw.as_deref().unwrap_or(""))?;
                let provider = match provider_raw.as_deref() {
                    Some(p) => Some(valid_provider(p)?),
                    None => None,
                };
                a.push("set-model".to_string());
                a.push(task_id.to_string());
                a.push(model);
                if let Some(p) = provider {
                    a.push("--provider".to_string());
                    a.push(p);
                }
            }
        }
        // 改优先级：`edit <id> --priority <整数>`
        "priority" => {
            let n = parse_priority(payload)?;
            a.push("edit".to_string());
            a.push(task_id.to_string());
            a.push("--priority".to_string());
            a.push(n.to_string());
        }
        // 归档：`archive <id>`（不用 --rm，那是永久删除）
        "archive" => {
            a.push("archive".to_string());
            a.push(task_id.to_string());
        }
        // 验收通过/完成：`complete <id> [--result R] [--summary S]`（绝不传 --force：不覆盖在跑的认领）
        "complete" => {
            a.push("complete".to_string());
            a.push(task_id.to_string());
            if let Some(r) = opt_reason(payload, "result", "结果说明")? {
                a.push("--result".to_string());
                a.push(r);
            }
            if let Some(s) = opt_reason(payload, "summary", "完成总结")? {
                a.push("--summary".to_string());
                a.push(s);
            }
        }
        // 打回：`reopen-review <id> --reason <reason>`（人工审阅 review 任务打回，回到 ready/todo 并留评论；
        // CLI 的 `request-changes` 只接受「正在跑的评审 run」，对停在 review 的任务会报 not in an active review run）
        "request_changes" => {
            let reason = opt_reason(payload, "reason", "打回原因")?
                .ok_or_else(|| "打回原因不能为空".to_string())?;
            a.push("reopen-review".to_string());
            a.push(task_id.to_string());
            a.push("--reason".to_string());
            a.push(reason);
        }
        // 评论：`comment <id> <text...>`（纯评论，不改状态）
        "comment" => {
            let text = opt_reason(payload, "text", "评论内容")?
                .ok_or_else(|| "评论内容不能为空".to_string())?;
            a.push("comment".to_string());
            a.push(task_id.to_string());
            a.push(text);
        }
        other => {
            return Err(format!(
                "未知的操作：{other}（支持 unblock / block / promote / reassign / set_model / priority / archive / complete / request_changes / comment）"
            ));
        }
    }
    Ok(a)
}

/// 按「字符数」截断（中文按字数，不按字节），超长时末尾补 `…`，结果不超过 `max` 字。
pub fn truncate_chars(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        return s.to_string();
    }
    let mut t: String = s.chars().take(max.saturating_sub(1)).collect();
    t.push('…');
    t
}

/// 把 CLI 输出压成一行（去掉多余空白 / 换行），取「stdout 摘要」给前端提示。
pub fn stdout_summary(out: &str) -> String {
    let flat = out.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.is_empty() {
        return "操作已完成（Hermes 无输出）".to_string();
    }
    truncate_chars(&flat, OUT_MAX)
}

/// 失败文案：优先 stderr（CLI 的错误都走 stderr），为空退回 stdout；整条 ≤500 字。
pub fn fail_message(action: &str, stderr: &str, stdout: &str) -> String {
    let msg = if !stderr.trim().is_empty() {
        stderr.trim()
    } else {
        stdout.trim()
    };
    let msg = if msg.is_empty() {
        "（Hermes 没有输出错误信息）"
    } else {
        msg
    };
    truncate_chars(&format!("Hermes 执行失败（{action}）：{msg}"), ERR_MAX)
}

/// 真正执行一次任务操作：起 hermes 子进程，最多等 30 秒（与 task_create 同一套写法）。
/// 成功返回 stdout 摘要，失败返回 stderr 截断（≤500 字）。
fn run_inner(
    board: &str,
    task_id: &str,
    action: &str,
    payload: &serde_json::Value,
) -> Result<String, String> {
    let args = build_args(action, board, task_id, payload)?;
    let action = action.trim();
    let bin = hermes_bin();
    let mut cmd = Command::new(&bin);
    prepare_cli_env(&mut cmd);
    let mut child = cmd
        .args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("无法启动 Hermes（{}）：{e}", bin.display()))?;

    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {
                if start.elapsed() > RUN_TIMEOUT {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(format!("Hermes 执行超时（30 秒）：{action}"));
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(e) => return Err(format!("等待 Hermes 失败：{e}")),
        }
    }
    let out = child
        .wait_with_output()
        .map_err(|e| format!("读取 Hermes 输出失败：{e}"))?;
    let stdout = String::from_utf8_lossy(&out.stdout);
    let stderr = String::from_utf8_lossy(&out.stderr);
    if out.status.success() {
        Ok(stdout_summary(&stdout))
    } else {
        Err(fail_message(action, &stderr, &stdout))
    }
}

/// 抽屉动作（含操作审计留痕，FlowLens-50）：动作名进 act，结果摘要截到 120 字。
pub fn run(
    board: &str,
    task_id: &str,
    action: &str,
    payload: &serde_json::Value,
) -> Result<String, String> {
    let r = run_inner(board, task_id, action, payload);
    let note = match &r {
        Ok(s) => s.clone(),
        Err(e) => e.clone(),
    };
    crate::audit::record(
        &format!("task_action:{}", action.trim()),
        &format!("{board}/{task_id}"),
        r.is_ok(),
        &note,
    );
    r
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const ID: &str = "t_128d59c6";

    fn args(action: &str, board: &str, id: &str, payload: serde_json::Value) -> Vec<String> {
        build_args(action, board, id, &payload).unwrap()
    }

    fn v(parts: &[&str]) -> Vec<String> {
        parts.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn valid_task_id_shapes() {
        assert!(valid_task_id("t_128d59c6"));
        assert!(valid_task_id("t_ca558022"));
        assert!(valid_task_id("t_abcd1234ef5678ab")); // 16 位
        assert!(valid_task_id("t_00000000"));
        assert!(!valid_task_id("t_1234567")); // 7 位，太短
        assert!(!valid_task_id("t_abcd1234ef5678abc")); // 17 位，太长
        assert!(!valid_task_id("x_128d59c6"));
        assert!(!valid_task_id("t128d59c6"));
        assert!(!valid_task_id("t_128d59c6; rm -rf /"));
        assert!(!valid_task_id("t_128d 59c6"));
        assert!(!valid_task_id(""));
        assert!(!valid_task_id("t_"));
        assert!(!valid_task_id("t_任务编号1234"));
    }

    #[test]
    fn unblock_args() {
        assert_eq!(
            args(
                "unblock",
                "flowlens",
                ID,
                json!({"reason": "  人工确认已处理  "})
            ),
            v(&[
                "kanban",
                "--board",
                "flowlens",
                "unblock",
                ID,
                "--reason",
                "人工确认已处理"
            ])
        );
        // reason 可选：不传就不带 --reason
        assert_eq!(
            args("unblock", "flowlens", ID, json!({})),
            v(&["kanban", "--board", "flowlens", "unblock", ID])
        );
        assert_eq!(
            args("unblock", "flowlens", ID, json!({"reason": "   "})),
            v(&["kanban", "--board", "flowlens", "unblock", ID])
        );
        // 动作名/看板/编号两侧空白被 trim
        assert_eq!(
            args(
                " unblock ",
                " flowlens ",
                " t_128d59c6 ",
                serde_json::Value::Null
            ),
            v(&["kanban", "--board", "flowlens", "unblock", ID])
        );
    }

    #[test]
    fn block_args() {
        // reason 是位置参数（CLI 没有 --reason），kind 可选
        assert_eq!(
            args(
                "block",
                "flowlens",
                ID,
                json!({"reason": "等老大确认口径", "kind": "needs_input"})
            ),
            v(&[
                "kanban",
                "--board",
                "flowlens",
                "block",
                ID,
                "--kind",
                "needs_input",
                "等老大确认口径"
            ])
        );
        assert_eq!(
            args("block", "flowlens", ID, json!({"reason": "缺依赖"})),
            v(&["kanban", "--board", "flowlens", "block", ID, "缺依赖"])
        );
        // 四种合法 kind
        for k in BLOCK_KINDS {
            let a = args("block", "flowlens", ID, json!({"reason": "r", "kind": k}));
            let ki = a.iter().position(|x| x == "--kind").unwrap();
            assert_eq!(a[ki + 1], k);
        }
        // 原因必填
        assert!(build_args("block", "flowlens", ID, &json!({})).is_err());
        assert!(build_args("block", "flowlens", ID, &json!({"reason": "   "})).is_err());
        // 非法 kind
        assert!(build_args(
            "block",
            "flowlens",
            ID,
            &json!({"reason": "r", "kind": "bogus"})
        )
        .is_err());
        // 原因太长 / 以 - 开头
        assert!(build_args(
            "block",
            "flowlens",
            ID,
            &json!({"reason": "长".repeat(REASON_MAX + 1)})
        )
        .is_err());
        assert!(build_args("block", "flowlens", ID, &json!({"reason": "--force 乱来"})).is_err());
        // 原因不是字符串
        assert!(build_args("block", "flowlens", ID, &json!({"reason": 123})).is_err());
    }

    #[test]
    fn promote_args() {
        assert_eq!(
            args("promote", "flowlens", ID, json!({})),
            v(&["kanban", "--board", "flowlens", "promote", ID])
        );
        // 审计原因也是位置参数
        assert_eq!(
            args("promote", "flowlens", ID, json!({"reason": " 重试一次 "})),
            v(&["kanban", "--board", "flowlens", "promote", ID, "重试一次"])
        );
    }

    #[test]
    fn reassign_args() {
        assert_eq!(
            args(
                "reassign",
                "flowlens",
                ID,
                json!({"to": "backend-developer"})
            ),
            v(&[
                "kanban",
                "--board",
                "flowlens",
                "reassign",
                ID,
                "backend-developer"
            ])
        );
        // running 任务需要 --reclaim；reason 可跟
        assert_eq!(
            args(
                "reassign",
                "flowlens",
                ID,
                json!({"to": "frontend-developer", "reclaim": true, "reason": "换人接手"})
            ),
            v(&[
                "kanban",
                "--board",
                "flowlens",
                "reassign",
                ID,
                "frontend-developer",
                "--reclaim",
                "--reason",
                "换人接手"
            ])
        );
        // to = none 表示取消指派
        assert_eq!(
            args("reassign", "flowlens", ID, json!({"to": "none"})),
            v(&["kanban", "--board", "flowlens", "reassign", ID, "none"])
        );
        // 缺 to / 非法 to / reclaim 非布尔
        assert!(build_args("reassign", "flowlens", ID, &json!({})).is_err());
        assert!(build_args("reassign", "flowlens", ID, &json!({"to": "a b"})).is_err());
        assert!(build_args("reassign", "flowlens", ID, &json!({"to": "a;rm"})).is_err());
        assert!(build_args("reassign", "flowlens", ID, &json!({"to": "-x"})).is_err());
        assert!(build_args(
            "reassign",
            "flowlens",
            ID,
            &json!({"to": "manong", "reclaim": "yes"})
        )
        .is_err());
    }

    #[test]
    fn set_model_args() {
        assert_eq!(
            args(
                "set_model",
                "flowlens",
                ID,
                json!({"model": "deepseek-flash", "provider": "deepseek"})
            ),
            v(&[
                "kanban",
                "--board",
                "flowlens",
                "set-model",
                ID,
                "deepseek-flash",
                "--provider",
                "deepseek"
            ])
        );
        // 只给 model
        assert_eq!(
            args(
                "set_model",
                "flowlens",
                ID,
                json!({"model": " deepseek-reasoner "})
            ),
            v(&[
                "kanban",
                "--board",
                "flowlens",
                "set-model",
                ID,
                "deepseek-reasoner"
            ])
        );
        // model=none / 省略 / 空串 → 清空覆盖（CLI 语义），不带 provider
        for p in [
            json!({"model": "none"}),
            json!({"model": "NONE"}),
            json!({"model": "  "}),
            json!({}),
            serde_json::Value::Null,
        ] {
            assert_eq!(
                args("set_model", "flowlens", ID, p),
                v(&["kanban", "--board", "flowlens", "set-model", ID, "none"])
            );
        }
        // provider 与 model 必须配对：只给 provider → Err；清空 + provider → Err
        assert!(build_args(
            "set_model",
            "flowlens",
            ID,
            &json!({"provider": "deepseek"})
        )
        .is_err());
        assert!(build_args(
            "set_model",
            "flowlens",
            ID,
            &json!({"model": "none", "provider": "deepseek"})
        )
        .is_err());
        // 非法 model / provider
        assert!(build_args("set_model", "flowlens", ID, &json!({"model": "-m"})).is_err());
        assert!(build_args("set_model", "flowlens", ID, &json!({"model": "a b"})).is_err());
        assert!(build_args(
            "set_model",
            "flowlens",
            ID,
            &json!({"model": "deepseek-flash", "provider": "p;rm"})
        )
        .is_err());
        // 本地 provider 的 custom:<name> 与带斜杠的模型 id 也能通过
        assert!(build_args(
            "set_model",
            "flowlens",
            ID,
            &json!({"model": "hf:org/Qwen4-35B-Q8_0.gguf", "provider": "custom:magnitude"})
        )
        .is_ok());
    }

    #[test]
    fn priority_args() {
        // 走 edit --priority
        assert_eq!(
            args("priority", "flowlens", ID, json!({"value": 2})),
            v(&[
                "kanban",
                "--board",
                "flowlens",
                "edit",
                ID,
                "--priority",
                "2"
            ])
        );
        assert_eq!(
            args("priority", "flowlens", ID, json!({"value": 0})),
            v(&[
                "kanban",
                "--board",
                "flowlens",
                "edit",
                ID,
                "--priority",
                "0"
            ])
        );
        assert_eq!(
            args("priority", "flowlens", ID, json!({"value": -1})),
            v(&[
                "kanban",
                "--board",
                "flowlens",
                "edit",
                ID,
                "--priority",
                "-1"
            ])
        );
        // 纯整数字符串也接受（前端输入框可能给字符串）
        assert_eq!(
            args("priority", "flowlens", ID, json!({"value": " 3 "})),
            v(&[
                "kanban",
                "--board",
                "flowlens",
                "edit",
                ID,
                "--priority",
                "3"
            ])
        );
        // 缺 value / 非整数 / 小数 / 越界
        assert!(build_args("priority", "flowlens", ID, &json!({})).is_err());
        assert!(build_args("priority", "flowlens", ID, &json!({"value": "高"})).is_err());
        assert!(build_args("priority", "flowlens", ID, &json!({"value": 1.5})).is_err());
        assert!(build_args("priority", "flowlens", ID, &json!({"value": 2.0})).is_err());
        assert!(build_args("priority", "flowlens", ID, &json!({"value": true})).is_err());
        assert!(build_args(
            "priority",
            "flowlens",
            ID,
            &json!({"value": PRIORITY_MAX + 1})
        )
        .is_err());
        assert!(build_args(
            "priority",
            "flowlens",
            ID,
            &json!({"value": PRIORITY_MIN - 1})
        )
        .is_err());
    }

    #[test]
    fn archive_args() {
        assert_eq!(
            args("archive", "flowlens", ID, json!({})),
            v(&["kanban", "--board", "flowlens", "archive", ID])
        );
        // 即使 payload 里塞了 rm 之类的字段也不会生效（只发 archive <id>）
        assert_eq!(
            args(
                "archive",
                "flowlens",
                ID,
                json!({"rm": [ID], "force": true})
            ),
            v(&["kanban", "--board", "flowlens", "archive", ID])
        );
    }

    #[test]
    fn complete_request_changes_comment_args() {
        // 通过（验收）：complete <id> [--result R] [--summary S]，永不带 --force
        assert_eq!(
            args(
                "complete",
                "flowlens",
                ID,
                json!({"result": " 已验收 ", "summary": "测试全绿", "force": true})
            ),
            v(&[
                "kanban",
                "--board",
                "flowlens",
                "complete",
                ID,
                "--result",
                "已验收",
                "--summary",
                "测试全绿"
            ])
        );
        assert_eq!(
            args("complete", "flowlens", ID, json!({})),
            v(&["kanban", "--board", "flowlens", "complete", ID])
        );
        // 打回：必须给原因
        assert_eq!(
            args(
                "request_changes",
                "flowlens",
                ID,
                json!({"reason": " 缺回归 "})
            ),
            v(&[
                "kanban",
                "--board",
                "flowlens",
                "reopen-review",
                ID,
                "--reason",
                "缺回归"
            ])
        );
        let e = build_args("request_changes", "flowlens", ID, &json!({})).unwrap_err();
        assert!(e.contains("打回原因"), "{e}");
        let e =
            build_args("request_changes", "flowlens", ID, &json!({"reason": "-x"})).unwrap_err();
        assert!(e.contains("不能以 - 开头"), "{e}");
        // 评论：必须给内容
        assert_eq!(
            args("comment", "flowlens", ID, json!({"text": "看过了，没问题"})),
            v(&[
                "kanban",
                "--board",
                "flowlens",
                "comment",
                ID,
                "看过了，没问题"
            ])
        );
        assert!(build_args("comment", "flowlens", ID, &json!({"text": "  "})).is_err());
    }

    #[test]
    fn unknown_action_and_bad_inputs() {
        // 未知 action / 空 action
        let e = build_args("reclaim", "flowlens", ID, &json!({})).unwrap_err();
        assert!(e.contains("未知的操作：reclaim"), "{e}");
        assert!(e.contains("unblock"), "{e}");
        assert!(build_args("", "flowlens", ID, &json!({})).is_err());
        assert!(build_args("   ", "flowlens", ID, &json!({})).is_err());
        // 非法 board
        assert!(build_args("archive", "", ID, &json!({})).is_err());
        assert!(build_args("archive", "dev;rm", ID, &json!({})).is_err());
        assert!(build_args("archive", "看板 1", ID, &json!({})).is_err());
        assert!(build_args("archive", "dev_1-x", ID, &json!({})).is_ok());
        // 非法 task_id
        assert!(build_args("archive", "flowlens", "t_123", &json!({})).is_err());
        assert!(build_args("archive", "flowlens", "x_128d59c6", &json!({})).is_err());
        assert!(build_args("archive", "flowlens", "t_128d59c6 --rm", &json!({})).is_err());
        assert!(build_args("archive", "flowlens", "", &json!({})).is_err());
    }

    #[test]
    fn args_are_plain_argv_never_shell() {
        // 带引号 / $(...) / 分号的原因都只占一个 argv，不会被 shell 解释
        let evil = "原因 \"带引号\" $(rm -rf /) ; echo hi";
        let a = args("unblock", "flowlens", ID, json!({"reason": evil}));
        assert_eq!(a.last().unwrap(), evil);
        assert_eq!(a.len(), 7);
        let b = args(
            "block",
            "flowlens",
            ID,
            json!({"reason": evil, "kind": "needs_input"}),
        );
        assert_eq!(b.last().unwrap(), evil);
        // kanban --board flowlens block <id> --kind needs_input <reason>
        assert_eq!(b.len(), 8);
    }

    /// 真机联调（默认忽略，手动跑）：把 `build_args` 拼出来的 argv 原样喂给真实 `hermes`，
    /// 只挑一个不存在的任务号 `t_00000000`，保证不改真实看板；断言 CLI 认得这些参数
    /// （报的是「找不到任务」而不是 argparse 的 `unrecognized arguments`）。
    /// 跑法：`cargo test --lib -- --ignored live_cli_accepts_generated_args`
    #[test]
    #[ignore = "需要本机装 hermes；只打不存在的任务号，不改看板"]
    fn live_cli_accepts_generated_args() {
        let id = "t_00000000";
        let cases: Vec<(&str, serde_json::Value)> = vec![
            ("unblock", json!({"reason": "人工确认已处理"})),
            (
                "block",
                json!({"reason": "等老大确认口径", "kind": "needs_input"}),
            ),
            ("block", json!({"reason": "缺依赖", "kind": "dependency"})),
            ("promote", json!({"reason": "重试一次"})),
            (
                "reassign",
                json!({"to": "backend-developer", "reclaim": true, "reason": "换人接手"}),
            ),
            ("reassign", json!({"to": "none"})),
            (
                "set_model",
                json!({"model": "deepseek-flash", "provider": "deepseek"}),
            ),
            ("set_model", json!({"model": "none"})),
            ("priority", json!({"value": 2})),
            ("archive", json!({})),
            (
                "complete",
                json!({"result": "已验收", "summary": "测试全绿"}),
            ),
            ("request_changes", json!({"reason": "缺回归"})),
            ("comment", json!({"text": "看过了"})),
        ];
        let bin = hermes_bin();
        for (action, payload) in cases {
            let a = build_args(action, "flowlens", id, &payload).unwrap();
            let out = Command::new(&bin)
                .args(&a)
                .output()
                .expect("应能启动本机 hermes");
            let stderr = String::from_utf8_lossy(&out.stderr);
            let stdout = String::from_utf8_lossy(&out.stdout);
            assert!(
                !out.status.success(),
                "{action} 打不存在的任务应该失败，实际 stdout={stdout}"
            );
            for bad in ["unrecognized arguments", "error: argument", "usage:"] {
                assert!(
                    !stderr.contains(bad),
                    "{action} 的参数没被 CLI 认出来：argv={a:?} stderr={stderr}"
                );
            }
            let known = ["no such task", "unknown task", "cannot", "not found"];
            assert!(
                known.iter().any(|k| stderr.contains(k)),
                "{action} 应该走到「找不到任务」：argv={a:?} stderr={stderr}"
            );
        }
    }

    #[test]
    fn stdout_summary_and_fail_message_truncation() {
        assert_eq!(
            stdout_summary("  Unblocked t_128d59c6: 已处理\n"),
            "Unblocked t_128d59c6: 已处理"
        );
        assert_eq!(stdout_summary("\n\n"), "操作已完成（Hermes 无输出）");
        let long = stdout_summary(&"甲".repeat(OUT_MAX + 50));
        assert_eq!(long.chars().count(), OUT_MAX);
        assert!(long.ends_with('…'));

        // 优先 stderr
        let e = fail_message("unblock", "kanban: unknown task t_1\n", "stdout 忽略");
        assert_eq!(e, "Hermes 执行失败（unblock）：kanban: unknown task t_1");
        // stderr 空则退回 stdout
        let e = fail_message("archive", "  ", "cannot archive t_1");
        assert_eq!(e, "Hermes 执行失败（archive）：cannot archive t_1");
        // 两边都空给兜底文案
        let e = fail_message("promote", "", "");
        assert!(e.contains("（Hermes 没有输出错误信息）"), "{e}");
        // 整条失败文案不超过 500 字（含前缀）
        let e = fail_message("block", &"错".repeat(2000), "");
        assert_eq!(e.chars().count(), ERR_MAX);
        assert!(e.starts_with("Hermes 执行失败（block）：错"));
        assert!(e.ends_with('…'));
    }
}
