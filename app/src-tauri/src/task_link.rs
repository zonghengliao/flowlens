//! 父子依赖写入（画布拖拽连线 / 删边）—— 经本机 Hermes 官方 kanban CLI（仅本机模式）。
//!
//! 参数对照（`hermes kanban link --help` / `unlink --help`，Hermes v1.0.7 实测）：
//!
//! ```text
//! hermes kanban --board <看板> link   <parent_id> <child_id>   → stdout: Linked <p> -> <c>
//! hermes kanban --board <看板> unlink <parent_id> <child_id>   → stdout: Unlinked <p> -> <c>
//! ```
//!
//! 几个已经实测确认的点：
//! - `--board` 是 `kanban` 的全局参数，**必须放在子命令之前**；放到 `link` 后面 argparse
//!   会直接 rc2 报 `unrecognized arguments`。
//! - `link` / `unlink` 子命令本身没有额外选项，两个任务号都是位置参数。
//! - `link` 成功后如果子任务原本是 `ready` 而父任务尚未结束，子任务会被退回 `todo`，
//!   CLI 在第二行打印 `Note: <child> was ready and is now todo — …`；这里会把这句
//!   翻成中文提示追加到成功文案里，免得用户以为「刚连上状态就变了」。
//!
//! CLI 侧的校验（实测 + 读 `kanban_db.link_tasks`），本模块会在起子进程前先挡自环 / 编号格式，
//! 其余失败把 CLI 原文翻成中文（并保留原文在括号里便于排查）：
//! - 自环：`kanban: a task cannot depend on itself`
//! - 任务不存在：`kanban: unknown task(s): t_a, t_b`
//! - 子任务正在执行：`cannot link P -> C: child is already running`
//! - 成环：`linking P -> C would create a cycle`
//! - 解除不存在的边：`No such link: P -> C`
//!
//! 参数以 argv 数组传给子进程、绝不经过 shell；30 秒超时。成功返回中文提示（前端可直接 toast），
//! 失败返回 ≤500 字的中文错误。
//!
//! 子进程环境原样继承（与 `task_action` 一致，这里不擅自去掉 Hermes 的围栏变量）。
//! 注意：如果 FlowLens 是从一个「worker 壳」里起的（环境里带着 `HERMES_DELEGATED_CHILD_CONTEXT`、
//! `HERMES_KANBAN_TASK`、`HERMES_KANBAN_DB`），Hermes CLI 会按 worker 身份拒绝改动
//! （`worker is scoped to task …`），错误会原样透给前端。正常从桌面 / 普通终端启动 App 不会带这些变量。

use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use crate::task_action::{fail_message, truncate_chars, valid_task_id, ERR_MAX};
use crate::task_create::{hermes_bin, prepare_cli_env, valid_board};

const RUN_TIMEOUT: Duration = Duration::from_secs(30);

/// 子命令名（也用于超时 / 失败文案里的动作标签）。
fn verb(remove: bool) -> &'static str {
    if remove {
        "unlink"
    } else {
        "link"
    }
}

/// 校验并拼出 `hermes kanban --board <看板> link|unlink <parent> <child>` 的完整参数
/// （不含可执行文件本身）。
///
/// - `remove = false` → `link`（把 parent 设为 child 的父任务，parent 未完成时 child 不能跑）
/// - `remove = true`  → `unlink`（解除这条父子依赖）
///
/// 校验：看板名合法、父子任务号都形如 `t_128d59c6`、且父子不是同一个任务。
pub fn link_args(
    board: &str,
    parent_id: &str,
    child_id: &str,
    remove: bool,
) -> Result<Vec<String>, String> {
    let board = board.trim();
    // 看板名除字符集外再挡一条：不能以 `-` 开头（否则会被 argparse 当成选项而不是值）
    if !valid_board(board) || board.starts_with('-') {
        return Err("看板名称不合法".to_string());
    }
    let parent = parent_id.trim();
    if !valid_task_id(parent) {
        return Err("父任务编号不合法（应形如 t_128d59c6）".to_string());
    }
    let child = child_id.trim();
    if !valid_task_id(child) {
        return Err("子任务编号不合法（应形如 t_128d59c6）".to_string());
    }
    if parent == child {
        return Err("不能把任务设为自己的父任务（请连到另一个任务）".to_string());
    }

    // `--board` 是全局参数，紧跟 kanban、放在子命令之前
    Ok(vec![
        "kanban".to_string(),
        "--board".to_string(),
        board.to_string(),
        verb(remove).to_string(),
        parent.to_string(),
        child.to_string(),
    ])
}

