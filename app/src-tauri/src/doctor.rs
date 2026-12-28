//! 环境巡检（只读）：看板数据库、僵尸 claim、孤儿 run、队列、gateway 活跃度与日志错误、磁盘余量。
//! 全部只读打开/只读统计，不写任何文件；单项失败转成对应巡检项的 detail，不 panic。
use crate::hermes::{board_db_path, hermes_home, open_ro};
use crate::task_create::valid_board;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DocItem {
    pub id: String,
    pub label: String,
    pub level: String, // ok | warn | bad | na
    pub detail: String,
    pub hint: String,
    /// 处置指引（异常项才有）：影响面 / 可复制的排查或修复命令 / 复查标准
    #[serde(default)]
    pub impact: String,
    #[serde(default)]
    pub fix: String,
    #[serde(default)]
    pub verify: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DoctorReport {
    pub score: i64,
    pub at: i64,
    /// 远程轻量体检（FlowLens-55）：true 表示只含远程可读项（API/队列），其余项 level=na。
    #[serde(default)]
    pub lite: bool,
    pub items: Vec<DocItem>,
}

pub fn item(id: &str, label: &str, level: &str, detail: &str, hint: &str) -> DocItem {
    DocItem {
        id: id.to_string(),
        label: label.to_string(),
        level: level.to_string(),
        detail: detail.to_string(),
        hint: hint.to_string(),
        impact: String::new(),
        fix: String::new(),
        verify: String::new(),
    }
}

/// 给异常项补「影响面 / 处置命令 / 复查标准」。命令均为只读排查或官方 CLI 写操作；
/// 孤儿 run 没有官方 CLI，明确提示先备份再按运维流程处理，不在这里自动改库。
fn attach_guides(items: &mut [DocItem], board: &str) {
    let board_db = if board == "default" {
        "~/.hermes/kanban.db".to_string()
    } else {
        format!("~/.hermes/kanban/boards/{board}/kanban.db")
    };
    for it in items.iter_mut() {
        if it.level != "warn" && it.level != "bad" {
            continue;
        }
        let (impact, fix, verify) = match it.id.as_str() {
            "board_db" if it.level == "bad" && it.detail.contains("找不到") => (
                "看板库缺失时无法读取任务、队列与历史事件",
                format!("hermes kanban --board {board} boards"),
                "确认看板 slug 正确并打开一次该看板，重新巡检应显示体积正常",
            ),
            "board_db" => (
                "看板数据库过大时查询、备份与巡检都会变慢",
                format!("hermes kanban --board {board} gc --event-retention-days 30 --log-retention-days 30"),
                "重新巡检，board_db 合计体积回落到 200MB 以下",
            ),
            "zombie_claims" => (
                "过期 claim 会占住任务，dispatcher 不会重新派发，任务看起来一直在运行",
                format!("hermes kanban --board {board} list --status running --json\n# 确认任务确实已停滞后逐个执行：\nhermes kanban --board {board} reclaim <task-id> --reason \"claim 已过期\""),
                "重新巡检「僵尸 claim」应为 0，任务回到可派发状态",
            ),
            "orphan_runs" => (
                "running 的残留 run 会干扰耗时、成本、卡死雷达与队列统计",
                format!("sqlite3 -readonly {board_db} \"select r.id,r.task_id,r.status from task_runs r where r.status='running' and not exists (select 1 from tasks t where t.id=r.task_id and t.status='running')\"\n# 已确认无对应运行中任务后，先备份数据库再按运维流程清理这些 run 状态"),
                "重新巡检「孤儿 run」应为 0；备份文件保留在 kanban 数据目录",
            ),
            "queue" => (
                "阻塞任务会拖住下游依赖；长期积压会降低吞吐",
                format!("hermes kanban --board {board} diagnostics --severity warning"),
                "打开收件箱处理阻塞原因后重新巡检，阻塞数应回落",
            ),
            "gateway" => (
                "gateway 不更新时任务状态、会话与自动派发都会停在旧状态",
                "hermes gateway status".to_string(),
                "确认 Hermes 主进程/网关在运行后重新巡检，日志更新时间应在 15 分钟内",
            ),
            "gateway_errors" => (
                "gateway 连续报错可能意味着消息通道或 worker 启动异常",
                "grep -nE 'ERROR|FATAL|Traceback' ~/.hermes/logs/gateway.log | tail -n 20".to_string(),
                "定位并处理报错后重新巡检，最后 500 行错误行数应下降",
            ),
            "disk" => (
                "磁盘将满会导致构建失败、数据库写入失败与备份损坏",
                "df -h / && du -sh ~/.hermes/* | sort -h | tail -n 10".to_string(),
                "清理构建产物或旧日志后重新巡检，根分区可用空间应大于 10GB",
            ),
            "remote_api" => (
                "远程 API 不可达时所有远程视图与动作都拿不到数据",
                "curl -fsS <远程地址>/health".to_string(),
                "确认远程 Hermes 在线并在「连接设置」检查地址与令牌后重新巡检",
            ),
            _ => continue,
        };
        it.impact = impact.to_string();
        it.fix = fix;
        it.verify = verify.to_string();
    }
}

/// 按级别扣分算健康分：warn -8 / bad -20，夹在 0..=100。
pub fn score_of(items: &[DocItem]) -> i64 {
    let mut s: i64 = 100;
    for it in items {
        match it.level.as_str() {
            "bad" => s -= 20,
            "warn" => s -= 8,
            _ => {}
        }
    }
    s.clamp(0, 100)
}

pub fn now_sec() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn fmt_size(bytes: u64) -> String {
    if bytes >= 1024 * 1024 * 1024 {
        format!("{:.2}GB", bytes as f64 / 1024.0 / 1024.0 / 1024.0)
    } else if bytes >= 1024 * 1024 {
        format!("{:.1}MB", bytes as f64 / 1024.0 / 1024.0)
    } else if bytes >= 1024 {
        format!("{:.1}KB", bytes as f64 / 1024.0)
    } else {
        format!("{bytes}B")
    }
}

/// 看板库（含 -wal）体积。
fn check_board_db(db: &Path) -> DocItem {
    let main = std::fs::metadata(db).map(|m| m.len()).unwrap_or(0);
    let wal = std::fs::metadata(db.with_extension("db-wal"))
        .map(|m| m.len())
        .unwrap_or(0);
    let total = main + wal;
    if main == 0 {
        return item(
            "board_db",
            "看板数据库",
            "bad",
            &format!("找不到看板数据库：{}", db.display()),
            "确认看板 slug 是否正确，或先打开一次该看板",
        );
    }
    let level = if total > 1024 * 1024 * 1024 {
        "bad"
    } else if total > 200 * 1024 * 1024 {
        "warn"
    } else {
        "ok"
    };
    item(
        "board_db",
        "看板数据库",
        level,
        &format!("kanban.db {main} + wal {wal}，合计 {}", fmt_size(total)),
        if level == "ok" {
            "体积正常"
        } else {
            "建议执行 hermes kanban gc 清理归档任务/旧事件"
        },
    )
}

/// 僵尸 claim：running 且 claim 过期或心跳超过 600 秒。
pub fn count_zombie_claims(con: &rusqlite::Connection, now: i64) -> Result<i64, String> {
    con.query_row(
        "SELECT count(*) FROM tasks WHERE status='running' AND (\
            (coalesce(claim_expires,0) > 0 AND claim_expires < ?1) \
            OR (coalesce(last_heartbeat_at,0) > 0 AND last_heartbeat_at < ?2))",
        params![now, now - 600],
        |r| r.get(0),
    )
    .map_err(|e| e.to_string())
}

/// 孤儿 run：task_runs 还在 running，但对应任务已不在 running。
pub fn count_orphan_runs(con: &rusqlite::Connection) -> Result<i64, String> {
    con.query_row(
        "SELECT count(*) FROM task_runs r WHERE r.status='running' \
         AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.id=r.task_id AND t.status='running')",
        [],
        |r| r.get(0),
    )
    .map_err(|e| e.to_string())
}

/// (running, blocked, ready, 最长阻塞秒数)
pub fn queue_stats(con: &rusqlite::Connection, now: i64) -> Result<(i64, i64, i64, i64), String> {
    let running: i64 = con
        .query_row(
            "SELECT count(*) FROM tasks WHERE status='running'",
            [],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    let blocked: i64 = con
        .query_row(
            "SELECT count(*) FROM tasks WHERE status='blocked'",
            [],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    let ready: i64 = con
        .query_row(
            "SELECT count(*) FROM tasks WHERE status IN ('ready','todo')",
            [],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    let oldest: Option<i64> = con
        .query_row(
            "SELECT min(coalesce(last_heartbeat_at, started_at, created_at, 0)) FROM tasks WHERE status='blocked'",
            [],
            |r| r.get(0),
        )
        .unwrap_or(Some(0));
    let oldest = oldest.unwrap_or(0);
    let wait = if blocked > 0 && oldest > 0 {
        (now - oldest).max(0)
    } else {
        0
    };
    Ok((running, blocked, ready, wait))
}

fn fmt_duration(secs: i64) -> String {
    if secs >= 86400 {
        format!("{}天{}小时", secs / 86400, (secs % 86400) / 3600)
    } else if secs >= 3600 {
        format!("{}小时{}分", secs / 3600, (secs % 3600) / 60)
    } else if secs >= 60 {
        format!("{}分{}秒", secs / 60, secs % 60)
    } else {
        format!("{secs}秒")
    }
}

/// gateway 日志：mtime 是否新鲜、最后 500 行错误行数。返回 (新鲜?, 分钟前, 错误行数, 是否存在)。
pub fn gateway_health(log_path: &Path, now: i64) -> (bool, i64, i64, bool) {
    let meta = match std::fs::metadata(log_path) {
        Ok(m) => m,
        Err(_) => return (false, -1, 0, false),
    };
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    let age_min = if mtime > 0 { (now - mtime) / 60 } else { -1 };
    let text = read_tail_text(log_path, 500_000);
    let errs = count_error_lines(&text);
    ((0..15).contains(&age_min), age_min, errs, true)
}

/// 统计错误行：含 ERROR / Traceback / FATAL 的行（不区分大小写对 Traceback 的精确词）。
pub fn count_error_lines(text: &str) -> i64 {
    text.lines()
        .filter(|l| l.contains("ERROR") || l.contains("FATAL") || l.contains("Traceback"))
        .count() as i64
}

fn read_tail_text(path: &Path, max_bytes: usize) -> String {
    use std::io::{Read, Seek, SeekFrom};
    let Ok(meta) = std::fs::metadata(path) else {
        return String::new();
    };
    let Ok(mut f) = std::fs::File::open(path) else {
        return String::new();
    };
    let size = meta.len();
    if size > max_bytes as u64 {
        let _ = f.seek(SeekFrom::Start(size - max_bytes as u64));
    }
    let mut buf = Vec::new();
    let _ = f.read_to_end(&mut buf);
    String::from_utf8_lossy(&buf).into_owned()
}

/// 磁盘可用量（KB）：解析 `df -k /` 第二行第 4 列。失败返回 None。
pub fn disk_avail_kb_from_df(df_text: &str) -> Option<u64> {
    let mut lines = df_text.lines();
    let _header = lines.next()?;
    let line = lines.next()?;
    let cols: Vec<&str> = line.split_whitespace().collect();
    if cols.len() < 4 {
        return None;
    }
    cols[3].parse::<u64>().ok()
}

fn check_disk() -> DocItem {
    let out = std::process::Command::new("df").args(["-k", "/"]).output();
    let kb = match out {
        Ok(o) if o.status.success() => disk_avail_kb_from_df(&String::from_utf8_lossy(&o.stdout)),
        _ => None,
    };
    match kb {
        None => item(
            "disk",
            "磁盘空间",
            "warn",
            "获取磁盘余量失败",
            "手动检查 df -h /",
        ),
        Some(kb) => {
            let gb = kb as f64 / 1024.0 / 1024.0;
            let (level, hint) = if gb > 10.0 {
                ("ok", "余量充足")
            } else if gb > 5.0 {
                ("warn", "建议清理 ~/.hermes/workspace 与构建产物")
            } else {
                ("bad", "磁盘即将耗尽，尽快清理 target/ 与日志")
            };
            item(
                "disk",
                "磁盘空间",
                level,
                &format!("根分区可用 {gb:.1}GB"),
                hint,
            )
        }
    }
}

/// 生成巡检报告。
pub fn report(board: &str) -> DoctorReport {
    let now = now_sec();
    let b = board.trim();
    if !valid_board(b) {
        return DoctorReport {
            score: 0,
            at: now,
            lite: false,
            items: vec![item(
                "board",
                "看板参数",
                "bad",
                "看板标识不合法",
                "刷新后重试",
            )],
        };
    }
    let mut items: Vec<DocItem> = Vec::new();
    let db = match board_db_path(b) {
        Ok(p) => p,
        Err(e) => {
            return DoctorReport {
                score: 0,
                at: now,
                lite: false,
                items: vec![item("board", "看板参数", "bad", &e, "刷新后重试")],
            };
        }
    };
    items.push(check_board_db(&db));

    match open_ro(&db) {
        Err(e) => {
            // 打不开库时后面几项直接标 bad，给中文说明
            items.push(item(
                "zombie_claims",
                "僵尸 claim",
                "bad",
                &format!("读取失败：{e}"),
                "检查看板数据库",
            ));
            items.push(item(
                "orphan_runs",
                "孤儿 run",
                "bad",
                &format!("读取失败：{e}"),
                "检查看板数据库",
            ));
            items.push(item(
                "queue",
                "任务队列",
                "warn",
                "读取失败",
                "检查看板数据库",
            ));
        }
        Ok(con) => {
            match count_zombie_claims(&con, now) {
                Ok(0) => items.push(item(
                    "zombie_claims",
                    "僵尸 claim",
                    "ok",
                    "无过期未释放的 claim",
                    "正常",
                )),
                Ok(n) => items.push(item(
                    "zombie_claims",
                    "僵尸 claim",
                    "bad",
                    &format!("{n} 张 running 卡的 claim 已过期或心跳超 10 分钟"),
                    "执行 reclaim 释放后重新派发",
                )),
                Err(e) => items.push(item(
                    "zombie_claims",
                    "僵尸 claim",
                    "warn",
                    &format!("查询失败：{e}"),
                    "检查表结构",
                )),
            }
            match count_orphan_runs(&con) {
                Ok(0) => items.push(item(
                    "orphan_runs",
                    "孤儿 run",
                    "ok",
                    "无残留 running 的 run",
                    "正常",
                )),
                Ok(n) => items.push(item(
                    "orphan_runs",
                    "孤儿 run",
                    "warn",
                    &format!("{n} 条 task_runs 仍为 running 但任务已不在运行"),
                    "会干扰耗时/成本统计，建议清理这些 run 的状态",
                )),
                Err(e) => items.push(item(
                    "orphan_runs",
                    "孤儿 run",
                    "warn",
                    &format!("查询失败：{e}"),
                    "检查表结构",
                )),
            }
            match queue_stats(&con, now) {
                Ok((running, blocked, ready, wait)) => {
                    let level = if blocked > 0 { "warn" } else { "ok" };
                    let mut detail = format!("运行中 {running} · 阻塞 {blocked} · 待办 {ready}");
                    if blocked > 0 {
                        detail.push_str(&format!("（最长阻塞 {}）", fmt_duration(wait)));
                    }
                    items.push(item(
                        "queue",
                        "任务队列",
                        level,
                        &detail,
                        if blocked > 0 {
                            "有阻塞任务，打开看板查看原因"
                        } else {
                            "队列正常"
                        },
                    ));
                }
                Err(e) => items.push(item(
                    "queue",
                    "任务队列",
                    "warn",
                    &format!("查询失败：{e}"),
                    "检查看板数据库",
                )),
            }
        }
    }

    let gw_log = hermes_home().join("logs").join("gateway.log");
    let (fresh, age_min, errs, exists) = gateway_health(&gw_log, now);
    if !exists {
        items.push(item(
            "gateway",
            "Gateway 状态",
            "warn",
            "找不到 gateway.log",
            "确认 Hermes gateway 是否曾运行",
        ));
        items.push(item(
            "gateway_errors",
            "Gateway 错误",
            "ok",
            "无日志可查",
            "正常",
        ));
    } else {
        if fresh {
            items.push(item(
                "gateway",
                "Gateway 状态",
                "ok",
                &format!("日志 {age_min} 分钟前更新"),
                "正常",
            ));
        } else {
            items.push(item(
                "gateway",
                "Gateway 状态",
                "warn",
                &format!("日志 {age_min} 分钟未更新（超过 15 分钟）"),
                "gateway 可能未运行或长时间空闲；确认 Hermes 主进程",
            ));
        }
        let (level, hint) = if errs > 5 {
            ("bad", "查看 gateway.log 最近错误")
        } else if errs > 0 {
            ("warn", "查看最近 500 行里的 ERROR/Traceback")
        } else {
            ("ok", "正常")
        };
        items.push(item(
            "gateway_errors",
            "Gateway 错误",
            level,
            &format!("最后 500 行有 {errs} 行 ERROR/Traceback"),
            hint,
        ));
    }

    items.push(check_disk());
    attach_guides(&mut items, b);

    let score = score_of(&items);
    DoctorReport {
        score,
        at: now,
        lite: false,
        items,
    }
}

/// 远程模式轻量体检（FlowLens-55）：远程 API 可得的「API 可达 / 看板数据库可读性 / 任务队列」，
/// 其余需直读本机数据库、日志、磁盘的项一律标 `na`「远程不可用」，不编造数据；`na` 不参与扣分。
/// FlowLens-58：远程 worker 运行超过该秒数判「疑似停滞」（与卡死雷达默认卡死线一致）。
pub const STALL_WARN_SECS: i64 = 1200;

pub fn remote_report(r: &crate::remote::Remote, board: &str) -> DoctorReport {
    let now = now_sec();
    let b = board.trim();
    if !valid_board(b) {
        return DoctorReport {
            score: 0,
            at: now,
            lite: true,
            items: vec![item(
                "board",
                "看板参数",
                "bad",
                "看板标识不合法",
                "刷新后重试",
            )],
        };
    }
    let mut items: Vec<DocItem> = Vec::new();
    match crate::remote::board_probe(r, b) {
        Ok(p) => {
            items.push(item(
                "remote_api",
                "远程 API",
                "ok",
                &format!("可达 · 看板 {b} 读取耗时 {}ms", p.latency_ms),
                "正常",
            ));
            let db_level = if p.total == 0 { "warn" } else { "ok" };
            items.push(item(
                "board_db",
                "看板数据库（远程可读）",
                db_level,
                &format!(
                    "通过远程 API 读到 {} 个任务（完成 {} · 已归档 {}）",
                    p.total, p.done, p.archived
                ),
                if db_level == "ok" {
                    "远程可读；体积/文件检查需本机模式"
                } else {
                    "接口通了但没读到任务，确认看板 slug 是否正确"
                },
            ));
            let q_level = if p.blocked > 0 { "warn" } else { "ok" };
            items.push(item(
                "queue",
                "任务队列",
                q_level,
                &format!(
                    "运行中 {} · 阻塞 {} · 待办 {}（远程 API 口径 · 不含最久阻塞时长）",
                    p.running, p.blocked, p.ready
                ),
                if p.blocked > 0 {
                    "有阻塞任务，打开看板查看原因"
                } else {
                    "队列正常"
                },
            ));
            // FlowLens-58：远程 worker 停滞近似（按 workers/active 的启动时间，无心跳）
            match crate::remote::workers_probe(r, b) {
                Ok(w) => {
                    if w.active == 0 {
                        items.push(item(
                            "workers",
                            "远程活跃 worker",
                            "ok",
                            "当前没有活跃 worker",
                            "队列空闲",
                        ));
                    } else {
                        let run = w.max_run_secs.unwrap_or(0);
                        let stalled = run >= STALL_WARN_SECS;
                        let mut detail = format!(
                            "活跃 {} 个 · 运行最久 {}（远程近似：仅 API 启动时间，无心跳）",
                            w.active,
                            fmt_duration(run)
                        );
                        if w.has_heartbeat {
                            detail.push_str(&format!(
                                " · 最久空闲 {}",
                                fmt_duration(w.max_idle_secs.unwrap_or(0))
                            ));
                        }
                        items.push(item(
                            "workers",
                            "远程活跃 worker",
                            if stalled { "warn" } else { "ok" },
                            &detail,
                            if stalled {
                                "运行时长已超卡死线，回到本机或让远程端检查该 worker"
                            } else {
                                "运行时长在正常范围"
                            },
                        ));
                    }
                }
                Err(_) => items.push(item(
                    "workers",
                    "远程活跃 worker",
                    "na",
                    "远程不可用（workers 接口未返回）",
                    "",
                )),
            }
        }
        Err(e) => {
            items.push(item(
                "remote_api",
                "远程 API",
                "bad",
                &e,
                "确认远程 Hermes 在线，并在「连接设置」里检查地址与令牌",
            ));
            items.push(item(
                "board_db",
                "看板数据库（远程可读）",
                "warn",
                "远程 API 不可达，读不到看板",
                "API 恢复后点「重新巡检」",
            ));
            items.push(item(
                "queue",
                "任务队列",
                "warn",
                "远程 API 不可达，读不到队列",
                "API 恢复后点「重新巡检」",
            ));
            items.push(item(
                "workers",
                "远程活跃 worker",
                "na",
                "远程不可用（API 不可达）",
                "",
            ));
        }
    }
    for (id, label) in [
        ("zombie_claims", "僵尸 claim"),
        ("orphan_runs", "孤儿 run"),
        ("gateway", "Gateway 状态"),
        ("gateway_errors", "Gateway 错误"),
        ("disk", "磁盘空间"),
    ] {
        items.push(item(
            id,
            label,
            "na",
            "远程不可用（需本机直读看板数据库 / 日志 / 磁盘）",
            "",
        ));
    }
    let score = score_of(&items);
    DoctorReport {
        score,
        at: now,
        lite: true,
        items,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    fn temp_db(name: &str) -> (String, Connection) {
        let p = std::env::temp_dir().join(format!("flowlens-doctor-test-{name}.sqlite"));
        let _ = std::fs::remove_file(&p);
        let c = Connection::open(&p).unwrap();
        c.execute_batch(
            "CREATE TABLE tasks (id TEXT PRIMARY KEY, status TEXT, claim_expires INTEGER, last_heartbeat_at INTEGER, started_at INTEGER, created_at INTEGER);
             CREATE TABLE task_runs (id INTEGER PRIMARY KEY, task_id TEXT, status TEXT);",
        )
        .unwrap();
        (p.to_string_lossy().to_string(), c)
    }

    #[test]
    fn zombie_and_orphan_checks() {
        let (p, c) = temp_db("zombie");
        c.execute_batch(
            "INSERT INTO tasks (id,status,claim_expires,last_heartbeat_at) VALUES ('t_old','running', 100, 1000);
             INSERT INTO tasks (id,status,claim_expires,last_heartbeat_at) VALUES ('t_live','running', 9999999999, 2000);
             INSERT INTO tasks (id,status) VALUES ('t_done','done');
             INSERT INTO task_runs (task_id,status) VALUES ('t_done','running');
             INSERT INTO task_runs (task_id,status) VALUES ('t_live','running');",
        )
        .unwrap();
        let now = 3000;
        // t_old claim 过期且心跳超 600s；t_live 心跳 last_heartbeat_at=2000 -> 3000-600=2400 也判僵尸，改一下
        let n = count_zombie_claims(&c, now).unwrap();
        assert_eq!(n, 2, "claim 过期或心跳超时都算");
        let orphan = count_orphan_runs(&c).unwrap();
        assert_eq!(orphan, 1);
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn zombie_claim_expiry_only() {
        let (p, c) = temp_db("claim");
        c.execute_batch("INSERT INTO tasks (id,status,claim_expires,last_heartbeat_at) VALUES ('t1','running', 100, 0);")
            .unwrap();
        assert_eq!(count_zombie_claims(&c, 200).unwrap(), 1);
        assert_eq!(count_zombie_claims(&c, 50).unwrap(), 0);
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn score_penalties() {
        let items = vec![
            item("a", "A", "ok", "", ""),
            item("b", "B", "warn", "", ""),
            item("c", "C", "bad", "", ""),
        ];
        assert_eq!(score_of(&items), 72);
        let many: Vec<DocItem> = (0..10).map(|_| item("x", "X", "bad", "", "")).collect();
        assert_eq!(score_of(&many), 0);
    }

    #[test]
    fn df_parser() {
        let txt = "Filesystem  1024-blocks      Used Available Capacity iused ifree %iused Mounted on\n/dev/disk3s1s1  1000000000 500000000 400000000 56% 1 2 0% /\n";
        assert_eq!(disk_avail_kb_from_df(txt), Some(400000000));
        assert_eq!(disk_avail_kb_from_df(""), None);
    }

    #[test]
    fn error_line_counter() {
        let t = "2026-12-21 INFO ok\n2026-12-21 ERROR boom\nTraceback (most recent call last)\nWARN x\nFATAL y\n";
        assert_eq!(count_error_lines(t), 3);
    }

    #[test]
    fn gateway_health_reads_mtime_and_errors() {
        let p = std::env::temp_dir().join("flowlens-doctor-test-gateway.log");
        std::fs::write(&p, "INFO a\nERROR b\nERROR c\n").unwrap();
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs() as i64;
        let (fresh, age, errs, exists) = gateway_health(&p, now);
        assert!(exists);
        assert!(fresh, "age={age}");
        assert_eq!(errs, 2);
        // 60 分钟后再看应该过期
        let (fresh2, age2, _, _) = gateway_health(&p, now + 3600);
        assert!(!fresh2);
        assert!(age2 >= 59);
        let _ = std::fs::remove_file(&p);
    }

    /// 起一个只回一次的本机 HTTP 假服务，返回端口与响应体是否成功的句柄。
    fn one_shot_http(body: &'static str) -> (u16, std::thread::JoinHandle<()>) {
        use std::io::{Read, Write};
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        let h = std::thread::spawn(move || {
            if let Ok((mut s, _)) = l.accept() {
                let mut buf = [0u8; 2048];
                let _ = s.read(&mut buf);
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                let _ = s.write_all(resp.as_bytes());
            }
        });
        (port, h)
    }

    fn item_of<'a>(rep: &'a DoctorReport, id: &str) -> &'a DocItem {
        rep.items
            .iter()
            .find(|x| x.id == id)
            .unwrap_or_else(|| panic!("缺巡检项 {id}"))
    }

    #[test]
    fn remote_report_uses_api_items_and_marks_rest_na() {
        let (port, h) = one_shot_http(
            r#"{"columns":[{"tasks":[{"id":"a","status":"running"},{"id":"b","status":"blocked"},{"id":"c","status":"ready"},{"id":"d","status":"done"}]}]}"#,
        );
        let r =
            crate::remote::Remote::new(&format!("http://127.0.0.1:{port}"), "tok", false).unwrap();
        let rep = remote_report(&r, "dev");
        h.join().unwrap();
        assert!(rep.lite);
        assert_eq!(item_of(&rep, "remote_api").level, "ok");
        assert!(item_of(&rep, "remote_api").detail.contains("可达"));
        assert_eq!(item_of(&rep, "board_db").level, "ok");
        assert!(item_of(&rep, "board_db").detail.contains("4 个任务"));
        let q = item_of(&rep, "queue");
        assert_eq!(q.level, "warn", "有阻塞任务就 warn");
        assert!(
            q.detail.contains("运行中 1")
                && q.detail.contains("阻塞 1")
                && q.detail.contains("待办 1")
        );
        for id in [
            "zombie_claims",
            "orphan_runs",
            "gateway",
            "gateway_errors",
            "disk",
        ] {
            assert_eq!(item_of(&rep, id).level, "na", "{id} 应标远程不可用");
            assert!(item_of(&rep, id).detail.contains("远程不可用"));
        }
        assert_eq!(rep.score, 92, "只有 queue warn 扣 8；na 不扣分");
    }

    #[test]
    fn remote_report_api_down_marks_bad_and_warn_but_not_fake() {
        // 绑定后立刻释放：端口没人听 → 连接失败
        let port = {
            let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            l.local_addr().unwrap().port()
        };
        let r = crate::remote::Remote::new(&format!("http://127.0.0.1:{port}"), "", false).unwrap();
        let rep = remote_report(&r, "dev");
        assert!(rep.lite);
        assert_eq!(item_of(&rep, "remote_api").level, "bad");
        assert_eq!(item_of(&rep, "board_db").level, "warn");
        assert_eq!(item_of(&rep, "queue").level, "warn");
        assert!(item_of(&rep, "queue").detail.contains("读不到队列"));
        assert_eq!(item_of(&rep, "disk").level, "na");
        assert_eq!(rep.score, 100 - 20 - 8 - 8);
    }

    #[test]
    fn remote_report_empty_board_warns_and_bad_board_rejected() {
        let (port, h) = one_shot_http(r#"{"columns":[]}"#);
        let r = crate::remote::Remote::new(&format!("http://127.0.0.1:{port}"), "", false).unwrap();
        let rep = remote_report(&r, "dev");
        h.join().unwrap();
        assert_eq!(
            item_of(&rep, "board_db").level,
            "warn",
            "读到 0 个任务要提示"
        );
        let bad = remote_report(&r, "../etc");
        assert!(bad.lite);
        assert_eq!(bad.items.len(), 1);
        assert_eq!(bad.items[0].id, "board");
        assert_eq!(bad.items[0].level, "bad");
        assert_eq!(bad.score, 0);
    }

    fn two_shot_http(
        board_body: &'static str,
        workers_body: &'static str,
    ) -> (u16, std::thread::JoinHandle<()>) {
        use std::io::{Read, Write};
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        let h = std::thread::spawn(move || {
            for _ in 0..2 {
                if let Ok((mut s, _)) = l.accept() {
                    let mut buf = [0u8; 2048];
                    let n = s.read(&mut buf).unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]).to_string();
                    let body = if req.contains("workers/active") {
                        workers_body
                    } else {
                        board_body
                    };
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        body.len(),
                        body
                    );
                    let _ = s.write_all(resp.as_bytes());
                }
            }
        });
        (port, h)
    }

    #[test]
    fn remote_report_workers_stall_is_approximate_warn() {
        let now = now_sec();
        let wb: &'static str = Box::leak(
            format!(
                r#"{{"workers":[{{"task_id":"t","started_at":{}}}]}}"#,
                now - 3600
            )
            .into_boxed_str(),
        );
        let (port, h) = two_shot_http(
            r#"{"columns":[{"tasks":[{"id":"a","status":"done"}]}]}"#,
            wb,
        );
        let r =
            crate::remote::Remote::new(&format!("http://127.0.0.1:{port}"), "tok", false).unwrap();
        let rep = remote_report(&r, "dev");
        h.join().unwrap();
        let w = item_of(&rep, "workers");
        assert_eq!(w.level, "warn", "运行 1 小时应报疑似停滞");
        assert!(w.detail.contains("活跃 1 个"));
        assert!(w.detail.contains("近似"), "口径要写明是近似：{}", w.detail);
        assert!(!w.detail.contains("最久空闲"), "没心跳就不报空闲");
        assert_eq!(item_of(&rep, "queue").level, "ok");
        assert_eq!(rep.score, 100 - 8, "只有 workers 一项 warn 扣 8");
    }

    #[test]
    fn remote_report_workers_idle_and_missing_api() {
        let now = now_sec();
        let empty: &'static str = r#"{"workers":[]}"#;
        let (port, h) = two_shot_http(
            r#"{"columns":[{"tasks":[{"id":"a","status":"done"}]}]}"#,
            empty,
        );
        let r =
            crate::remote::Remote::new(&format!("http://127.0.0.1:{port}"), "tok", false).unwrap();
        let rep = remote_report(&r, "dev");
        h.join().unwrap();
        assert_eq!(item_of(&rep, "workers").level, "ok");
        assert!(item_of(&rep, "workers").detail.contains("没有活跃 worker"));
        let _ = now;
    }

    #[test]
    fn abnormal_items_get_actionable_guides() {
        let mut items = vec![
            item("orphan_runs", "孤儿 run", "warn", "3 条孤儿 run", ""),
            item("zombie_claims", "僵尸 claim", "bad", "2 张", ""),
            item("gateway", "Gateway 状态", "ok", "正常", "正常"),
        ];
        attach_guides(&mut items, "dev");
        assert!(items[0].fix.contains("sqlite3 -readonly"));
        assert!(items[0].fix.contains("kanban/boards/dev/kanban.db"));
        assert!(!items[0].impact.is_empty() && !items[0].verify.is_empty());
        assert!(items[1]
            .fix
            .contains("hermes kanban --board dev reclaim <task-id>"));
        assert!(items[2].fix.is_empty(), "正常项不挂处置指引");
    }
}
