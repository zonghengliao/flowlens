#![allow(
    clippy::doc_lazy_continuation,
    clippy::type_complexity,
    clippy::nonminimal_bool,
    clippy::ptr_arg,
    clippy::too_many_arguments
)]
pub mod activity;
pub mod agent_create;
pub mod agents;
pub mod ai_brief;
pub mod audit;
pub mod autostart;
pub mod board_add;
pub mod cli;
pub mod codex;
pub mod cost;
pub mod diagnose;
pub mod doctor;
pub mod failsig;
pub mod gitinfo;
pub mod harness;
pub mod harness_status;
pub mod hermes;
pub mod inbox;
pub mod live;
pub mod macnotify;
pub mod model;
pub mod models;
pub mod notify;
pub mod project_add;
pub mod query;
pub mod remote;
pub mod search;
pub mod settings;
pub mod stall;
pub mod task_action;
pub mod task_create;
pub mod task_link;
pub mod tasklog;
pub mod templates;
pub mod text;
pub mod usage;
pub mod web_probe;
pub mod window_state;

use model::{BoardInfo, Flow, LiveData, ProjectInfo, TaskEventsPage};
use serde::Serialize;
use std::sync::{Mutex, OnceLock};
use std::time::Instant;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, State, WebviewWindow};

/// 当前生效的连接：本地直连只读 SQLite，或远程走 Hermes HTTP API。
fn remote_or_none() -> Result<Option<remote::Remote>, String> {
    let s = settings::load();
    if s.mode == "remote" {
        if s.remote.url.trim().is_empty() {
            return Err("远程模式未配置地址，请打开「设置」填写".to_string());
        }
        Ok(Some(remote::Remote::new(
            &s.remote.url,
            &s.remote.token,
            s.remote.allow_insecure,
        )?))
    } else {
        Ok(None)
    }
}

/// 仅本机模式可用的写操作 / 外发操作（纯判断，便于单测）：远程模式直接拒绝。
/// `what` 是中文动作名，拼进错误提示：`远程模式下不支持{what}（仅本机模式可用）`。
fn require_local_settings(s: &settings::Settings, what: &str) -> Result<(), String> {
    if s.mode == "remote" {
        return Err(format!("远程模式下不支持{what}（仅本机模式可用）"));
    }
    Ok(())
}

/// 读本机设置并判断当前是否本机模式：
/// 远程模式（含远程地址没配全）一律拒绝，错误由 [`remote_or_none`] 一并兜住。
fn require_local_mode(what: &str) -> Result<(), String> {
    let s = settings::load();
    require_local_settings(&s, what)?;
    remote_or_none()?;
    Ok(())
}

#[tauri::command]
fn list_boards() -> Result<Vec<BoardInfo>, String> {
    match remote_or_none()? {
        Some(r) => remote::list_boards(&r),
        None => hermes::list_boards(),
    }
}

#[tauri::command]
fn list_projects(board: String) -> Result<Vec<ProjectInfo>, String> {
    match remote_or_none()? {
        Some(r) => remote::list_projects(&r, &board),
        None => hermes::list_projects(&board),
    }
}

#[tauri::command]
fn get_flow(board: String, project: String) -> Result<Flow, String> {
    match remote_or_none()? {
        Some(r) => remote::get_flow(&r, &board, &project),
        None => hermes::get_flow(&board, &project),
    }
}

/// 抽屉事件分页（只读）：本机只取任务事件表一页；远程按 `/tasks/{id}` 全量事件按 id 向前切片
/// （远程接口没有分页参数，切片口径与本机一致：去 heartbeat、id 降序、带总数与 has_more）。
#[tauri::command]
fn task_events(
    board: String,
    task_id: String,
    before_id: Option<i64>,
    limit: Option<u32>,
) -> Result<TaskEventsPage, String> {
    match remote_or_none()? {
        Some(r) => remote::task_events(&r, &board, &task_id, before_id, limit),
        None => hermes::task_events(&board, &task_id, before_id, limit),
    }
}

/// 单任务完整正文（复制为新任务用，避免 flow 里 1500 字截断；仅本机只读）。
#[tauri::command]
fn task_body(board: String, task_id: String) -> Result<String, String> {
    if remote_or_none()?.is_some() {
        return Err("远程模式下不支持读取完整正文（仅本机模式可用）".to_string());
    }
    hermes::task_body(&board, &task_id)
}

#[tauri::command]
fn locate_task(task_id: String) -> Result<model::TaskLocation, String> {
    if remote_or_none()?.is_some() {
        return Err("远程模式下不支持跨看板定位（仅本机模式可用）".to_string());
    }
    hermes::locate_task(&task_id)
}

/// 全局检索（只读，本机）：遍历全部看板，含归档任务，匹配任务字段 / 评论 / 事件 / 运行记录。
#[tauri::command]
fn global_search(q: String, limit: Option<u32>) -> Result<Vec<search::GlobalHit>, String> {
    require_local_mode("全局检索（跨看板含归档）")?;
    search::global_search(&q, limit.unwrap_or(80))
}

#[tauri::command]
fn flow_rev(board: String, project: String) -> Result<String, String> {
    match remote_or_none()? {
        Some(r) => remote::flow_rev(&r, &board, &project),
        None => hermes::flow_rev(&board, &project),
    }
}

/// 新建 kanban 任务：唯一写入路径，仅本地模式；走本机 Hermes 官方 kanban CLI。
#[tauri::command]
fn create_task(
    window: tauri::WebviewWindow,
    board: String,
    title: String,
    body: Option<String>,
    assignee: Option<String>,
    project: Option<String>,
    model: Option<String>,
    provider: Option<String>,
) -> Result<task_create::CreatedTask, String> {
    require_main_window(&window, "新建任务")?;
    if remote_or_none()?.is_some() {
        return Err("远程模式下不支持新建任务（仅本地模式通过本机 Hermes 创建）".to_string());
    }
    task_create::create(
        &board,
        &title,
        body.as_deref(),
        assignee.as_deref(),
        project.as_deref(),
        model.as_deref(),
        provider.as_deref(),
    )
}

/// 新建看板（仅在「看板下拉菜单 → 新建看板」对话框里显式提交时调用，仅本地模式）。
#[tauri::command]
fn create_board(
    window: tauri::WebviewWindow,
    slug: String,
    name: Option<String>,
) -> Result<board_add::CreatedBoard, String> {
    require_main_window(&window, "新建看板")?;
    if remote_or_none()?.is_some() {
        return Err("远程模式下不支持新建看板（仅本地模式可用）".to_string());
    }
    board_add::create(&slug, &name.unwrap_or_default())
}

/// 本机模式写入守卫（抽屉轻操作 task_action 与画布连线 task_link / task_unlink 共用；
/// 纯判断，便于单测）：远程模式一律拒绝，统一文案「仅本机模式支持写入」。
fn local_write_guard(s: &settings::Settings) -> Result<(), String> {
    if s.mode == "remote" {
        return Err("仅本机模式支持写入".to_string());
    }
    Ok(())
}

/// 窗口标签守卫（纯函数，便于单测）：只有主窗口（tauri.conf.json 里 label = "main"）允许写。
/// 独立窗口 label 形如 `win-<看板>-<项目>-<时间戳>`，灵动岛为 `island`，一律只读。
fn main_window_allowed(label: &str) -> bool {
    label == "main"
}

/// `require_main_window` 的纯逻辑部分：按窗口标签判定并给统一中文错误。
fn require_main_label(label: &str, what: &str) -> Result<(), String> {
    if main_window_allowed(label) {
        Ok(())
    } else {
        Err(format!("独立窗口只读：不支持{what}（请回主窗口操作）"))
    }
}

/// 独立窗口只读：Hermes 写命令只允许从主窗口（label = "main"）发起。
/// Tauri 的 WebviewWindow 参数由框架注入，前端不需要也不能伪造窗口标签。
fn require_main_window(window: &tauri::WebviewWindow, what: &str) -> Result<(), String> {
    require_main_label(window.label(), what)
}

/// 抽屉任务轻操作：只通过本机 Hermes 官方 kanban CLI 写入（不直接碰 SQLite），仅本机模式。
/// `action` 取值与 `payload` 字段见 [`task_action::build_args`] 的对照表；
/// 成功返回 CLI 的 stdout 摘要，失败返回 stderr 截断（≤500 字）。
#[tauri::command]
fn task_action(
    window: tauri::WebviewWindow,
    board: String,
    task_id: String,
    action: String,
    payload: serde_json::Value,
) -> Result<String, String> {
    require_main_window(&window, "任务操作")?;
    local_write_guard(&settings::load())?;
    remote_or_none()?;
    task_action::run(&board, &task_id, &action, &payload)
}

/// 画布连线建依赖：把 `parent` 设为 `child` 的父任务（parent 没完成时 child 不进执行），
/// 只走本机 Hermes 官方 kanban CLI（`kanban --board <看板> link <parent> <child>`），仅本机模式。
/// 前端契约：`invoke('task_link', { board, parent, child })`。
/// 成功返回中文提示（可直接 toast），失败返回中文错误（≤500 字）。
#[tauri::command]
fn task_link(
    window: tauri::WebviewWindow,
    board: String,
    parent: String,
    child: String,
) -> Result<String, String> {
    require_main_window(&window, "建立依赖")?;
    local_write_guard(&settings::load())?;
    remote_or_none()?;
    task_link::run(&board, &parent, &child, false)
}

/// 画布连线删依赖：解除 `parent → child` 这条父子依赖（`kanban --board <看板> unlink …`），
/// 仅本机模式。前端契约：`invoke('task_unlink', { board, parent, child })`。
#[tauri::command]
fn task_unlink(
    window: tauri::WebviewWindow,
    board: String,
    parent: String,
    child: String,
) -> Result<String, String> {
    require_main_window(&window, "删除依赖")?;
    local_write_guard(&settings::load())?;
    remote_or_none()?;
    task_link::run(&board, &parent, &child, true)
}

/// AI 周报摘要（FlowLens-25）：把前端用看板数据拼好的 prompt 交给本机 Hermes 做**一次**问答
/// （`hermes -z <prompt>`），返回 trim 后的中文 Markdown 周报文本（只给前端展示，不落盘不写日志）。
///
/// 仅本机模式：先过 [`require_local_mode`]（远程模式一律中文 Err，含远程地址没配全的情况）。
/// `model` / `provider` 可省略：都不传 = 用本机 Hermes 默认模型；provider 不能单独传
/// （配对规则见 [`ai_brief::build_args`]）。
/// 做 `async` + `spawn_blocking`（与 [`agent_create_task`] 同一套写法）：一次问答可能要等几秒
/// 到 240 秒，同步命令会占住主线程冻住窗口事件循环。
/// 前端契约：`invoke('ai_summary', { prompt, model, provider })`（后两个可省略 / 传 null）。
/// 注：`#[tauri::command]` 的 `pub` 命令在这个 crate 里会撞宏名（`__cmd__ai_summary` 重复定义），
/// 与既有命令一致用模块内可见的 `async fn`。
#[tauri::command]
async fn ai_summary(
    prompt: String,
    model: Option<String>,
    provider: Option<String>,
) -> Result<String, String> {
    require_local_mode("AI 周报摘要")?;
    tauri::async_runtime::spawn_blocking(move || {
        ai_brief::ask(&prompt, model.as_deref(), provider.as_deref())
    })
    .await
    .map_err(|e| format!("AI 周报摘要执行异常中止：{e}"))?
}

