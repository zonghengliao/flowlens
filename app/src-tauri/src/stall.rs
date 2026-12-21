//! 卡死雷达（FlowLens-44，只读）：运行中任务的心跳 / 事件 / 日志 / worker 进程活跃度巡检。
//! 判据全部来自只读数据：task_events（含 heartbeat）、tasks.last_heartbeat_at、日志文件 mtime、
//! worker_pid 是否存活（`/bin/kill -0`）以及「当前 run 是否已结束」的孤儿判断。
//! 只读打开看板库，不写任何文件，不杀进程。
use crate::hermes::{board_db_path, open_ro};
use crate::task_create::valid_board;
use crate::tasklog::{log_dir, valid_task_id};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

/// 默认阈值：超过 10 分钟没有任何事件 / 心跳 → slow；超过 20 分钟且日志也无增长 → stalled。
pub const SLOW_DEFAULT_SECS: i64 = 600;
pub const STALL_DEFAULT_SECS: i64 = 1200;

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StallItem {
    pub task_id: String,
    pub title: String,
    pub assignee: String,
    pub started_at: Option<i64>,
    /// 已运行秒数（now - started_at，缺省 0）
    pub running_secs: i64,
    /// 最近活动（事件 / 心跳 / 日志 mtime 取最大）距今秒数
    pub idle_secs: i64,
    /// 日志文件最后一次写入距今秒数（无日志文件为 None）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub log_idle_secs: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub worker_pid: Option<i64>,
    /// worker 进程是否存活（None = 没 pid 或平台不支持）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pid_alive: Option<bool>,
    /// 状态是执行中但当前 run 已结束
    pub orphan: bool,
    /// 最近一条非心跳事件类型
    pub last_kind: String,
    /// ok | slow | stalled | orphan
    pub level: String,
    pub reason: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StallReport {
    pub at: i64,
    pub slow_secs: i64,
    pub stall_secs: i64,
    pub stalled: i64,
    pub slow: i64,
    pub items: Vec<StallItem>,
}

/// 判定级别（纯函数）：孤儿 > 进程已退出 > 事件/心跳超 stall 且日志无增长 > 事件/心跳超 slow。
pub fn classify(
    idle_secs: i64,
    log_idle_secs: Option<i64>,
    pid_alive: Option<bool>,
    orphan: bool,
    slow_secs: i64,
    stall_secs: i64,
) -> &'static str {
    if orphan {
        return "orphan";
    }
    if pid_alive == Some(false) {
        return "stalled";
    }
    if idle_secs >= stall_secs {
        match log_idle_secs {
            None => return "stalled",
            Some(l) if l >= stall_secs => return "stalled",
            Some(_) => return "slow", // 日志还在增长，不算卡死
        }
    }
    if idle_secs >= slow_secs {
        return "slow";
    }
    match log_idle_secs {
        Some(l) if l >= slow_secs => "slow",
        _ => "ok",
    }
}

fn fmt_mins(secs: i64) -> String {
    if secs < 60 {
        "不到 1 分钟".to_string()
    } else {
        format!("{} 分钟", secs / 60)
    }
}

pub fn reason_of(
    level: &str,
    idle_secs: i64,
    log_idle_secs: Option<i64>,
    pid: Option<i64>,
    slow_secs: i64,
    stall_secs: i64,
) -> String {
    match level {
        "orphan" => "状态是执行中，但当前 run 已结束（孤儿 run）".to_string(),
        "stalled" => {
            if idle_secs >= stall_secs {
                format!("{} 无事件/心跳，日志也无增长", fmt_mins(idle_secs))
            } else if let Some(p) = pid {
                format!("worker 进程已退出（pid {p}）")
            } else {
                "无活动，判为卡死".to_string()
            }
        }
        "slow" => {
            if idle_secs >= slow_secs {
                let tail = match log_idle_secs {
                    Some(l) if l < slow_secs => "（日志仍在写）",
                    _ => "",
                };
                format!("{} 无事件/心跳{}", fmt_mins(idle_secs), tail)
            } else if let Some(l) = log_idle_secs {
                format!("心跳正常，但日志 {}未更新", fmt_mins(l))
            } else {
                "活动偏少".to_string()
            }
        }
        _ => String::new(),
    }
}