/// 成功文案（中文，直接给前端 toast）：`已建立依赖：t_a → t_b` / `已解除依赖：t_a → t_b`。
///
/// link 时若 CLI 的 stdout 带 `Note: … was ready and is now todo …`（子任务原本可执行，
/// 因父任务未完成被退回待办），追加一句中文说明。
pub fn success_message(parent_id: &str, child_id: &str, remove: bool, stdout: &str) -> String {
    if remove {
        return format!("已解除依赖：{parent_id} → {child_id}");
    }
    let mut msg = format!("已建立依赖：{parent_id} → {child_id}");
    // CLI 原句是 "Note: t_x was ready and is now todo — parent t_y is not done yet. …"
    if stdout.contains("is now todo") {
        msg.push_str("（子任务已由待执行退回待办：等父任务完成后再自动排队）");
    }
    msg
}

/// 把 CLI 输出压成单行，便于塞进括号里。
fn flatten(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// 失败文案：先认 CLI 的几种常见拒绝并翻成中文（括号里保留 CLI 原文方便排查），
/// 认不出来的沿用 `task_action::fail_message` 的「Hermes 执行失败（link）：<stderr 截断>」；
/// 整条 ≤500 字。
pub fn link_fail_message(remove: bool, stderr: &str, stdout: &str) -> String {
    let raw = if !stderr.trim().is_empty() {
        stderr.trim()
    } else {
        stdout.trim()
    };
    let flat = flatten(raw);
    let hint = if raw.is_empty() {
        None
    } else if flat.contains("cannot depend on itself") {
        Some("任务不能依赖自己")
    } else if flat.contains("would create a cycle") {
        Some("这条依赖会形成循环，已拒绝")
    } else if flat.contains("child is already running") {
        Some("子任务正在执行，不能事后追加父任务")
    } else if flat.contains("No such link") {
        Some("依赖不存在（可能已被解除）")
    } else if flat.contains("unknown task(s)") {
        Some("任务不存在（可能已被删除，或看板选错了）")
    } else if flat.contains("worker is scoped to task") {
        Some("Hermes 拒绝：当前是 worker 进程身份，不能改别的任务")
    } else {
        None
    };
    match hint {
        Some(h) => {
            // 原文截短一点，给中文提示留位置：总长仍受 ERR_MAX 约束
            let detail = truncate_chars(&flat, 200);
            truncate_chars(&format!("{h}（Hermes：{detail}）"), ERR_MAX)
        }
        None => fail_message(verb(remove), stderr, stdout),
    }
}

/// 真正执行一次 link / unlink：起 hermes 子进程，最多等 30 秒（与 task_create / task_action
/// 同一套写法）。成功返回中文提示，失败返回中文错误（≤500 字）。
fn run_inner(board: &str, parent_id: &str, child_id: &str, remove: bool) -> Result<String, String> {
    let args = link_args(board, parent_id, child_id, remove)?;
    let parent = parent_id.trim();
    let child = child_id.trim();
    let bin = hermes_bin();
    let mut cmd = Command::new(&bin);
    prepare_cli_env(&mut cmd);
    cmd.args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child_proc = cmd
        .spawn()
        .map_err(|e| format!("无法启动 Hermes（{}）：{e}", bin.display()))?;

    let start = Instant::now();
    loop {
        match child_proc.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {
                if start.elapsed() > RUN_TIMEOUT {
                    let _ = child_proc.kill();
                    let _ = child_proc.wait();
                    return Err(format!("Hermes 执行超时（30 秒）：{}", verb(remove)));
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(e) => return Err(format!("等待 Hermes 失败：{e}")),
        }
    }
    let out = child_proc
        .wait_with_output()
        .map_err(|e| format!("读取 Hermes 输出失败：{e}"))?;
    let stdout = String::from_utf8_lossy(&out.stdout);
    let stderr = String::from_utf8_lossy(&out.stderr);
    if out.status.success() {
        Ok(success_message(parent, child, remove, &stdout))
    } else {
        Err(link_fail_message(remove, &stderr, &stdout))
    }
}

/// 建链 / 删链（含操作审计留痕，FlowLens-50）。
pub fn run(board: &str, parent_id: &str, child_id: &str, remove: bool) -> Result<String, String> {
    let r = run_inner(board, parent_id, child_id, remove);
    let note = match &r {
        Ok(s) => s.clone(),
        Err(e) => e.clone(),
    };
    crate::audit::record(
        if remove { "task_unlink" } else { "task_link" },
        &format!("{} -> {}", parent_id.trim(), child_id.trim()),
        r.is_ok(),
        &format!("{board} · {note}"),
    );
    r
}

#[cfg(test)]
mod tests {
    use super::*;

    const A: &str = "t_128d59c6";
    const B: &str = "t_ca558022";

    fn v(parts: &[&str]) -> Vec<String> {
        parts.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn link_args_shapes() {
        // link：kanban --board <看板> link <parent> <child>
        assert_eq!(
            link_args("flowlens", A, B, false).unwrap(),
            v(&["kanban", "--board", "flowlens", "link", A, B])
        );
        // unlink：只换子命令
        assert_eq!(
            link_args("flowlens", A, B, true).unwrap(),
            v(&["kanban", "--board", "flowlens", "unlink", A, B])
        );
        // 方向不能反：parent 在前、child 在后
        assert_eq!(
            link_args("flowlens", B, A, false).unwrap(),
            v(&["kanban", "--board", "flowlens", "link", B, A])
        );
        // 两侧空白被 trim
        assert_eq!(
            link_args(" flowlens ", " t_128d59c6 ", " t_ca558022 ", false).unwrap(),
            v(&["kanban", "--board", "flowlens", "link", A, B])
        );
        // 16 位编号 + 带 -/_ 的看板名
        assert_eq!(
            link_args("dev_1-x", "t_abcd1234ef5678ab", "t_00000000", true).unwrap(),
            v(&[
                "kanban",
                "--board",
                "dev_1-x",
                "unlink",
                "t_abcd1234ef5678ab",
                "t_00000000"
            ])
        );
    }

    #[test]
    fn self_link_rejected() {
        // 自环：前后端都该挡；后端这里是第一道闸
        let e = link_args("flowlens", A, A, false).unwrap_err();
        assert!(e.contains("自己的父任务"), "{e}");
        // 解除自环同样拒绝（本来也不可能存在）
        let e = link_args("flowlens", A, A, true).unwrap_err();
        assert!(e.contains("自己的父任务"), "{e}");
        // trim 后相等也算自环
        let e = link_args("flowlens", A, " t_128d59c6 ", false).unwrap_err();
        assert!(e.contains("自己的父任务"), "{e}");
        // 看起来像但不是（差一位）→ 通过
        assert!(link_args("flowlens", A, "t_128d59c7", false).is_ok());
    }

    #[test]
    fn invalid_ids_rejected() {
        // 父 / 子编号都要合法；错误文案区分父 / 子
        let e = link_args("flowlens", "bad", B, false).unwrap_err();
        assert!(e.contains("父任务编号不合法"), "{e}");
        let e = link_args("flowlens", A, "bad", false).unwrap_err();
        assert!(e.contains("子任务编号不合法"), "{e}");
        for bad in [
            "",
            "   ",
            "t_123",
            "t_abcd1234ef5678abc",  // 17 位
            "x_128d59c6",           // 前缀不对
            "t_128d59c6 --rm",      // 想混进选项
            "t_128d59c6; rm -rf /", // 想注入 shell
            "t_128d 59c6",          // 带空格
            "t_任务编号1234",       // 非 ASCII
        ] {
            assert!(link_args("flowlens", bad, B, false).is_err(), "父={bad:?}");
            assert!(link_args("flowlens", A, bad, true).is_err(), "子={bad:?}");
        }
    }

    #[test]
    fn invalid_board_rejected() {
        for bad in ["", "   ", "dev;rm", "看板 1", "dev/1", "--board"] {
            assert!(
                link_args(bad, A, B, false).is_err(),
                "看板 {bad:?} 应被拒绝"
            );
        }
        assert!(link_args("flowlens", A, B, false).is_ok());
    }

    #[test]
    fn argv_is_plain_list_without_shell() {
        // 编号字符集很窄，拼出来的 argv 一定只有 6 项、且第 2-3 项固定是 --board
        let a = link_args("flowlens", A, B, false).unwrap();
        assert_eq!(a.len(), 6);
        assert_eq!(a[0], "kanban");
        assert_eq!(a[1], "--board");
        assert_eq!(a[3], "link");
        // --board 必须在子命令之前（放到 link 后面 argparse 会 rc2 报 unrecognized arguments）
        let li = a.iter().position(|x| x == "link").unwrap();
        let bi = a.iter().position(|x| x == "--board").unwrap();
        assert!(bi < li);
    }

    #[test]
    fn success_messages_are_chinese() {
        assert_eq!(
            success_message(A, B, false, "Linked t_128d59c6 -> t_ca558022\n"),
            "已建立依赖：t_128d59c6 → t_ca558022"
        );
        assert_eq!(
            success_message(A, B, true, "Unlinked t_128d59c6 -> t_ca558022\n"),
            "已解除依赖：t_128d59c6 → t_ca558022"
        );
        // 子任务被退回待办时（CLI 第二行 Note）追加说明
        let stdout = "Linked t_128d59c6 -> t_ca558022\n\
                      Note: t_ca558022 was ready and is now todo — parent t_128d59c6 is not done yet. \
                      The ready -> running claim re-checks parents, so the child only runs after \
                      the parent completes; use `hermes kanban unlink t_128d59c6 t_ca558022` to run it now.\n";
        let m = success_message(A, B, false, stdout);
        assert!(m.starts_with("已建立依赖：t_128d59c6 → t_ca558022"), "{m}");
        assert!(m.contains("退回待办"), "{m}");
        // unlink 不看 Note
        assert_eq!(
            success_message(A, B, true, stdout),
            "已解除依赖：t_128d59c6 → t_ca558022"
        );
    }

    #[test]
    fn fail_messages_map_cli_errors() {
        // 自环
        let m = link_fail_message(false, "kanban: a task cannot depend on itself\n", "");
        assert!(m.starts_with("任务不能依赖自己"), "{m}");
        assert!(m.contains("a task cannot depend on itself"), "{m}");
        // 成环
        let m = link_fail_message(
            false,
            "kanban: linking t_128d59c6 -> t_ca558022 would create a cycle\n",
            "",
        );
        assert!(m.starts_with("这条依赖会形成循环"), "{m}");
        // 子任务正在执行
        let m = link_fail_message(
            false,
            "kanban: cannot link t_128d59c6 -> t_ca558022: child is already running\n",
            "",
        );
        assert!(m.starts_with("子任务正在执行"), "{m}");
        // 解除不存在的边
        let m = link_fail_message(true, "No such link: t_128d59c6 -> t_ca558022\n", "");
        assert!(m.starts_with("依赖不存在"), "{m}");
        // 任务不存在
        let m = link_fail_message(
            false,
            "kanban: unknown task(s): t_00000000, t_11111111\n",
            "",
        );
        assert!(m.starts_with("任务不存在"), "{m}");
        // 认不出来的错误 → 沿用 task_action 风格（带动作标签）
        let m = link_fail_message(true, "boom: something odd\n", "");
        assert_eq!(m, "Hermes 执行失败（unlink）：boom: something odd");
        let m = link_fail_message(false, "", "");
        assert!(m.contains("（Hermes 没有输出错误信息）"), "{m}");
        // stderr 为空时看 stdout
        let m = link_fail_message(false, "  ", "kanban: unknown task(s): t_1\n");
        assert!(m.starts_with("任务不存在"), "{m}");
        // 整条 ≤500 字且中文在前（原文只占 200 字，长错误不会把文案撑爆）
        let m = link_fail_message(
            false,
            &format!("unknown task(s): {}", "t_1 ".repeat(500)),
            "",
        );
        assert!(m.chars().count() <= ERR_MAX, "长度 {}", m.chars().count());
        assert!(m.starts_with("任务不存在"), "{m}");
        assert!(m.contains('…'), "{m}");
        assert!(m.ends_with('）'), "{m}");
        // 认不出来的长错误同样受 ERR_MAX 约束
        let m = link_fail_message(false, &"错".repeat(2000), "");
        assert_eq!(m.chars().count(), ERR_MAX);
        assert!(m.ends_with('…'), "{m}");
    }

    /// 真机联调（默认忽略，手动跑）：把 `link_args` 拼出来的 argv 原样喂给真实 `hermes`，
    /// 只挑两个不存在的任务号 `t_00000000` / `t_11111111`，保证不改真实看板；断言 CLI 认得
    /// 这些参数（报的是「找不到任务」而不是 argparse 的 `unrecognized arguments`），
    /// 并且我们能把它的错误翻成中文。
    /// 跑法：`cargo test --lib -- --ignored live_cli_accepts_link_args`
    #[test]
    #[ignore = "需要本机装 hermes；只打不存在的任务号，不改看板"]
    fn live_cli_accepts_link_args() {
        let bin = hermes_bin();
        for remove in [false, true] {
            let a = link_args("flowlens", "t_00000000", "t_11111111", remove).unwrap();
            let out = Command::new(&bin)
                .args(&a)
                .output()
                .expect("应能启动本机 hermes");
            let stderr = String::from_utf8_lossy(&out.stderr);
            let stdout = String::from_utf8_lossy(&out.stdout);
            assert!(
                !out.status.success(),
                "{} 打不存在的任务应该失败，实际 stdout={stdout}",
                verb(remove)
            );
            for bad in ["unrecognized arguments", "error: argument", "usage:"] {
                assert!(
                    !stderr.contains(bad),
                    "{} 的参数没被 CLI 认出来：argv={a:?} stderr={stderr}",
                    verb(remove)
                );
            }
            let msg = link_fail_message(remove, &stderr, &stdout);
            // link 先校验任务是否存在（unknown task(s)），unlink 直接查这条边在不在（No such link）
            let want = if remove {
                "依赖不存在"
            } else {
                "任务不存在"
            };
            assert!(msg.starts_with(want), "argv={a:?} msg={msg}");
        }
    }
}