/// 可选模型清单（自然语言建卡的模型下拉框用）：读本机 Hermes 配置。
#[tauri::command]
fn list_models() -> Vec<models::ModelChoice> {
    models::list_models()
}

/// 任务抽屉 · 任务工作区 git 现场（只读）：分支、HEAD、最后一笔提交、未提交改动统计。
/// 只跑只读 git 查询，不写入任何东西。
#[tauri::command]
fn git_info(path: String) -> gitinfo::GitInfo {
    gitinfo::info(&path)
}

/// 任务运行日志尾部（只读）：抽屉「日志」页签用。远程模式返回 ok=false + 中文 err。
#[tauri::command]
fn task_log(
    board: String,
    task_id: String,
    max_bytes: Option<u32>,
    from_offset: Option<u64>,
) -> tasklog::TaskLog {
    if let Err(e) = require_local_mode("读取任务日志") {
        return tasklog::TaskLog {
            ok: false,
            err: e,
            ..Default::default()
        };
    }
    tasklog::task_log(&board, &task_id, max_bytes, from_offset)
}

/// 环境巡检（只读）：看板 DB / 僵尸 claim / 孤儿 run / 队列 / gateway / 磁盘。
#[tauri::command]
fn run_doctor(board: String) -> doctor::DoctorReport {
    // FlowLens-55：远程模式跑轻量体检（只用远程 API 可读项，其余标 na）；本机模式照旧全量。
    match remote_or_none() {
        Ok(Some(r)) => doctor::remote_report(&r, &board),
        Ok(None) => doctor::report(&board),
        Err(e) => doctor::DoctorReport {
            score: 0,
            at: doctor::now_sec(),
            lite: true,
            items: vec![doctor::item(
                "remote",
                "远程连接",
                "bad",
                &e,
                "在「连接设置」里补全远程地址与令牌",
            )],
        },
    }
}

/// 失败指纹聚类（只读）：失败 run 的 error 文本 / 日志尾部归一化成签名后聚合。
#[tauri::command]
fn failure_signatures(board: String) -> failsig::SigReport {
    if let Err(e) = require_local_mode("失败指纹") {
        return failsig::SigReport {
            at: failsig::now_sec(),
            err: e,
            ..Default::default()
        };
    }
    match failsig::scan(&board) {
        Ok(r) => r,
        Err(e) => failsig::SigReport {
            at: failsig::now_sec(),
            err: e,
            ..Default::default()
        },
    }
}

/// 待我处理（只读）：跨所有看板汇总 review / blocked / stalled / orphan 任务。
#[tauri::command]
fn inbox_scan(slow_secs: Option<i64>, stall_secs: Option<i64>) -> inbox::InboxReport {
    inbox::scan(
        slow_secs.unwrap_or(stall::SLOW_DEFAULT_SECS),
        stall_secs.unwrap_or(stall::STALL_DEFAULT_SECS),
    )
}

/// 卡死雷达（只读）：运行中任务的心跳 / 事件 / 日志 / worker 进程活跃度巡检。
#[tauri::command]
fn stall_scan(
    board: String,
    slow_secs: Option<i64>,
    stall_secs: Option<i64>,
) -> stall::StallReport {
    let fallback = |title: &str, reason: String| stall::StallReport {
        at: stall::now_sec(),
        slow_secs: slow_secs.unwrap_or(stall::SLOW_DEFAULT_SECS),
        stall_secs: stall_secs.unwrap_or(stall::STALL_DEFAULT_SECS),
        adaptive: false,
        stalled: 0,
        slow: 0,
        items: vec![stall::StallItem {
            task_id: String::new(),
            title: title.to_string(),
            assignee: String::new(),
            started_at: None,
            running_secs: 0,
            idle_secs: 0,
            log_idle_secs: None,
            worker_pid: None,
            pid_alive: None,
            orphan: false,
            base_p90_secs: None,
            base_n: 0,
            eff_slow_secs: slow_secs.unwrap_or(stall::SLOW_DEFAULT_SECS),
            eff_stall_secs: stall_secs.unwrap_or(stall::STALL_DEFAULT_SECS),
            last_kind: String::new(),
            level: "ok".to_string(),
            reason,
        }],
    };
    if let Err(e) = require_local_mode("卡死雷达") {
        return fallback("远程模式", e);
    }
    let slow = slow_secs.unwrap_or(stall::SLOW_DEFAULT_SECS).max(1);
    let stall = stall_secs.unwrap_or(stall::STALL_DEFAULT_SECS).max(1);
    // FlowLens-56：两个阈值都没传 → 自适应（按负责人历史 P90）；传了任一 → 按传值（兼容手调）
    let res = if slow_secs.is_none() && stall_secs.is_none() {
        stall::scan_adaptive(&board, slow, stall)
    } else {
        stall::scan(&board, slow, stall)
    };
    match res {
        Ok(r) => r,
        Err(e) => fallback("巡检", format!("扫描失败：{e}")),
    }
}

/// 单卡 AI 诊断（本机模式、手动触发）：只读采集任务现场后调本机 Hermes 做一次问答，不落盘。
#[tauri::command]
async fn diagnose_task(
    board: String,
    task_id: String,
    model: Option<String>,
    provider: Option<String>,
) -> Result<String, String> {
    require_local_mode("AI 诊断")?;
    tauri::async_runtime::spawn_blocking(move || {
        diagnose::diagnose(&board, &task_id, model.as_deref(), provider.as_deref())
    })
    .await
    .map_err(|e| format!("AI 诊断执行异常中止：{e}"))?
}

/// 近 N 天按天成本与 token 汇总（只读）：体检「成本趋势」用。
#[tauri::command]
fn usage_daily(board: String, days: u32) -> Result<Vec<usage::DayUsage>, String> {
    require_local_mode("读取成本趋势")?;
    usage::usage_daily(&board, days)
}

#[tauri::command]
fn usage_daily_project(
    board: String,
    project: String,
    days: u32,
) -> Result<Vec<usage::DayUsage>, String> {
    require_local_mode("读取项目每日用量")?;
    usage::usage_daily_project(&board, &project, days)
}

/// 本机全部 profile 会话用量（只读）：所有会话 + 已归属/未归属看板任务会话数。
#[tauri::command]
fn usage_machine(days: u32) -> Result<usage::MachineUsage, String> {
    require_local_mode("读取本机全部用量")?;
    usage::usage_machine(days)
}

/// 开机自启状态（macOS 登录项；不读其它登录项）。
#[tauri::command]
fn autostart_status() -> autostart::AutostartStatus {
    autostart::status()
}

/// 开关开机自启：只写/删本应用自己的 LaunchAgent plist。
#[tauri::command]
fn autostart_set(enabled: bool) -> Result<autostart::AutostartStatus, String> {
    autostart::set(enabled)
}

/// 费用归因（FlowLens-45，只读）：按负责人 / 模型 / 项目拆成本 + 无效开销 Top 10。
#[tauri::command]
fn cost_attr(board: String, days: u32) -> cost::CostReport {
    if let Err(e) = require_local_mode("读取费用归因") {
        return cost::empty(days, failsig::now_sec(), &e);
    }
    cost::scan(&board, days)
}

/// 只读查询台（FlowLens-48）：单条 SELECT，强制 200 行上限 + 2 秒超时，只开放看板库与项目库。
#[tauri::command]
fn run_query(target: String, board: Option<String>, sql: String) -> query::QueryResult {
    if let Err(e) = require_local_mode("只读查询台") {
        return query::failed(&target, &sql, &e);
    }
    query::run_query(&target, board.as_deref().unwrap_or(""), &sql)
}

/// 操作审计（FlowLens-50）：读最近 N 条（最新在前，上限 200）。只读本机 JSONL，不涉及写入。
#[tauri::command]
fn audit_list(limit: Option<u32>) -> Vec<audit::Entry> {
    audit::list(limit.unwrap_or(audit::MAX_ENTRIES as u32) as usize)
}

/// 操作审计（FlowLens-50）：清空本机 audit.jsonl（仅本机模式）。
#[tauri::command]
fn audit_clear() -> Result<(), String> {
    require_local_mode("操作审计")?;
    audit::clear()
}

/// 按任务 ID 查工作区提交列表（只读）：抽屉「工作区」用。
#[tauri::command]
fn git_commits(path: String, task_id: String) -> Vec<gitinfo::GitCommit> {
    if require_local_mode("查询提交列表").is_err() {
        return Vec::new();
    }
    gitinfo::commits(&path, &task_id, 20)
}

/* ---------- 多窗口：把某个看板 / 项目弹成独立窗口（只读展示，不写 Hermes） ---------- */

/// 独立窗口 label 只保留 Tauri 允许的字符（字母数字 + `-` / `_`），过长截断，避免非法 label。
fn window_label_part(s: &str) -> String {
    let cleaned: String = s
        .trim()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '-' | '_') {
                c
            } else {
                '-'
            }
        })
        .collect();
    let t = cleaned.trim_matches('-').to_string();
    if t.is_empty() {
        "x".to_string()
    } else {
        t.chars().take(40).collect()
    }
}

/// 独立窗口唯一 label：`win-{board}-{project-or-all}-{毫秒时间戳}`。
fn board_window_label(board: &str, project: Option<&str>, now_ms: u128) -> String {
    let b = window_label_part(board);
    let p = project
        .map(str::trim)
        .filter(|x| !x.is_empty())
        .map(window_label_part)
        .unwrap_or_else(|| "all".to_string());
    format!("win-{b}-{p}-{now_ms}")
}

/// 查询串百分号编码：只保留 RFC 3986 unreserved 字符（board/project 本身都是安全字符，
/// 这里仍然编码，防止看板名里带中文/空格时 URL 拼坏）。
fn encode_query(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.as_bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*b as char)
            }
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

/// 独立窗口的初始页面地址（相对 app 根）：`index.html?board=<看板>&project=<项目id或空>&detached=1`。
fn board_window_path(board: &str, project: Option<&str>) -> String {
    let p = project.map(str::trim).unwrap_or("");
    format!(
        "index.html?board={}&project={}&detached=1",
        encode_query(board.trim()),
        encode_query(p)
    )
}

/// 独立窗口标题：`FlowLens · {看板}`。
fn board_window_title(board: &str) -> String {
    format!("FlowLens · {}", board.trim())
}

/// 把某个看板（project 为空 = 整个看板的第一个项目）弹成独立窗口：
/// 新窗口同源加载主页面，靠 URL 查询串定位看板/项目；只读，不写 fl.v1、不写 Hermes。
///
/// 放在独立模块里是为了能写成 `pub fn`：tauri 命令宏给 pub 命令生成 `#[macro_export]`
/// 的宏，再在所在模块 `pub use` 回来，写在 crate 根会自己和自己重名。
pub mod board_window {
    #[tauri::command]
    pub fn open_board_window(
        app: tauri::AppHandle,
        board: String,
        project: Option<String>,
    ) -> Result<(), String> {
        let b = board.trim().to_string();
        if b.is_empty() {
            return Err("看板名为空，无法打开独立窗口".to_string());
        }
        let proj = project
            .map(|x| x.trim().to_string())
            .filter(|x| !x.is_empty());
        let now_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let label = super::board_window_label(&b, proj.as_deref(), now_ms);
        let path = super::board_window_path(&b, proj.as_deref());
        let builder =
            tauri::WebviewWindowBuilder::new(&app, label, tauri::WebviewUrl::App(path.into()))
                .title(super::board_window_title(&b))
                .inner_size(1400.0, 900.0)
                .min_inner_size(1200.0, 720.0);
        // 与主窗口一致的 macOS 外观（红绿灯叠在顶栏左侧，顶栏自带左侧留白）
        #[cfg(target_os = "macos")]
        let builder = builder
            .title_bar_style(tauri::TitleBarStyle::Overlay)
            .hidden_title(true);
        let win = builder
            .build()
            .map_err(|e| format!("创建独立窗口失败：{e}"))?;
        let _ = win.show();
        let _ = win.set_focus();
        Ok(())
    }
}