pub fn now_sec() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// worker 进程是否存活（只读探测，不发信号；-- 用 -0 只做存在性检查）。
pub fn pid_alive(pid: i64) -> Option<bool> {
    if pid <= 0 {
        return None;
    }
    #[cfg(unix)]
    {
        let st = std::process::Command::new("/bin/kill")
            .arg("-0")
            .arg(pid.to_string())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status();
        Some(matches!(st, Ok(s) if s.success()))
    }
    #[cfg(not(unix))]
    {
        let _ = pid;
        None
    }
}

/// 扫描一个看板（只读）。`log_dir` 默认 `tasklog::log_dir(board)`。
pub fn scan(board: &str, slow_secs: i64, stall_secs: i64) -> Result<StallReport, String> {
    if !valid_board(board) {
        return Err(format!("看板名非法：{board}"));
    }
    let con = open_ro(&board_db_path(board))?;
    scan_conn(
        &con,
        &log_dir(board),
        now_sec(),
        slow_secs.max(1),
        stall_secs.max(1),
        true,
    )
}

/// 供单测直接调用的核心扫描：`logs_enabled=false` 时不看日志文件（只测 DB 判据）。
pub fn scan_conn(
    con: &Connection,
    logs: &Path,
    now: i64,
    slow_secs: i64,
    stall_secs: i64,
    logs_enabled: bool,
) -> Result<StallReport, String> {
    let has_events: bool = con
        .query_row(
            "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='task_events'",
            [],
            |r| r.get::<_, i64>(0),
        )
        .map(|n| n > 0)
        .unwrap_or(false);

    // (id, title, assignee, started_at, last_heartbeat_at, worker_pid, current_run_id, created_at)
    type Row = (
        String,
        String,
        String,
        Option<i64>,
        Option<i64>,
        Option<i64>,
        Option<i64>,
        Option<i64>,
    );
    let mut rows: Vec<Row> = Vec::new();
    {
        let mut stmt = con
            .prepare("SELECT id,coalesce(title,''),coalesce(assignee,''),started_at,last_heartbeat_at,worker_pid,current_run_id,created_at FROM tasks WHERE status='running'")
            .map_err(|e| format!("查询运行中任务失败：{e}"))?;
        let it = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, Option<i64>>(3)?,
                    r.get::<_, Option<i64>>(4)?,
                    r.get::<_, Option<i64>>(5)?,
                    r.get::<_, Option<i64>>(6)?,
                    r.get::<_, Option<i64>>(7)?,
                ))
            })
            .map_err(|e| format!("查询运行中任务失败：{e}"))?;
        for x in it.flatten() {
            rows.push(x);
        }
    }

    let mut items = Vec::new();
    for (id, title, assignee, started_at, hb, pid, cur_run, created_at) in rows {
        if !valid_task_id(&id) {
            continue;
        }
        let last_ev: Option<i64> = if has_events {
            con.query_row(
                "SELECT max(created_at) FROM task_events WHERE task_id=?",
                rusqlite::params![id],
                |r| r.get::<_, Option<i64>>(0),
            )
            .unwrap_or(None)
        } else {
            None
        };
        let last_kind: String = if has_events {
            con.query_row(
                "SELECT coalesce(kind,'') FROM task_events WHERE task_id=? AND kind!='heartbeat' ORDER BY id DESC LIMIT 1",
                rusqlite::params![id],
                |r| r.get::<_, String>(0),
            )
            .unwrap_or_default()
        } else {
            String::new()
        };
        let orphan = match cur_run {
            Some(cr) => con
                .query_row(
                    "SELECT count(*) FROM task_runs WHERE id=? AND ended_at IS NOT NULL",
                    rusqlite::params![cr],
                    |r| r.get::<_, i64>(0),
                )
                .map(|n| n > 0)
                .unwrap_or(false),
            None => false,
        };
        let log_path = logs.join(format!("{id}.log"));
        let log_idle = if logs_enabled {
            std::fs::metadata(&log_path)
                .ok()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| (now - d.as_secs() as i64).max(0))
        } else {
            None
        };
        let last_act = [last_ev, hb, started_at, created_at]
            .into_iter()
            .flatten()
            .max();
        let idle_secs = last_act.map(|t| (now - t).max(0)).unwrap_or(0);
        // 日志比事件更新时，也把日志写入算作活动
        let effective_idle = match log_idle {
            Some(l) if l < idle_secs => l,
            _ => idle_secs,
        };
        let alive = pid.and_then(pid_alive);
        let level = classify(
            effective_idle,
            log_idle,
            alive,
            orphan,
            slow_secs,
            stall_secs,
        );
        let reason = reason_of(level, effective_idle, log_idle, pid, slow_secs, stall_secs);
        items.push(StallItem {
            task_id: id,
            title,
            assignee,
            started_at,
            running_secs: started_at.map(|t| (now - t).max(0)).unwrap_or(0),
            idle_secs: effective_idle,
            log_idle_secs: log_idle,
            worker_pid: pid,
            pid_alive: alive,
            orphan,
            last_kind,
            level: level.to_string(),
            reason,
        });
    }
    items.sort_by(|a, b| {
        let rank = |l: &str| match l {
            "orphan" => 0,
            "stalled" => 1,
            "slow" => 2,
            _ => 3,
        };
        rank(&a.level)
            .cmp(&rank(&b.level))
            .then(b.idle_secs.cmp(&a.idle_secs))
    });
    let stalled = items
        .iter()
        .filter(|x| x.level == "stalled" || x.level == "orphan")
        .count() as i64;
    let slow = items.iter().filter(|x| x.level == "slow").count() as i64;
    Ok(StallReport {
        at: now,
        slow_secs,
        stall_secs,
        stalled,
        slow,
        items,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    fn fixture(name: &str) -> (String, Connection) {
        let p = std::env::temp_dir().join(format!("flowlens-stall-test-{name}.sqlite"));
        let _ = std::fs::remove_file(&p);
        let c = Connection::open(&p).unwrap();
        c.execute_batch(
            "CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT, assignee TEXT, status TEXT, priority INTEGER,
               created_at INTEGER, started_at INTEGER, completed_at INTEGER, claim_expires INTEGER,
               last_heartbeat_at INTEGER, worker_pid INTEGER, current_run_id INTEGER, block_kind TEXT);
             CREATE TABLE task_runs (id INTEGER PRIMARY KEY, task_id TEXT, status TEXT, outcome TEXT, ended_at INTEGER);
             CREATE TABLE task_events (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT, kind TEXT, payload TEXT, created_at INTEGER);",
        )
        .unwrap();
        (p.to_string_lossy().to_string(), c)
    }

    #[test]
    fn classify_boundaries() {
        // 阈值内 → ok
        assert_eq!(classify(60, Some(60), Some(true), false, 600, 1200), "ok");
        // 心跳超 slow 但没到 stall → slow
        assert_eq!(
            classify(700, Some(700), Some(true), false, 600, 1200),
            "slow"
        );
        // 超 stall 且日志也没更新 → stalled
        assert_eq!(
            classify(1300, Some(1300), Some(true), false, 600, 1200),
            "stalled"
        );
        // 超 stall 但日志刚写过 → 只算 slow（日志还有动静，不误报卡死）
        assert_eq!(
            classify(1300, Some(30), Some(true), false, 600, 1200),
            "slow"
        );
        // 没有日志文件且超 stall → stalled
        assert_eq!(classify(1300, None, None, false, 600, 1200), "stalled");
        // 进程没了直接 stalled
        assert_eq!(
            classify(30, Some(30), Some(false), false, 600, 1200),
            "stalled"
        );
        // 孤儿优先于一切
        assert_eq!(
            classify(30, Some(30), Some(true), true, 600, 1200),
            "orphan"
        );
        // 日志长时间没写也算 slow
        assert_eq!(
            classify(60, Some(700), Some(true), false, 600, 1200),
            "slow"
        );
    }

    #[test]
    fn reason_covers_log_stale_and_exit() {
        // 心跳正常但日志久未写
        assert_eq!(
            reason_of("slow", 55, Some(1388), None, 600, 1200),
            "心跳正常，但日志 23 分钟未更新"
        );
        // 心跳停但日志还在写
        assert!(reason_of("slow", 700, Some(30), None, 600, 1200).contains("日志仍在写"));
        // 进程退出、心跳并不旧
        assert_eq!(
            reason_of("stalled", 30, Some(30), Some(99), 600, 1200),
            "worker 进程已退出（pid 99）"
        );
        assert!(reason_of("stalled", 1300, Some(1300), None, 600, 1200)
            .contains("无事件/心跳，日志也无增长"));
    }

    #[test]
    fn scan_detects_stalled_orphan_and_healthy() {
        let (p, c) = fixture("scan");
        let now = 10_000;
        c.execute_batch(&format!(
            "INSERT INTO tasks (id,title,assignee,status,created_at,started_at,last_heartbeat_at,worker_pid,current_run_id)
               VALUES ('t_ok','正常','a','running',{0},{0},{1},NULL,1);
             INSERT INTO tasks (id,title,assignee,status,created_at,started_at,last_heartbeat_at,worker_pid,current_run_id)
               VALUES ('t_stall','卡住','b','running',{0},{0},{2},NULL,2);
             INSERT INTO tasks (id,title,assignee,status,created_at,started_at,last_heartbeat_at,worker_pid,current_run_id)
               VALUES ('t_orphan','孤儿','c','running',{0},{0},{1},NULL,3);
             INSERT INTO tasks (id,title,assignee,status,created_at,started_at,last_heartbeat_at,worker_pid,current_run_id)
               VALUES ('t_slow','慢','d','running',{0},{0},{3},NULL,4);
             INSERT INTO task_runs (id,task_id,status,ended_at) VALUES (1,'t_ok','running',NULL);
             INSERT INTO task_runs (id,task_id,status,ended_at) VALUES (2,'t_stall','running',NULL);
             INSERT INTO task_runs (id,task_id,status,ended_at) VALUES (3,'t_orphan','completed',9999);
             INSERT INTO task_runs (id,task_id,status,ended_at) VALUES (4,'t_slow','running',NULL);
             INSERT INTO task_events (task_id,kind,created_at) VALUES ('t_ok','heartbeat',{1});
             INSERT INTO task_events (task_id,kind,created_at) VALUES ('t_stall','heartbeat',{2});
             INSERT INTO task_events (task_id,kind,created_at) VALUES ('t_orphan','heartbeat',{1});
             INSERT INTO task_events (task_id,kind,created_at) VALUES ('t_slow','heartbeat',{3});
             INSERT INTO task_events (task_id,kind,created_at) VALUES ('t_stall','claimed',{0});",
            now - 3000,
            now - 30,
            now - 1500,
            now - 800
        ))
        .unwrap();
        let r = scan_conn(&c, Path::new("/nonexistent-dir"), now, 600, 1200, false).unwrap();
        let get = |id: &str| {
            r.items
                .iter()
                .find(|x| x.task_id == id)
                .unwrap()
                .level
                .clone()
        };
        assert_eq!(get("t_ok"), "ok");
        assert_eq!(get("t_stall"), "stalled");
        assert_eq!(get("t_orphan"), "orphan");
        assert_eq!(get("t_slow"), "slow");
        assert_eq!(r.stalled, 2);
        assert_eq!(r.slow, 1);
        // 排序：孤儿在最前，卡死其次
        assert_eq!(r.items.first().unwrap().task_id, "t_orphan");
        // 最近的 last_kind 取非心跳事件
        let st = r.items.iter().find(|x| x.task_id == "t_stall").unwrap();
        assert_eq!(st.last_kind, "claimed");
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn scan_reads_log_mtime_as_activity() {
        let (p, c) = fixture("logmtime");
        let now = 10_000;
        c.execute_batch(&format!(
            "INSERT INTO tasks (id,title,assignee,status,created_at,started_at,last_heartbeat_at,current_run_id)
               VALUES ('t_log','写日志中','a','running',{0},{0},{1},1);
             INSERT INTO task_runs (id,task_id,status,ended_at) VALUES (1,'t_log','running',NULL);
             INSERT INTO task_events (task_id,kind,created_at) VALUES ('t_log','heartbeat',{1});",
            now - 3000,
            now - 2000
        ))
        .unwrap();
        let dir = std::env::temp_dir().join("flowlens-stall-test-logs");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let lf = dir.join("t_log.log");
        std::fs::write(&lf, "still writing\n").unwrap();
        // 把 mtime 设成 now（文件刚写）
        let r = scan_conn(&c, &dir, now, 600, 1200, true).unwrap();
        let it = &r.items[0];
        assert_eq!(
            it.level, "ok",
            "日志刚写过应算活动，不误报：{:?}",
            it.reason
        );
        let _ = std::fs::remove_file(&lf);
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn pid_alive_self_and_missing() {
        let me = std::process::id() as i64;
        assert_eq!(pid_alive(me), Some(true));
        assert_eq!(pid_alive(0), None);
        // 极高的 pid 一定不存在
        assert_eq!(pid_alive(2_000_000_000), Some(false));
    }
}