/// 前端传的项目引用（只取需要的三个字段）。
#[derive(serde::Deserialize)]
struct ProjRef {
    id: String,
    #[serde(default)]
    slug: String,
    #[serde(default)]
    name: String,
}

/// 解析 / 新增项目：输入命中已有项目（id / slug / 名称）就直接返回；
/// 否则用官方 `hermes project create <名字> --board <看板>` 新建并绑定看板。仅本地模式。
#[tauri::command]
fn ensure_project(
    window: tauri::WebviewWindow,
    board: String,
    name: String,
) -> Result<project_add::EnsuredProject, String> {
    require_main_window(&window, "新建项目")?;
    if remote_or_none()?.is_some() {
        return Err("远程模式下不支持新建项目（仅本地模式可用）".to_string());
    }
    project_add::ensure(&board, &name)
}

/// 项目菜单「新建项目」：名字必填，标识 / 工作目录可选；仅本地模式。
#[tauri::command]
fn create_project(
    window: tauri::WebviewWindow,
    board: String,
    name: String,
    slug: Option<String>,
    path: Option<String>,
) -> Result<project_add::EnsuredProject, String> {
    require_main_window(&window, "新建项目")?;
    if remote_or_none()?.is_some() {
        return Err("远程模式下不支持新建项目（仅本地模式可用）".to_string());
    }
    project_add::create(&board, &name, slug.as_deref(), path.as_deref())
}

/// 自然语言建卡：把指令交给本机 Hermes Agent（hermes -z -t kanban -m <模型>），
/// Agent 理解后用 kanban 工具建卡；返回前用 show --json 核实。仅本地模式可用。
#[tauri::command]
async fn agent_create_task(
    window: tauri::WebviewWindow,
    board: String,
    instruction: String,
    model: String,
    provider: String,
    assignees: Vec<String>,
    projects: Vec<ProjRef>,
    default_assignee: Option<String>,
    default_project: Option<String>,
) -> Result<agent_create::AgentCreated, String> {
    require_main_window(&window, "自然语言建卡")?;
    if remote_or_none()?.is_some() {
        return Err("远程模式下不支持新建任务（仅本地模式通过本机 Hermes 创建）".to_string());
    }
    let ps: Vec<(String, String, String)> = projects
        .into_iter()
        .map(|p| (p.id, p.slug, p.name))
        .collect();
    tauri::async_runtime::spawn_blocking(move || {
        agent_create::run(
            &board,
            &instruction,
            &model,
            &provider,
            &assignees,
            &ps,
            default_assignee.as_deref(),
            default_project.as_deref(),
        )
    })
    .await
    .map_err(|e| format!("Hermes Agent 执行异常中止：{e}"))?
}

#[tauri::command]
fn list_live() -> Result<LiveData, String> {
    match remote_or_none()? {
        Some(r) => {
            let boards: Vec<String> = match remote::list_boards(&r) {
                Ok(b) => b.into_iter().map(|x| x.slug).collect(),
                Err(_) => Vec::new(),
            };
            remote::list_live(&r, &boards)
        }
        None => live::list_live(),
    }
}

/// Agent 架构视图：本机所有 Agent 的团队归属 / 在工作状态 / 当前任务 / 滚动命令流。
/// 仅本机模式可用（远程 API 没有 profile 与命令级实时数据，不编造）。
#[tauri::command]
fn agents_overview() -> Result<agents::AgentsData, String> {
    match remote_or_none()? {
        Some(_) => Err("远程模式下不支持 Agent 架构视图（仅本机模式可用）".to_string()),
        None => agents::overview(),
    }
}

#[tauri::command]
fn get_settings() -> settings::SettingsView {
    settings::load().view()
}

/// 本机任务模板：读 / 写 templates.json（本机配置文件，不碰看板库）。
#[tauri::command]
fn load_templates() -> Vec<templates::TaskTemplate> {
    templates::load()
}

#[tauri::command]
fn save_templates(
    list: Vec<templates::TaskTemplate>,
) -> Result<Vec<templates::TaskTemplate>, String> {
    templates::save(list)
}

/// 设置页 · Harness 接入：当前保存的配置 + 各适配器探测状态。
#[tauri::command]
fn get_harness_settings() -> harness_status::HarnessView {
    let cfg = settings::load().harness;
    harness_status::view(&cfg)
}

/// 设置页 · 按草稿配置重新检测（不落盘，方便「先测后存」）。
#[tauri::command]
fn probe_harness(cfg: Option<settings::HarnessCfg>) -> harness_status::HarnessStatus {
    let c = cfg.unwrap_or_else(|| settings::load().harness);
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    harness_status::status(&c, now)
}

/// 设置页 · 保存 Harness 配置（不影响连接设置；不写任何凭据）。
#[tauri::command]
fn save_harness_settings(cfg: settings::HarnessCfg) -> Result<harness_status::HarnessView, String> {
    let s = settings::save_harness(cfg)?;
    Ok(harness_status::view(&s.harness))
}

/// 保存连接设置；`token` 为空表示沿用已存令牌（只改地址/模式时不强制重填）。
#[tauri::command]
fn save_settings(
    mode: String,
    url: String,
    token: Option<String>,
    allow_insecure: Option<bool>,
) -> Result<settings::SettingsView, String> {
    let s = settings::save(
        &mode,
        &url,
        token.as_deref(),
        allow_insecure.unwrap_or(false),
    )?;
    Ok(s.view())
}

/* ---------- 告警外发 webhook（飞书 / 钉钉 / 通用 JSON） ---------- */

/// 读当前保存的通知配置（远程模式下也照读——设置界面在远程模式会隐藏该区块）。
#[tauri::command]
fn notify_get() -> settings::NotifyCfg {
    settings::load().notify
}

/// 保存通知配置：只动 settings.json 的 notify 字段，其余设置原样保留（写入后仍是 600 权限）。
/// 仅本机模式；远程模式拒绝。
#[tauri::command]
fn notify_set(cfg: settings::NotifyCfg) -> Result<(), String> {
    require_local_mode("保存通知配置")?;
    settings::save_notify(cfg).map(|_| ())
}

/// 测试通知的正文：留空时用默认文案（纯函数，便于单测）。
fn notify_test_text(text: &str) -> &str {
    let t = text.trim();
    if t.is_empty() {
        "这是一条 FlowLens 测试通知"
    } else {
        t
    }
}

/// notify_send 的纯逻辑：未启用直接拒绝；标题留空取默认，正文留空报错。
/// 返回规整后的 (标题, 正文)，再交给 [`notify::send`]。
fn notify_send_prepare(
    cfg: &settings::NotifyCfg,
    title: &str,
    text: &str,
) -> Result<(String, String), String> {
    if !cfg.enabled {
        return Err("未启用通知".to_string());
    }
    let title = title.trim();
    let title = if title.is_empty() {
        "FlowLens 告警"
    } else {
        title
    };
    let text = text.trim();
    if text.is_empty() {
        return Err("通知内容为空".to_string());
    }
    Ok((title.to_string(), text.to_string()))
}

/// 按传入配置发一条测试通知（不落盘、不要求 enabled=true，方便「先测后存」）。
/// 标题固定 "FlowLens"，`text` 为空时用默认文案；仅本机模式。
#[tauri::command]
fn notify_test(cfg: settings::NotifyCfg, text: String) -> Result<(), String> {
    require_local_mode("发送测试通知")?;
    let cfg = settings::normalize_notify(cfg)?;
    notify::send(&cfg, "FlowLens", notify_test_text(&text))
}

/// 用已保存的配置发一条通知（告警外发入口）：未启用时返回 `未启用通知`；仅本机模式。
#[tauri::command]
fn notify_send(title: String, text: String) -> Result<(), String> {
    require_local_mode("发送通知")?;
    let cfg = settings::load().notify;
    let (title, text) = notify_send_prepare(&cfg, &title, &text)?;
    notify::send(&cfg, &title, &text)
}

/// 测试连接：不落盘。令牌留空时仅当目标与已保存地址同 origin 才复用已保存令牌，
/// 否则要求用户显式输入（防止把旧服务器的 Bearer 发往新主机）。
#[tauri::command]
fn test_connection(
    url: String,
    token: Option<String>,
    allow_insecure: Option<bool>,
) -> Result<remote::TestReport, String> {
    let saved = settings::load().remote;
    let tok = remote::token_for_test(&url, token.as_deref(), &saved.url, &saved.token)?;
    remote::test(&url, &tok, allow_insecure.unwrap_or(false))
}

/* ---------- 窗口 / 灵动岛 ---------- */

/// 灵动岛窗口逻辑位置（CSS px，相对当前显示器左上角）。
#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
struct IslandRect {
    /// 相对当前显示器工作区左上角的逻辑像素（FlowLens-54：多显示器各记各的位置）
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    /// true = 贴在当前显示器工作区顶部居中（菜单栏/刘海下方）
    snap: bool,
    /// 当前所在显示器的记忆 key（显示器名；没名字退回几何）
    display: String,
}

/// 显示器记忆 key：优先用显示器名字（"Built-in Retina Display" 之类），
/// 没名字（虚拟屏 / 驱动不上报）退回几何 `WxH+X+Y`。空名字当没有。
fn display_key(name: Option<&str>, px: i32, py: i32, sw: u32, sh: u32) -> String {
    match name.map(str::trim) {
        Some(n) if !n.is_empty() => n.to_string(),
        _ => format!("{}x{}+{}+{}", sw, sh, px, py),
    }
}

/// 灵动岛是否吸附在顶部居中（Mutex<bool>）。
struct IslandState(Mutex<bool>);

/// 灵动岛与工作区顶边的间距（逻辑像素）——菜单栏（含刘海）之下留一点呼吸。
const ISLAND_GAP: f64 = 6.0;
/// 拖到顶部中心附近多少逻辑像素内 → 吸附居中
const SNAP_X: f64 = 96.0;
const SNAP_TOP: f64 = 96.0;

fn island_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    app.get_webview_window("island")
        .ok_or_else(|| "island 窗口不存在".to_string())
}

fn main_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    app.get_webview_window("main")
        .ok_or_else(|| "main 窗口不存在".to_string())
}

/// 启动时恢复上次关闭前的窗口位置 / 尺寸 / 最大化状态。
/// 位置必须仍落在某块屏幕里，否则不恢复位置（交给系统居中），避免换屏后窗口跑丢。
fn restore_window_geom(win: &WebviewWindow) {
    let Some(g) = window_state::load() else {
        return;
    };
    let (w, h) = window_state::sane_size(&g);
    if let (Some(w), Some(h)) = (w, h) {
        let _ = win.set_size(LogicalSize::new(w, h));
    }
    if let (Some(x), Some(y)) = (g.x, g.y) {
        let scale = win.scale_factor().unwrap_or(1.0).max(0.5);
        let cw = w.unwrap_or(1500.0) * scale;
        let ch = h.unwrap_or(900.0) * scale;
        let mons: Vec<(i32, i32, i32, i32)> = win
            .available_monitors()
            .map(|ms| {
                ms.into_iter()
                    .map(|m| {
                        let p = m.position();
                        let sz = m.size();
                        (p.x, p.y, sz.width as i32, sz.height as i32)
                    })
                    .collect()
            })
            .unwrap_or_default();
        if window_state::position_visible(x, y, cw, ch, &mons) {
            let _ = win.set_position(PhysicalPosition::new(x, y));
        }
    }
    if g.maximized {
        let _ = win.maximize();
    }
}

/// 记录当前窗口几何并落盘（最大化时只记标志位，保留普通形态的尺寸位置）。
fn save_main_geom(win: &WebviewWindow) {
    let old = window_state::load().unwrap_or_default();
    let maximized = win.is_maximized().unwrap_or(false);
    let g = if maximized {
        window_state::merged(&old, 0, 0, 0.0, 0.0, true)
    } else {
        let (Ok(p), Ok(sz)) = (win.outer_position(), win.inner_size()) else {
            return;
        };
        let scale = win.scale_factor().unwrap_or(1.0).max(0.5);
        let w = (sz.width as f64 / scale).round();
        let h = (sz.height as f64 / scale).round();
        if w < window_state::MIN_W || h < window_state::MIN_H {
            return;
        }
        window_state::merged(&old, p.x, p.y, w, h, false)
    };
    if old != g {
        let _ = window_state::save(&g);
    }
}

/// 拖动 / 缩放时会连续触发事件：250ms 内最多落盘一次。
fn throttled_save_main_geom(win: &WebviewWindow) {
    static LAST: OnceLock<Mutex<Option<Instant>>> = OnceLock::new();
    let lock = LAST.get_or_init(|| Mutex::new(None));
    if let Ok(mut t) = lock.lock() {
        let now = Instant::now();
        if let Some(prev) = *t {
            if now.duration_since(prev).as_millis() < 250 {
                return;
            }
        }
        *t = Some(now);
    }
    save_main_geom(win);
}

/// 当前显示器工作区（macOS: NSScreen.visibleFrame —— 已避开菜单栏/刘海/程序坞）。
struct WorkArea {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    scale: f64,
    display: String,
}

fn work_area(win: &WebviewWindow) -> Result<WorkArea, String> {
    let m = win
        .current_monitor()
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "拿不到显示器信息".to_string())?;
    let wa = m.work_area();
    let pos = m.position();
    let sz = m.size();
    Ok(WorkArea {
        x: wa.position.x as f64,
        y: wa.position.y as f64,
        w: wa.size.width as f64,
        h: wa.size.height as f64,
        scale: m.scale_factor(),
        display: display_key(
            m.name().map(|x| x.as_str()),
            pos.x,
            pos.y,
            sz.width,
            sz.height,
        ),
    })
}

/// 灵动岛相对当前显示器工作区的矩形（x/y 是相对值，方便前端按显示器分别记忆）。
fn rect_of(win: &WebviewWindow, snap: bool, wa: &WorkArea) -> Result<IslandRect, String> {
    let p = win.outer_position().map_err(|e| e.to_string())?;
    let s = win.outer_size().map_err(|e| e.to_string())?;
    let scale = win.scale_factor().map_err(|e| e.to_string())?;
    Ok(IslandRect {
        x: (p.x as f64 - wa.x) / scale,
        y: (p.y as f64 - wa.y) / scale,
        w: s.width as f64 / scale,
        h: s.height as f64 / scale,
        snap,
        display: wa.display.clone(),
    })
}

fn place_island(
    win: &WebviewWindow,
    width: f64,
    height: f64,
    snap: bool,
    x: Option<f64>,
    y: Option<f64>,
) -> Result<IslandRect, String> {
    win.set_size(LogicalSize::new(width, height))
        .map_err(|e| e.to_string())?;
    let wa = work_area(win)?;
    let s = wa.scale;
    let pw = width * s;
    let ph = height * s;
    let (px, py) = if snap {
        (wa.x + (wa.w - pw) / 2.0, wa.y + ISLAND_GAP * s)
    } else {
        let cur = win.outer_position().map_err(|e| e.to_string())?;
        let want_x = match (x, y) {
            // x/y 是相对当前显示器工作区左上角的逻辑像素（与 rect_of 同口径）
            (Some(xx), Some(yy)) => (wa.x + xx * s, wa.y + yy * s),
            _ => (cur.x as f64, cur.y as f64),
        };
        // 收进工作区，永远不钻到菜单栏/刘海下面
        let cx = want_x.0.clamp(wa.x, (wa.x + wa.w - pw).max(wa.x));
        let cy = want_x.1.clamp(wa.y, (wa.y + wa.h - ph).max(wa.y));
        (cx, cy)
    };
    win.set_position(PhysicalPosition::new(px.round() as i32, py.round() as i32))
        .map_err(|e| e.to_string())?;
    rect_of(win, snap, &wa)
}

#[tauri::command]
fn set_mode(app: AppHandle, mode: String) -> Result<(), String> {
    let main = main_window(&app)?;
    let island = island_window(&app)?;
    match mode.as_str() {
        "island" => {
            let _ = main.hide();
            island.show().map_err(|e| e.to_string())?;
            let _ = island.set_always_on_top(true);
            Ok(())
        }
        "window" => {
            let _ = island.hide();
            main.show().map_err(|e| e.to_string())?;
            let _ = main.unminimize();
            let _ = main.set_focus();
            Ok(())
        }
        _ => Err(format!("未知模式：{mode}")),
    }
}

/// 摆好灵动岛：设置尺寸 + 位置。snap=true 贴工作区顶部居中；否则用 x/y（或沿用当前位置）。
#[tauri::command]
fn island_layout(
    app: AppHandle,
    state: State<IslandState>,
    width: f64,
    height: f64,
    snap: bool,
    x: Option<f64>,
    y: Option<f64>,
) -> Result<IslandRect, String> {
    let island = island_window(&app)?;
    let r = place_island(&island, width, height, snap, x, y)?;
    if let Ok(mut s) = state.0.lock() {
        *s = r.snap;
    }
    Ok(r)
}

/// 拖动停下来后调用：贴近顶部中心 → 吸附居中（避开刘海）；否则收进工作区。
#[tauri::command]
fn island_after_move(app: AppHandle, state: State<IslandState>) -> Result<IslandRect, String> {
    let island = island_window(&app)?;
    let wa = work_area(&island)?;
    let p = island.outer_position().map_err(|e| e.to_string())?;
    let sz = island.outer_size().map_err(|e| e.to_string())?;
    let s = wa.scale;
    let cx = p.x as f64 + sz.width as f64 / 2.0;
    let wa_cx = wa.x + wa.w / 2.0;
    let near_top = (p.y as f64) <= wa.y + SNAP_TOP * s;
    let near_center = (cx - wa_cx).abs() <= SNAP_X * s;

    let prev_snap = state.0.lock().map(|g| *g).unwrap_or(false);
    let r = if near_top && near_center {
        // 吸附顶部居中（菜单栏/刘海下方）
        let target_x = (wa_cx - sz.width as f64 / 2.0).round() as i32;
        let target_y = (wa.y + ISLAND_GAP * s).round() as i32;
        if target_x != p.x || target_y != p.y {
            island
                .set_position(PhysicalPosition::new(target_x, target_y))
                .map_err(|e| e.to_string())?;
        }
        rect_of(&island, true, &wa)?
    } else {
        // 夹回工作区：顶部不低于工作区顶（避开菜单栏/刘海）
        let max_x = (wa.x + wa.w - sz.width as f64).max(wa.x);
        let max_y = (wa.y + wa.h - sz.height as f64).max(wa.y);
        let nx = (p.x as f64).clamp(wa.x, max_x).round() as i32;
        let ny = (p.y as f64).clamp(wa.y, max_y).round() as i32;
        if nx != p.x || ny != p.y || prev_snap {
            island
                .set_position(PhysicalPosition::new(nx, ny))
                .map_err(|e| e.to_string())?;
        }
        rect_of(&island, false, &wa)?
    };
    if let Ok(mut g) = state.0.lock() {
        *g = r.snap;
    }
    Ok(r)
}

/// 启动时用：把岛放回上次位置（snap 或 x/y）。
#[tauri::command]
fn island_restore(
    app: AppHandle,
    state: State<IslandState>,
    width: f64,
    height: f64,
    snap: bool,
    x: Option<f64>,
    y: Option<f64>,
) -> Result<IslandRect, String> {
    let island = island_window(&app)?;
    let r = place_island(&island, width, height, snap, x, y)?;
    if let Ok(mut s) = state.0.lock() {
        *s = r.snap;
    }
    Ok(r)
}

#[tauri::command]
fn island_state(state: State<IslandState>) -> bool {
    state.0.lock().map(|g| *g).unwrap_or(true)
}

/// 灵动岛当前是否可见（支持 `flowlens --island` 直接以灵动岛形态启动）。
/// 灵动岛点告警项 → 直达主窗抽屉（FlowLens-54）：隐藏灵动岛、显示并聚焦主窗，
/// 再向主窗发 `fl:locate`（与通知点击同一口径，主窗定位任务并打开抽屉）。
#[tauri::command]
fn island_open_task(app: AppHandle, id: String) -> Result<(), String> {
    let id = id.trim().to_string();
    if id.is_empty() {
        return Err("任务 id 为空".to_string());
    }
    let main = main_window(&app)?;
    if let Ok(island) = island_window(&app) {
        let _ = island.hide();
    }
    main.show().map_err(|e| e.to_string())?;
    let _ = main.unminimize();
    let _ = main.set_focus();
    app.emit("fl:locate", id).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn island_visible(app: AppHandle) -> bool {
    app.get_webview_window("island")
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false)
}

/// App 菜单「退出」。灵动岛模式下主窗口被隐藏，需要可靠退出入口。
#[tauri::command]
fn quit_app(app: AppHandle) {
    app.exit(0);
}

/// 导出文件大小上限（文本 / PNG 同口径 8MB）。
const EXPORT_MAX_BYTES: usize = 8 * 1024 * 1024;
/// PNG base64 输入长度上限：8MB 原始字节编码后的最大 base64 长度（含 padding）。
/// 解码前先按它拦截，避免对超大字符串做 base64 解码分配内存。
const EXPORT_MAX_BASE64_LEN: usize = (EXPORT_MAX_BYTES / 3 + 1) * 4;

/// 解码前端传来的 PNG base64（可带 data URI 前缀）：
/// 编码态先限长 → 解码 → 解码后字节数再限长，两道都对齐 8MB，超限直接报错不落盘。
fn decode_png_export(png_base64: &str) -> Result<Vec<u8>, String> {
    use base64::Engine as _;
    let raw = png_base64
        .strip_prefix("data:image/png;base64,")
        .unwrap_or(png_base64);
    if raw.len() > EXPORT_MAX_BASE64_LEN {
        return Err("导出数据过大（上限 8MB）".to_string());
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(raw)
        .map_err(|e| format!("导出数据解码失败：{e}"))?;
    if bytes.len() > EXPORT_MAX_BYTES {
        return Err("导出数据过大（上限 8MB）".to_string());
    }
    Ok(bytes)
}

/// 导出 PNG：前端把整张流程图光栅化后以 base64 传进来，这里落盘到「下载」目录。
/// 只写用户主动触发的导出文件，不碰 Hermes 数据目录。
#[tauri::command]
fn save_png_export(png_base64: String, file_name: String) -> Result<String, String> {
    let bytes = decode_png_export(&png_base64)?;
    write_png_export(&bytes, &file_name, None)
}

/// 导出 SVG / Markdown：前端把文本传进来，这里落盘到「下载」目录（与 PNG 同口径）。
#[tauri::command]
fn save_text_export(text: String, file_name: String) -> Result<String, String> {
    write_text_export(&text, &file_name, None)
}

/// 把 PNG 字节写到 <home>/Downloads（没有 Downloads 就写 home），文件名净化 + 重名追加序号。
fn write_png_export(
    bytes: &[u8],
    file_name: &str,
    home_override: Option<&std::path::Path>,
) -> Result<String, String> {
    if bytes.len() > EXPORT_MAX_BYTES {
        return Err("导出数据过大（上限 8MB）".to_string());
    }
    if bytes.len() < 8 || &bytes[..8] != b"\x89PNG\r\n\x1a\n" {
        return Err("导出数据不是有效 PNG".to_string());
    }
    write_export_file(bytes, file_name, "png", "FlowLens_export", home_override)
}

/// 写文本导出；只接受 `.svg` / `.md` / `.mmd` / `.csv` / `.html`，内容非空且 ≤ 8MB。
fn write_text_export(
    text: &str,
    file_name: &str,
    home_override: Option<&std::path::Path>,
) -> Result<String, String> {
    if text.trim().is_empty() {
        return Err("导出内容为空".to_string());
    }
    if text.len() > EXPORT_MAX_BYTES {
        return Err("导出内容过大（上限 8MB）".to_string());
    }
    let lower = file_name.to_ascii_lowercase();
    let ext = if lower.ends_with(".svg") {
        "svg"
    } else if lower.ends_with(".md") {
        "md"
    } else if lower.ends_with(".mmd") {
        "mmd"
    } else if lower.ends_with(".csv") {
        "csv"
    } else if lower.ends_with(".html") {
        "html"
    } else {
        return Err("不支持的导出格式（只支持 .svg / .md / .mmd / .csv / .html）".to_string());
    };
    write_export_file(
        text.as_bytes(),
        file_name,
        ext,
        "FlowLens_export",
        home_override,
    )
}

/// 通用导出落盘：白名单文件名 + 固定扩展名 + 重名追加序号；不触碰 Hermes 数据目录。
fn write_export_file(
    bytes: &[u8],
    file_name: &str,
    ext: &str,
    fallback: &str,
    home_override: Option<&std::path::Path>,
) -> Result<String, String> {
    // 文件名白名单：只留字母 / 数字（含中文等 Unicode 文字，供「FlowLens-简报-YYYYMMDD.md」）+ . _ -；
    // 路径分隔符、空白、控制字符一律剔除，避免路径穿越
    let mut name: String = file_name
        .chars()
        .filter(|c| c.is_alphanumeric() || matches!(c, '.' | '_' | '-'))
        .take(90)
        .collect();
    while name.contains("..") {
        name = name.replace("..", ".");
    }
    let mut name = name.trim_start_matches('.').to_string();
    let suffix = format!(".{ext}");
    if name.is_empty() || name == suffix {
        name = fallback.to_string();
    }
    if !name.to_ascii_lowercase().ends_with(&suffix) {
        name.push_str(&suffix);
    }
    let home = match home_override {
        Some(h) => h.to_path_buf(),
        // 统一平台主目录：Windows 优先 USERPROFILE，Unix 优先 HOME（导出到其下 Downloads）。
        None => {
            settings::home_dir().ok_or_else(|| "找不到用户目录，无法保存导出文件".to_string())?
        }
    };
    let mut dir = home.join("Downloads");
    if !dir.is_dir() {
        dir = home;
    }
    let mut path = dir.join(&name);
    let stem = name[..name.len() - suffix.len()].to_string();
    let mut n = 1;
    while path.exists() {
        path = dir.join(format!("{stem}-{n}{suffix}"));
        n += 1;
    }
    std::fs::write(&path, bytes).map_err(|e| format!("写入失败：{e}"))?;
    Ok(path.to_string_lossy().to_string())
}

/// 系统通知：仅供本地提醒，不写任何数据、不联网。
/// FlowLens-51：已授权原生通知（macOS UNUserNotificationCenter）时走原生（点击可定位任务，id=任务号）；
/// 未授权 / bridge / probe 回退 osascript；Linux 走 notify-send；
/// Windows 走 PowerShell NotifyIcon（仅提醒，不支持点击定位）。
/// 平台通知不可用时返回明确错误（不再静默成功 / 静默 no-op）。
#[tauri::command]
fn system_notify(title: String, body: String, id: Option<String>) -> Result<(), String> {
    if macnotify::send(&title, &body, id.as_deref()) {
        return Ok(());
    }
    spawn_notify(&title, &body)
}

/// 轻干预：只打开外部链接（http / https / 本地 file），不执行任何命令。
fn validate_external_url(url: &str) -> Result<(), String> {
    let u = url.trim();
    if u.is_empty() || u.len() > 2048 {
        return Err("链接为空或过长".into());
    }
    if u.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("链接包含非法字符".into());
    }
    // URL（RFC 3986）里不允许出现的字符：引号 / 尖括号 / 反引号 / 反斜杠。
    // 拒绝它们作纵深防御，确保后续任何平台打开方式都只面对单一、无歧义的 URL。
    if u.chars().any(|c| matches!(c, '"' | '<' | '>' | '`' | '\\')) {
        return Err("链接包含非法字符".into());
    }
    let http = u.starts_with("https://") || u.starts_with("http://");
    // file:///C:/...（盘符）或 file://server/share/...（UNC）：后者必须带 /share 路径，
    // 继续拒绝 file://relative 这类含糊写法。
    let file = u.starts_with("file:///") || (u.starts_with("file://") && u[7..].contains('/'));
    if http || file {
        Ok(())
    } else {
        Err("只允许打开 http / https / file 链接".into())
    }
}

#[tauri::command]
fn open_external_link(url: String) -> Result<(), String> {
    validate_external_url(&url)?;
    let u = url.trim();
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(u)
            .spawn()
            .map_err(|e| format!("打开链接失败：{e}"))?;
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(u)
            .spawn()
            .map_err(|e| format!("打开链接失败：{e}"))?;
    }
    #[cfg(target_os = "windows")]
    {
        // 不再走 `cmd /C start`：URL 经 ShellExecuteW 以单个 UTF-16 参数交给系统，
        // `&` / `|` / `^` / `%VAR%` 等不会被任何 shell 解析。
        shell_execute_open(u)?;
    }
    Ok(())
}

/// 转成以 NUL 结尾的 UTF-16（Win32 W 系列 API 的入参形式）；纯函数，跨平台可单测。
#[cfg(any(target_os = "windows", test))]
fn encode_wide_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// Windows 打开外部链接：直接调 shell32!ShellExecuteW（不经 cmd / PowerShell 解析元字符）。
#[cfg(target_os = "windows")]
fn shell_execute_open(url: &str) -> Result<(), String> {
    #[link(name = "shell32")]
    unsafe extern "system" {
        fn ShellExecuteW(
            hwnd: *mut std::ffi::c_void,
            lp_operation: *const u16,
            lp_file: *const u16,
            lp_parameters: *const u16,
            lp_directory: *const u16,
            n_show_cmd: i32,
        ) -> *mut std::ffi::c_void;
    }
    const SW_SHOWNORMAL: i32 = 1;
    let verb = encode_wide_null("open");
    let target = encode_wide_null(url);
    // SAFETY: verb / target 均为本次调用期间存活的 NUL 结尾 UTF-16 缓冲区；
    // 其余指针为 null，URL 作为单个 lp_file 参数传入，不拼任何命令行。
    let result = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            verb.as_ptr(),
            target.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        )
    };
    let code = result as isize;
    if code > 32 {
        Ok(())
    } else {
        Err(format!("打开链接失败（ShellExecuteW 返回 {code}）"))
    }
}

/// 截断并转义后交给系统通知工具（macOS: osascript，Linux: notify-send）。
fn escaped_notify_text(s: &str, max_chars: usize) -> String {
    s.chars()
        .take(max_chars)
        .collect::<String>()
        .replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace(['\n', '\r', '\t'], " ")
}

/// Windows 通知文本：折叠控制字符并截断，不做反斜杠 / 引号转义
/// （标题正文经环境变量交给固定 PowerShell 脚本，不拼进命令行或脚本源）。
#[cfg(any(target_os = "windows", test))]
fn notify_plain_text(s: &str, max_chars: usize) -> String {
    s.chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .take(max_chars)
        .collect::<String>()
        .trim()
        .to_string()
}

/// Windows 桌面通知脚本：脚本内容固定，用户文本只从环境变量读取。
#[cfg(any(target_os = "windows", test))]
fn windows_notify_script() -> &'static str {
    r#"Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$n = New-Object System.Windows.Forms.NotifyIcon
$n.Icon = [System.Drawing.SystemIcons]::Information
$n.BalloonTipTitle = $env:FLOWLENS_NOTIFY_TITLE
$n.BalloonTipText = $env:FLOWLENS_NOTIFY_BODY
$n.Visible = $true
$n.ShowBalloonTip(5000)
Start-Sleep -Milliseconds 5500
$n.Dispose()
"#
}

/// 把脚本文本编码为 PowerShell `-EncodedCommand` 参数（UTF-16LE + Base64）。
#[cfg(any(target_os = "windows", test))]
fn encode_powershell_command(script: &str) -> String {
    use base64::Engine as _;
    let bytes: Vec<u8> = script
        .encode_utf16()
        .flat_map(|u| u.to_le_bytes())
        .collect();
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

/// Windows 桌面通知：`powershell.exe -EncodedCommand <固定脚本>`，
/// 标题 / 正文只经环境变量传递，不经过 cmd / PowerShell 的参数或代码拼接。
#[cfg(target_os = "windows")]
fn spawn_windows_notify(title: &str, body: &str) -> Result<(), String> {
    let encoded = encode_powershell_command(windows_notify_script());
    std::process::Command::new("powershell.exe")
        .args([
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-WindowStyle",
            "Hidden",
            "-EncodedCommand",
            &encoded,
        ])
        .env("FLOWLENS_NOTIFY_TITLE", title)
        .env("FLOWLENS_NOTIFY_BODY", body)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Windows 系统通知不可用（无法启动 powershell.exe）：{e}"))
}

fn spawn_notify(title: &str, body: &str) -> Result<(), String> {
    let t = escaped_notify_text(title, 80);
    let b = escaped_notify_text(body, 240);
    if t.is_empty() && b.is_empty() {
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        let script = format!(r#"display notification "{b}" with title "{t}""#);
        std::process::Command::new("osascript")
            .arg("-e")
            .arg(script)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("osascript 启动失败：{e}"))
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("notify-send")
            .arg(&t)
            .arg(&b)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("notify-send 启动失败：{e}"))
    }
    #[cfg(target_os = "windows")]
    {
        let wt = notify_plain_text(title, 60);
        let wb = notify_plain_text(body, 240);
        if wt.is_empty() && wb.is_empty() {
            return Ok(());
        }
        spawn_windows_notify(&wt, &wb)
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
    {
        Err("当前平台不支持系统通知".to_string())
    }
}

/* ---------- 系统托盘（macOS 菜单栏常驻） ---------- */

/// 托盘 id：前端通过 `set_tray_title` 改标题，不用持有实例。
const TRAY_ID: &str = "main-tray";
const TRAY_MENU_SHOW_MAIN: &str = "tray-show-main";
const TRAY_MENU_TOGGLE_ISLAND: &str = "tray-toggle-island";
const TRAY_MENU_QUIT: &str = "tray-quit";

/// 唤出主窗口：从灵动岛形态 / 最小化 / 被别的窗口盖住时都拉回前台。
fn show_main_window(app: &AppHandle) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.show();
        let _ = main.unminimize();
        let _ = main.set_focus();
    }
}

/// 切换灵动岛显隐（显示时保持置顶，与 set_mode 口径一致）。
fn toggle_island_window(app: &AppHandle) {
    if let Some(island) = app.get_webview_window("island") {
        if island.is_visible().unwrap_or(false) {
            let _ = island.hide();
        } else {
            let _ = island.show();
            let _ = island.set_always_on_top(true);
        }
    }
}

/// 创建托盘图标与常驻菜单：「显示主窗口」「显示/隐藏灵动岛」「退出」。
/// 左键点图标直接唤出主窗口（不弹菜单），右键弹菜单。
fn build_tray(app: &tauri::App) -> tauri::Result<()> {
    let show_main = MenuItem::with_id(app, TRAY_MENU_SHOW_MAIN, "显示主窗口", true, None::<&str>)?;
    let toggle_island = MenuItem::with_id(
        app,
        TRAY_MENU_TOGGLE_ISLAND,
        "显示/隐藏灵动岛",
        true,
        None::<&str>,
    )?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, TRAY_MENU_QUIT, "退出", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show_main, &toggle_island, &sep, &quit])?;

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        // 默认左键也会弹菜单，会和「左键唤出主窗口」打架；关掉它，菜单只走右键
        .show_menu_on_left_click(false)
        .tooltip("FlowLens")
        .on_menu_event(|app, event| match event.id().as_ref() {
            TRAY_MENU_SHOW_MAIN => show_main_window(app),
            TRAY_MENU_TOGGLE_ISLAND => toggle_island_window(app),
            TRAY_MENU_QUIT => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

/// 前端每轮轮询后更新托盘标题（执行中数量，如 `▶ 1`；空串 = 只留图标）。
/// 托盘不存在 / 系统拒绝设置标题都静默忽略，不影响主流程。
#[tauri::command]
fn set_tray_title(app: AppHandle, text: String) {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_title(Some(text));
    }
}

/// 「关于」/ 诊断用构建信息（复评 P2-7）：版本号来自 Cargo，sha / 构建号 / 构建时间由 build.rs 注入。
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct AppVersion {
    version: String,
    sha: String,
    build_no: String,
    /// UTC `YYYY-MM-DD HH:MM:SS`
    built_at: String,
    built_at_epoch: i64,
}

/// Unix 秒 → UTC `YYYY-MM-DD HH:MM:SS`（纯函数，不引 chrono；负数按 0 处理）。
pub fn fmt_utc(epoch: i64) -> String {
    let secs = epoch.max(0);
    let days = secs / 86_400;
    let rem = secs % 86_400;
    let (h, m, s) = (rem / 3600, (rem % 3600) / 60, rem % 60);
    // 天数 → 民用日期（Howard Hinnant 的 civil_from_days 算法）
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let mut y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let mo = if mp < 10 { mp + 3 } else { mp - 9 };
    if mo <= 2 {
        y += 1;
    }
    format!("{y:04}-{mo:02}-{d:02} {h:02}:{m:02}:{s:02}")
}

/// 构建标识一行：`build 57 · 4d5fc2a · 2026-12-23 04:21:00 UTC`（诊断 prompt 等非 JSON 场合用）。
pub fn build_tag() -> String {
    let epoch: i64 = env!("FLOWLENS_BUILD_TIME").parse().unwrap_or(0);
    format!(
        "build {} · {} · {} UTC",
        env!("FLOWLENS_BUILD_NO"),
        env!("FLOWLENS_GIT_SHA"),
        fmt_utc(epoch)
    )
}

#[tauri::command]
fn app_version() -> AppVersion {
    let epoch: i64 = env!("FLOWLENS_BUILD_TIME").parse().unwrap_or(0);
    AppVersion {
        version: env!("CARGO_PKG_VERSION").to_string(),
        sha: env!("FLOWLENS_GIT_SHA").to_string(),
        build_no: env!("FLOWLENS_BUILD_NO").to_string(),
        built_at: fmt_utc(epoch),
        built_at_epoch: epoch,
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .manage(IslandState(Mutex::new(true)))
        .invoke_handler(tauri::generate_handler![
            list_boards,
            list_projects,
            get_flow,
            task_events,
            task_body,
            app_version,
            locate_task,
            global_search,
            flow_rev,
            create_task,
            create_board,
            task_action,
            task_link,
            task_unlink,
            ai_summary,
            list_models,
            git_info,
            task_log,
            run_doctor,
            stall_scan,
            inbox_scan,
            failure_signatures,
            diagnose_task,
            usage_daily,
            usage_daily_project,
            usage_machine,
            autostart_status,
            autostart_set,
            cost_attr,
            run_query,
            audit_list,
            audit_clear,
            git_commits,
            board_window::open_board_window,
            ensure_project,
            create_project,
            agent_create_task,
            list_live,
            agents_overview,
            get_settings,
            load_templates,
            save_templates,
            save_settings,
            get_harness_settings,
            probe_harness,
            save_harness_settings,
            notify_get,
            notify_set,
            notify_test,
            notify_send,
            test_connection,
            set_mode,
            island_layout,
            island_after_move,
            island_open_task,
            island_restore,
            island_state,
            island_visible,
            quit_app,
            save_png_export,
            save_text_export,
            open_external_link,
            system_notify,
            set_tray_title,
            web_probe::web_probe_report,
            web_probe::web_probe_shot
        ])
        .setup(|app| {
            // 启动参数 --island：直接进入灵动岛形态（等价于在主窗口点「灵动岛」按钮）
            if let Some(main) = app.get_webview_window("main") {
                restore_window_geom(&main);
            }
            if std::env::args().any(|a| a == "--island") {
                if let Some(main) = app.get_webview_window("main") {
                    let _ = main.hide();
                }
                if let Some(island) = app.get_webview_window("island") {
                    let _ = island.show();
                    let _ = island.set_always_on_top(true);
                }
            }
            // 托盘建不起来也照常启动主界面，只留一行 stderr 方便排查
            if let Err(e) = build_tray(app) {
                eprintln!("创建系统托盘失败：{e}");
            }
            // FlowLens-51：注册原生通知 delegate 并申请授权（非 .app 运行自动跳过）
            macnotify::init(&app.handle().clone());
            // 真实 WKWebView CSP 逐页核查探针：只在 FLOWLENS_WEB_PROBE 设置时才开隐藏窗口
            if let Err(e) = web_probe::spawn_probe_window(app) {
                eprintln!("创建 CSP 探针窗口失败：{e}");
            }
            Ok(())
        })
        // 主窗口红叉 = 真正退出（灵动岛窗口隐藏时否则进程会挂着，Dock 点不开）
        .on_window_event(|window, event| {
            if window.label() == "main" {
                let wv = window.app_handle().get_webview_window("main");
                match event {
                    tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_) => {
                        if let Some(w) = wv.as_ref() {
                            throttled_save_main_geom(w);
                        }
                    }
                    tauri::WindowEvent::CloseRequested { .. } => {
                        if let Some(w) = wv.as_ref() {
                            save_main_geom(w);
                        }
                        window.app_handle().exit(0);
                    }
                    _ => {}
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building FlowLens");
    app.run(|app, event| {
        // Cmd+Q / 系统退出请求：退出前再存一次窗口几何
        if let tauri::RunEvent::ExitRequested { .. } = &event {
            if let Some(main) = app.get_webview_window("main") {
                save_main_geom(&main);
            }
        }
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen { .. } = event {
            // 点 Dock 图标 / AppleEvents reopen：把主窗口调出来；灵动岛形态时收起岛回到窗口形态
            if let Some(main) = app.get_webview_window("main") {
                let _ = main.show();
                let _ = main.unminimize();
                let _ = main.set_focus();
            }
            if let Some(island) = app.get_webview_window("island") {
                if island.is_visible().unwrap_or(false) {
                    let _ = island.hide();
                }
            }
        }
        #[cfg(not(target_os = "macos"))]
        let _ = (app, event);
    });
}

#[cfg(test)]
mod island_display_tests {
    use super::display_key;

    #[test]
    fn display_key_prefers_name_then_geometry() {
        assert_eq!(
            display_key(Some("Built-in Retina Display"), 0, 0, 3024, 1964),
            "Built-in Retina Display"
        );
        assert_eq!(
            display_key(Some("  DELL U2720Q "), 0, 0, 3840, 2160),
            "DELL U2720Q"
        );
        // 空名字 / 全空白 / None → 几何 key（屏一、屏二位置不同，key 也不同）
        assert_eq!(display_key(None, 0, 0, 1920, 1080), "1920x1080+0+0");
        assert_eq!(
            display_key(Some(""), 1920, 0, 1920, 1080),
            "1920x1080+1920+0"
        );
        assert_eq!(
            display_key(Some("   "), 0, -200, 2560, 1440),
            "2560x1440+0+-200"
        );
        assert_ne!(
            display_key(None, 0, 0, 1920, 1080),
            display_key(None, 1920, 0, 1920, 1080)
        );
    }
}

#[cfg(test)]
mod export_tests {
    use super::{decode_png_export, write_png_export, EXPORT_MAX_BASE64_LEN, EXPORT_MAX_BYTES};

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\nrest-of-file";

    fn tmp(tag: &str) -> std::path::PathBuf {
        let d =
            std::env::temp_dir().join(format!("flowlens-export-test-{}-{tag}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("Downloads")).unwrap();
        d
    }

    #[test]
    fn writes_png_into_downloads_and_names_it() {
        let home = tmp("names");
        let p = write_png_export(PNG, "FlowLens_demo_20261220-1340.png", Some(&home)).unwrap();
        let pp = std::path::Path::new(&p);
        assert_eq!(
            pp.parent().and_then(|d| d.file_name()),
            Some(std::ffi::OsStr::new("Downloads"))
        );
        assert_eq!(
            pp.file_name(),
            Some(std::ffi::OsStr::new("FlowLens_demo_20261220-1340.png"))
        );
        assert_eq!(std::fs::read(&p).unwrap(), PNG);
        // 同名再导一次不覆盖，追加 -1
        let p2 = write_png_export(PNG, "FlowLens_demo_20261220-1340.png", Some(&home)).unwrap();
        assert_eq!(
            std::path::Path::new(&p2).file_name(),
            Some(std::ffi::OsStr::new("FlowLens_demo_20261220-1340-1.png"))
        );
        assert_eq!(std::fs::read(&p).unwrap(), PNG);
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn png_export_rejects_oversized_encoded_and_decoded_input() {
        use base64::Engine as _;
        // 正常小图：仍可解码（含 data URI 前缀）
        let ok = decode_png_export(&format!(
            "data:image/png;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(PNG)
        ))
        .unwrap();
        assert_eq!(ok, PNG);
        // 编码态超限：解码前就拒绝（不分配大缓冲）
        let huge = "A".repeat(EXPORT_MAX_BASE64_LEN + 4);
        let err = decode_png_export(&huge).unwrap_err();
        assert!(err.contains("过大") && err.contains("8MB"), "{err}");
        // 解码后超限：带 data URI 前缀、编码长度恰好在上限内也必须拒绝
        let big = vec![0u8; EXPORT_MAX_BYTES + 1];
        let enc = base64::engine::general_purpose::STANDARD.encode(&big);
        assert!(enc.len() <= EXPORT_MAX_BASE64_LEN);
        let err = decode_png_export(&format!("data:image/png;base64,{enc}")).unwrap_err();
        assert!(err.contains("过大") && err.contains("8MB"), "{err}");
        // 落盘函数自身同样兜底（防止绕过命令解码层的调用方）
        let home = tmp("png-limit");
        let err = write_png_export(&big, "huge.png", Some(&home)).unwrap_err();
        assert!(err.contains("过大"), "{err}");
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn sanitizes_path_traversal_and_rejects_non_png() {
        let home = tmp("sanitize");
        let p = write_png_export(PNG, "../../evil name;rm.png", Some(&home)).unwrap();
        let pp = std::path::Path::new(&p);
        assert_eq!(pp.parent(), Some(home.join("Downloads").as_path()));
        let name = pp.file_name().unwrap().to_string_lossy().to_string();
        assert!(!name.contains("..") && !name.contains(' ') && name.ends_with(".png"));
        let bad = write_png_export(b"not-a-png", "x.png", Some(&home));
        assert!(bad.is_err());
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn keeps_cjk_brief_name_and_still_blocks_traversal() {
        use super::write_text_export;
        let home = tmp("cjk");
        let md = "# FlowLens 简报\n";
        // 每日简报：中文文件名原样保留（不再被净化成 FlowLens--20261221.md）
        let p = write_text_export(md, "FlowLens-简报-20261221.md", Some(&home)).unwrap();
        let pp = std::path::Path::new(&p);
        assert_eq!(pp.parent(), Some(home.join("Downloads").as_path()));
        assert_eq!(
            pp.file_name(),
            Some(std::ffi::OsStr::new("FlowLens-简报-20261221.md"))
        );
        // 同名二次落盘追加序号
        let p2 = write_text_export(md, "FlowLens-简报-20261221.md", Some(&home)).unwrap();
        assert_eq!(
            std::path::Path::new(&p2).file_name(),
            Some(std::ffi::OsStr::new("FlowLens-简报-20261221-1.md"))
        );
        // 中文名里夹路径穿越 / 空格：仍落 Downloads，名字里没有分隔符与 ..
        let evil = write_text_export("x", "../../简报/evil name.md", Some(&home)).unwrap();
        let ep = std::path::Path::new(&evil);
        assert_eq!(ep.parent(), Some(home.join("Downloads").as_path()));
        let name = ep.file_name().unwrap().to_string_lossy().to_string();
        assert!(!name.contains("..") && !name.contains('/') && !name.contains(' '));
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn text_export_rejects_oversized_content_and_writes_nothing() {
        use super::write_text_export;
        let home = tmp("text-limit");
        let big = "a".repeat(EXPORT_MAX_BYTES + 1);
        let err = write_text_export(&big, "huge.md", Some(&home)).unwrap_err();
        assert!(err.contains("过大") && err.contains("8MB"), "{err}");
        let leftovers = std::fs::read_dir(home.join("Downloads"))
            .unwrap()
            .filter_map(|e| e.ok())
            .count();
        assert_eq!(leftovers, 0, "超限导出不得落任何文件");
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn writes_svg_and_md_with_dedupe_and_guard() {
        use super::write_text_export;
        let home = tmp("text");
        let svg = "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>";
        let p = write_text_export(svg, "FlowLens_demo_20261220-1500.svg", Some(&home)).unwrap();
        assert_eq!(
            std::path::Path::new(&p).file_name(),
            Some(std::ffi::OsStr::new("FlowLens_demo_20261220-1500.svg"))
        );
        assert_eq!(std::fs::read_to_string(&p).unwrap(), svg);
        let p2 = write_text_export(svg, "FlowLens_demo_20261220-1500.svg", Some(&home)).unwrap();
        assert_eq!(
            std::path::Path::new(&p2).file_name(),
            Some(std::ffi::OsStr::new("FlowLens_demo_20261220-1500-1.svg"))
        );
        let md = "# 项目简报\n\n- 完成 3 / 5\n";
        let m = write_text_export(md, "report.md", Some(&home)).unwrap();
        assert_eq!(
            std::path::Path::new(&m).file_name(),
            Some(std::ffi::OsStr::new("report.md"))
        );
        assert_eq!(std::fs::read_to_string(&m).unwrap(), md);
        // 路径穿越 + 允许的扩展：净化后仍落 Downloads，文件名不含目录分隔符
        let evil = write_text_export("x", "../../evil.html", Some(&home)).unwrap();
        let ep = std::path::Path::new(&evil);
        assert_eq!(ep.parent(), Some(home.join("Downloads").as_path()));
        assert_eq!(ep.file_name(), Some(std::ffi::OsStr::new("evil.html")));
        let bad_ext = write_text_export("x", "../../run.sh", Some(&home));
        assert!(bad_ext.is_err());
        // HTML 项目报告：中文项目名保留，落盘内容原样
        let html_doc = "<!doctype html><html lang=\"zh-CN\"><body>报告</body></html>";
        let report =
            write_text_export(html_doc, "FlowLens-云枢-20261221-1215.html", Some(&home)).unwrap();
        assert_eq!(
            std::path::Path::new(&report).file_name(),
            Some(std::ffi::OsStr::new("FlowLens-云枢-20261221-1215.html"))
        );
        assert_eq!(std::fs::read_to_string(&report).unwrap(), html_doc);
        let mm = write_text_export("flowchart LR", "g.mmd", Some(&home)).unwrap();
        assert!(mm.ends_with("g.mmd"));
        let csv = write_text_export("a,b\n1,2\n", "t.csv", Some(&home)).unwrap();
        assert!(csv.ends_with("t.csv"));
        let bad = write_text_export("x", "a.exe", Some(&home));
        assert!(bad.is_err());
        let empty = write_text_export("   ", "a.html", Some(&home));
        assert!(empty.is_err());
        // 错误消息不泄露具体内容
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn external_url_validation() {
        use super::validate_external_url;
        assert!(validate_external_url("https://hermes-agent.nousresearch.com/docs").is_ok());
        assert!(validate_external_url("http://127.0.0.1:3000/x").is_ok());
        assert!(validate_external_url("file:///Users/x/work").is_ok());
        assert!(validate_external_url("file:///C:/work/repo").is_ok());
        assert!(validate_external_url("file://server/share/repo").is_ok());
        assert!(validate_external_url("javascript:alert(1)").is_err());
        assert!(validate_external_url("file://relative").is_err());
        assert!(validate_external_url("file://").is_err());
        assert!(validate_external_url("https://x/a b").is_err());
        assert!(validate_external_url("https://x/a\nb").is_err());
        assert!(validate_external_url("").is_err());
        assert!(validate_external_url(&format!("https://{}", "a".repeat(2048))).is_err());
        assert!(validate_external_url("weixin://dl").is_err());
    }

    /// Windows 旧实现用 `cmd /C start <url>`，查询串里的 `&` 会被 cmd 拆成两条命令。
    /// 现在 URL 直接交给 ShellExecuteW（单个 UTF-16 参数），这些元字符都必须允许并原样保留；
    /// 引号 / 尖括号 / 反引号 / 反斜杠仍在校验层拒绝。
    #[test]
    fn external_url_metacharacters_are_kept_literal_and_invalid_chars_rejected() {
        use super::{encode_wide_null, validate_external_url};
        for good in [
            "https://example.com/search?q=a&b=c",
            "https://example.com/?x=$(calc)&y=1|2",
            "https://example.com/a%20b?next=https%3A%2F%2Fexample.com%2F%26x&z=1",
            "file:///C:/Users/me/My%20Work/index.html?a=1&b=2",
            "file://server/share/my%20work",
        ] {
            assert!(validate_external_url(good).is_ok(), "应接受：{good}");
        }
        for bad in [
            "https://x/\"q\"",
            "https://x/<tag>",
            "https://x/`cmd`",
            "file:///C:\\work\\repo",
            "https://x/a\\b",
        ] {
            assert!(validate_external_url(bad).is_err(), "应拒绝：{bad}");
        }
        // URL 转成 ShellExecuteW 入参时逐字符保留（仅追加结尾 NUL），不存在转义丢失 / 二次解析。
        let url = "https://example.com/?a=1&b=$(calc)|^%PATH%\"' 中文";
        let wide = encode_wide_null(url);
        assert_eq!(wide.last().copied(), Some(0));
        assert_eq!(wide.len(), url.encode_utf16().count() + 1);
        assert_eq!(String::from_utf16(&wide[..wide.len() - 1]).unwrap(), url);
        assert_eq!(encode_wide_null(""), vec![0u16]);
    }

    #[test]
    fn notify_text_is_escaped_and_truncated() {
        use super::escaped_notify_text;
        assert_eq!(escaped_notify_text("a\"b", 10), "a\\\"b");
        assert_eq!(escaped_notify_text("line1\nline2", 40), "line1 line2");
        assert_eq!(escaped_notify_text("abcdef", 3), "abc");
        assert_eq!(escaped_notify_text("a\\b", 10), "a\\\\b");
    }

    /// Windows 通知标题 / 正文经环境变量传给固定 PowerShell 脚本：只折叠控制字符，不添 shell 转义。
    #[test]
    fn windows_notify_text_and_script_are_injection_safe() {
        use super::{encode_powershell_command, notify_plain_text, windows_notify_script};
        assert_eq!(notify_plain_text("a\r\nb\tc", 20), "a  b c");
        assert_eq!(
            notify_plain_text("\"q\" \\ $(calc) & | ^ %PATH%", 80),
            "\"q\" \\ $(calc) & | ^ %PATH%"
        );
        assert_eq!(notify_plain_text("abcdef", 3), "abc");
        assert_eq!(notify_plain_text(" \r\n ", 10), "");

        // 脚本是固定常量：只从环境变量读取标题 / 正文，不做字符串插值。
        let script = windows_notify_script();
        assert!(script.contains("$env:FLOWLENS_NOTIFY_TITLE"));
        assert!(script.contains("$env:FLOWLENS_NOTIFY_BODY"));
        assert!(!script.contains("{}"));
        assert!(!script.contains("{0}"));

        // -EncodedCommand 是脚本的 UTF-16LE + Base64，能无损还原。
        use base64::Engine as _;
        let encoded = encode_powershell_command(script);
        let raw = base64::engine::general_purpose::STANDARD
            .decode(&encoded)
            .unwrap();
        assert_eq!(raw.len() % 2, 0);
        let units: Vec<u16> = raw
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        assert_eq!(String::from_utf16(&units).unwrap(), script);
    }

    #[test]
    fn window_label_is_unique_and_safe() {
        use super::board_window_label;
        // 看板 + 项目：`win-{board}-{project}-{时间戳}`
        assert_eq!(
            board_window_label("dev", Some("p_5410f457"), 1730000000000),
            "win-dev-p_5410f457-1730000000000"
        );
        // 不带项目 → project 占位 all
        assert_eq!(board_window_label("dev", None, 7), "win-dev-all-7");
        assert_eq!(board_window_label("dev", Some("   "), 7), "win-dev-all-7");
        // 同一毫秒两个窗口只靠 label 区分：项目不同则 label 不同
        assert_ne!(
            board_window_label("dev", Some("a"), 7),
            board_window_label("dev", Some("b"), 7)
        );
        // 非法字符（空格 / 中文 / 斜杠）被替换成 `-`，只留安全字符
        assert_eq!(
            board_window_label("my board", Some("项目/1"), 1),
            "win-my-board-1-1"
        );
        assert_eq!(board_window_label("看板", None, 1), "win-x-all-1");
        // 超长截断，避免 label 过长
        let long = "a".repeat(100);
        let lab = board_window_label(&long, None, 5);
        assert!(lab.len() <= "win-".len() + 40 + "-all-5".len());
        assert!(lab.starts_with("win-"));
    }

    #[test]
    fn window_path_encodes_board_and_project() {
        use super::board_window_path;
        assert_eq!(
            board_window_path("dev", Some("p_1")),
            "index.html?board=dev&project=p_1&detached=1"
        );
        // 看板级（无项目）：project 留空，由前端落到该看板第一个项目
        assert_eq!(
            board_window_path("dev", None),
            "index.html?board=dev&project=&detached=1"
        );
        assert_eq!(
            board_window_path(" dev ", Some("  ")),
            "index.html?board=dev&project=&detached=1"
        );
        // 中文 / 空格 / & = 被百分号编码，不会把查询串拼坏
        assert_eq!(
            board_window_path("看板", Some("p 1&x=2")),
            "index.html?board=%E7%9C%8B%E6%9D%BF&project=p%201%26x%3D2&detached=1"
        );
        // 安全字符原样保留
        assert_eq!(
            board_window_path("dev-2_x", Some("p.9~a")),
            "index.html?board=dev-2_x&project=p.9~a&detached=1"
        );
    }

    #[test]
    fn window_title_shows_board() {
        use super::board_window_title;
        assert_eq!(board_window_title("dev"), "FlowLens · dev");
        assert_eq!(board_window_title(" 看板 "), "FlowLens · 看板");
    }

    /// 通知写/发只在「本机模式」放行；远程模式一律报中文错。
    #[test]
    fn notify_rejects_remote_mode() {
        use super::require_local_settings;
        use crate::settings;
        let mut s = settings::Settings::default();
        assert_eq!(s.mode, "local");
        assert!(require_local_settings(&s, "保存通知配置").is_ok());
        assert!(require_local_settings(&s, "发送测试通知").is_ok());
        assert!(require_local_settings(&s, "发送通知").is_ok());

        s.mode = "remote".to_string();
        // 即使远程地址没填（remote_or_none 会另报「未配置地址」），本机守卫也先拒绝
        let e = require_local_settings(&s, "保存通知配置").unwrap_err();
        assert_eq!(e, "远程模式下不支持保存通知配置（仅本机模式可用）");
        let e = require_local_settings(&s, "发送测试通知").unwrap_err();
        assert!(e.contains("远程模式下不支持发送测试通知"), "{e}");
        let e = require_local_settings(&s, "发送通知").unwrap_err();
        assert!(e.contains("远程模式下不支持发送通知"), "{e}");
    }

    /// notify_send：未启用 → Err("未启用通知")；标题留空取默认；正文留空报错。
    #[test]
    fn notify_send_gates_on_enabled_and_blanks() {
        use super::{notify_send_prepare, notify_test_text};
        use crate::settings::NotifyCfg;

        let off = NotifyCfg::default();
        assert_eq!(
            notify_send_prepare(&off, "T", "X").unwrap_err(),
            "未启用通知"
        );

        let on = NotifyCfg {
            enabled: true,
            url: "http://127.0.0.1:9/hook".to_string(),
            ..NotifyCfg::default()
        };
        // 标题留空 → 默认标题；正文去首尾空白
        let (t, x) = notify_send_prepare(&on, "  ", "  任务 t_1 失败  ").unwrap();
        assert_eq!(t, "FlowLens 告警");
        assert_eq!(x, "任务 t_1 失败");
        let (t, x) = notify_send_prepare(&on, " FlowLens 告警 ", "正文").unwrap();
        assert_eq!(t, "FlowLens 告警");
        assert_eq!(x, "正文");
        // 正文为空 → 明确报错（不发空通知）
        assert_eq!(
            notify_send_prepare(&on, "T", "   ").unwrap_err(),
            "通知内容为空"
        );

        // 测试通知正文留空 → 默认文案；非空原样（去空白）
        assert_eq!(notify_test_text(""), "这是一条 FlowLens 测试通知");
        assert_eq!(notify_test_text("   "), "这是一条 FlowLens 测试通知");
        assert_eq!(notify_test_text(" FlowLens 测试通知 "), "FlowLens 测试通知");
    }

    /// 接线检查（复评 P2-5：源码断言只留「前端契约命令确实注册进 invoke_handler」这一层）。
    /// 锁的是契约名，不锁函数签名原文 / 内部实现写法——那些改由行为测试与真机 e2e 兜。
    ///
    /// 覆盖：通知 4 条（FlowLens-17）、任务轻操作 task_action（FlowLens-21）、
    /// 画布连线 task_link / task_unlink（FlowLens-23）、托盘标题 set_tray_title（FlowLens-20）、
    /// AI 摘要 ai_summary（FlowLens-25）。
    #[test]
    fn invoke_handler_registers_frontend_contract_commands() {
        let src = include_str!("lib.rs");
        let h = &src[src
            .find("generate_handler!")
            .expect("应有 generate_handler!")..];
        let h = &h[..h.find("])").unwrap_or(h.len())];
        let list = &h[h.find('[').unwrap_or(0) + 1..];
        let names: Vec<&str> = list
            .split(',')
            .map(|x| x.trim())
            .filter(|x| !x.is_empty())
            .collect();
        let required = [
            "notify_get",
            "notify_set",
            "notify_test",
            "notify_send",
            "task_action",
            "task_link",
            "task_unlink",
            "set_tray_title",
            "ai_summary",
        ];
        for name in required {
            assert!(
                names.contains(&name),
                "invoke_handler 缺 {name}（前端 invoke 会直接报错）"
            );
        }
        /* 模块声明也是接线：少了 pub mod 就编译不过，这里防的是被误删后手工补丁 */
        for m in [
            "pub mod task_action;",
            "pub mod task_link;",
            "pub mod ai_brief;",
        ] {
            assert!(src.contains(m), "缺少模块声明 {m}");
        }
    }

    /// 本机写守卫（task_action / task_link / ai_summary 共用的语义）：
    /// 本机放行、远程统一拒；guard 文案随调用点前缀变化，但拒绝结论一致。
    #[test]
    fn local_write_guards_reject_remote_mode() {
        use super::{local_write_guard, require_local_settings, settings::Settings};
        let mut s = Settings::default();
        assert!(local_write_guard(&s).is_ok());
        assert!(require_local_settings(&s, "AI 周报摘要").is_ok());

        s.mode = "remote".to_string();
        assert_eq!(local_write_guard(&s).unwrap_err(), "仅本机模式支持写入");
        let e = require_local_settings(&s, "AI 周报摘要").unwrap_err();
        assert_eq!(e, "远程模式下不支持AI 周报摘要（仅本机模式可用）");
    }

    /// 托盘常驻菜单三项文案（UI 文案接线，改文案时要连带确认托盘菜单）。
    #[test]
    fn tray_menu_labels_stay_present() {
        let src = include_str!("lib.rs");
        for label in ["显示主窗口", "显示/隐藏灵动岛", "退出"] {
            assert!(src.contains(label), "托盘菜单缺「{label}」");
        }
        assert!(
            src.contains("TrayIconBuilder::with_id(TRAY_ID)"),
            "应创建 main-tray 托盘"
        );
    }
}

#[cfg(test)]
mod window_guard_tests {
    use super::{main_window_allowed, require_main_label};

    #[test]
    fn only_main_label_is_allowed_to_write() {
        // 主窗口 label = "main"：放行
        assert!(main_window_allowed("main"));
        assert!(require_main_label("main", "新建任务").is_ok());

        // 独立窗口（win-*）、灵动岛（island）与其它标签：一律拒绝，文案带动作名且提示回主窗口
        for label in [
            "win-dev-p_1-1730000000000",
            "win-x-all-1",
            "island",
            "",
            "MAIN",
        ] {
            assert!(!main_window_allowed(label), "{label} 不应放行写入");
            let e = require_main_label(label, "新建任务").unwrap_err();
            assert_eq!(
                e, "独立窗口只读：不支持新建任务（请回主窗口操作）",
                "label={label}"
            );
        }
        // 不同命令的错误文案保留各自动作名，便于前端原样展示
        let e = require_main_label("win-dev-all-1", "建立依赖").unwrap_err();
        assert!(e.contains("建立依赖"), "{e}");
    }

    /// 接线：8 个 Hermes 写命令都必须先调用 require_main_window。
    /// 即使前端被绕过（隐藏入口失效 / 手工 invoke），非 main 窗口也会被后端拒绝。
    #[test]
    fn hermes_write_commands_require_main_window() {
        let src = include_str!("lib.rs");
        let commands = [
            "fn create_task(",
            "fn create_board(",
            "fn ensure_project(",
            "fn create_project(",
            "async fn agent_create_task(",
            "fn task_action(",
            "fn task_link(",
            "fn task_unlink(",
        ];
        for sig in commands {
            let start = src.find(sig).unwrap_or_else(|| panic!("缺少命令 {sig}"));
            let rest = &src[start + sig.len()..];
            let end = rest.find("\n}").map(|i| i + 2).unwrap_or(rest.len());
            let body = &src[start..start + sig.len() + end];
            assert!(
                body.contains("require_main_window(&window,"),
                "{sig} 未调用 require_main_window 窗口守卫"
            );
        }
    }
}

#[cfg(test)]
mod build_info_tests {
    use super::{app_version, fmt_utc};

    #[test]
    fn fmt_utc_matches_unix_epoch() {
        assert_eq!(fmt_utc(0), "1970-01-01 00:00:00");
        assert_eq!(fmt_utc(1_700_000_000), "2023-11-14 22:13:20");
        // 负数（异常输入）按 0 处理，不 panic 也不出乱码日期
        assert_eq!(fmt_utc(-5), "1970-01-01 00:00:00");
    }

    #[test]
    fn app_version_carries_build_identity() {
        let v = app_version();
        assert!(!v.version.is_empty());
        assert!(!v.sha.is_empty(), "git sha 未注入");
        assert!(!v.build_no.is_empty(), "构建号未注入");
        assert_eq!(v.built_at.len(), 19, "{}", v.built_at);
        assert!(v.built_at_epoch > 0, "构建时间未注入");
    }
}
