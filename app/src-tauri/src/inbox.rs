//! 待我处理（只读）：跨所有看板汇总需要人动一下的任务。
//! 三类：review（待我验收）、blocked（阻塞等人/等依赖）、stalled/orphan（执行中卡死或僵尸认领）。
//! 只开只读连接、不改任何库；写动作不在这里，走后端 task_action（hermes kanban CLI）。
use crate::hermes;
use crate::stall;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct InboxItem {
    pub board: String,
    pub project: String,
    pub project_name: String,
    pub id: String,
    pub title: String,
    pub assignee: String,
    /// 任务当前状态（review / blocked / running）
    pub status: String,
    /// review | blocked | stalled | orphan
    pub kind: String,
    pub priority: i64,
    /// 等待起点（秒）：待审取 started_at||created_at，阻塞取 created_at，卡死取 started_at
    pub since: i64,
    pub reason: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub worker_pid: Option<i64>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct InboxReport {
    pub at: i64,
    pub boards: i64,
    pub items: Vec<InboxItem>,
    /// 读取失败的看板（不整体失败：一个坏看板不影响其它看板）
    pub errors: Vec<String>,
}

fn table_exists(con: &Connection, name: &str) -> bool {
    con.prepare("SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?")
        .and_then(|mut s| s.query_row([name], |r| r.get::<_, i64>(0)))
        .map(|n| n > 0)
        .unwrap_or(false)
}

/// 看板目录清单（与 hermes::list_boards 同口径：顶层 kanban.db + kanban/boards/<slug>/kanban.db）。
fn board_dbs(home: &Path) -> Vec<(String, std::path::PathBuf)> {
    let mut out = Vec::new();
    if home.join("kanban.db").exists() {
        if let Ok(def) = hermes::board_db_path_in(home, "default") {
            if def.exists() {
                out.push(("default".to_string(), def));
            }
        }
    }
    if let Ok(rd) = std::fs::read_dir(home.join("kanban").join("boards")) {
        let mut dirs: Vec<(String, std::path::PathBuf)> = rd
            .filter_map(|e| e.ok())
            .filter_map(|e| {
                // 与 hermes::list_boards 同口径：统一校验并拒绝符号链接逃逸出 kanban 根。
                let slug = e.file_name().to_str()?.to_string();
                if slug == "default" {
                    return None;
                }
                let p = hermes::board_db_path_in(home, &slug).ok()?;
                p.exists().then_some((slug, p))
            })
            .collect();
        dirs.sort_by(|a, b| a.0.cmp(&b.0));
        out.extend(dirs);
    }
    out
}

/// 项目编号 → 项目名（扫 home/profiles/*/projects.db 的 projects 表；读不到就空表）。
fn project_names(home: &Path) -> HashMap<(String, String), String> {
    let mut out = HashMap::new();
    let Ok(rd) = std::fs::read_dir(home.join("profiles")) else {
        return out;
    };
    for e in rd.filter_map(|e| e.ok()) {
        let pdb = e.path().join("projects.db");
        if !pdb.exists() {
            continue;
        }
        let Ok(con) = hermes::open_ro(&pdb) else {
            continue;
        };
        if !table_exists(&con, "projects") {
            continue;
        }
        let Ok(mut stmt) =
            con.prepare("SELECT id, coalesce(name,''), coalesce(board_slug,'') FROM projects")
        else {
            continue;
        };
        let Ok(rows) = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
            ))
        }) else {
            continue;
        };
        for (id, name, board) in rows.flatten() {
            // 空 board_slug 在 Hermes 里归默认看板（与 hermes::list_projects 同口径），
            // 统一成 "default"，避免默认看板的项目名按 ("default", id) 查不到。
            let board = if board.trim().is_empty() {
                "default".to_string()
            } else {
                board
            };
            out.insert((board, id), name);
        }
    }
    out
}

/// 纯扫描（给定 home 目录，不碰环境变量，便于测试）：只收 review / blocked 两类。
pub fn scan_tasks_at(home: &Path, now: i64) -> InboxReport {
    let names = project_names(home);
    let mut rep = InboxReport {
        at: now,
        boards: 0,
        items: Vec::new(),
        errors: Vec::new(),
    };
    for (slug, path) in board_dbs(home) {
        let con = match hermes::open_ro(&path) {
            Ok(c) => c,
            Err(e) => {
                rep.errors.push(format!("{slug}：{e}"));
                continue;
            }
        };
        if !table_exists(&con, "tasks") {
            // 空库 / 顶层占位文件（0 字节）不算错误
            continue;
        }
        rep.boards += 1;
        let sql = "SELECT id, coalesce(title,''), coalesce(assignee,''), status, \
                   coalesce(priority,0), coalesce(project_id,''), coalesce(created_at,0), \
                   coalesce(started_at,0), coalesce(last_failure_error,''), \
                   coalesce(block_kind,'') \
                   FROM tasks WHERE status IN ('review','blocked')";
        let mut stmt = match con.prepare(sql) {
            Ok(s) => s,
            Err(e) => {
                rep.errors.push(format!("{slug}：{e}"));
                continue;
            }
        };
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, i64>(4)?,
                r.get::<_, String>(5)?,
                r.get::<_, i64>(6)?,
                r.get::<_, i64>(7)?,
                r.get::<_, String>(8)?,
                r.get::<_, String>(9)?,
            ))
        });
        let Ok(rows) = rows else {
            rep.errors.push(format!("{slug}：tasks 查询失败"));
            continue;
        };
        for (id, title, assignee, status, priority, project, created_at, started_at, fail, bk) in
            rows.flatten()
        {
            let kind = if status == "review" {
                "review"
            } else {
                "blocked"
            };
            let since = if status == "review" && started_at > 0 {
                started_at
            } else {
                created_at
            };
            let reason = if kind == "blocked" && !bk.is_empty() {
                format!("阻塞类型：{bk}")
            } else {
                fail.chars().take(160).collect()
            };
            let pname = names
                .get(&(slug.clone(), project.clone()))
                .cloned()
                .unwrap_or_default();
            rep.items.push(InboxItem {
                board: slug.clone(),
                project,
                project_name: pname,
                id,
                title,
                assignee,
                status,
                kind: kind.to_string(),
                priority,
                since,
                reason,
                worker_pid: None,
            });
        }
    }
    sort_items(&mut rep.items);
    rep
}

fn sort_items(items: &mut [InboxItem]) {
    // 待审在前（要你拍板），阻塞在后；同类按等待起点越早越靠前，再按优先级降序
    let weight = |k: &str| match k {
        "orphan" => 0,
        "stalled" => 1,
        "review" => 2,
        "blocked" => 3,
        _ => 4,
    };
    items.sort_by(|a, b| {
        weight(&a.kind)
            .cmp(&weight(&b.kind))
            .then_with(|| a.since.cmp(&b.since))
            .then_with(|| b.priority.cmp(&a.priority))
            .then_with(|| a.id.cmp(&b.id))
    });
}

/// 给定 Hermes 根目录查任务所属项目（纯函数，便于单测）：
/// 必须走 hermes::board_db_path_in —— `default` / 空串对应顶层 `<home>/kanban.db`，
/// 而不是 `<home>/kanban/boards/default/kanban.db`（默认看板卡死/孤儿项曾因此丢项目信息）。
fn task_project_in(home: &Path, board: &str, task_id: &str) -> String {
    let Ok(path) = hermes::board_db_path_in(home, board) else {
        return String::new();
    };
    let Ok(con) = hermes::open_ro(&path) else {
        return String::new();
    };
    con.query_row(
        "SELECT coalesce(project_id,'') FROM tasks WHERE id=?1",
        [task_id],
        |r| r.get::<_, String>(0),
    )
    .unwrap_or_default()
}

fn task_project(board: &str, task_id: &str) -> String {
    task_project_in(&hermes::hermes_home(), board, task_id)
}

/// 全量扫描（生产用）：review / blocked + 每看板卡死雷达（stalled / orphan）。
pub fn scan(slow_secs: i64, stall_secs: i64) -> InboxReport {
    let home = hermes::hermes_home();
    let mut rep = scan_tasks_at(&home, stall::now_sec());
    let boards = hermes::list_boards().unwrap_or_default();
    let names = project_names(&home);
    for b in &boards {
        match stall::scan(&b.slug, slow_secs, stall_secs) {
            Ok(r) => {
                for it in r.items {
                    if it.level != "stalled" && it.level != "orphan" {
                        continue; // slow 只是偏慢提示，进「待我处理」会刷屏
                    }
                    let proj = task_project(&b.slug, &it.task_id);
                    let pname = names
                        .get(&(b.slug.clone(), proj.clone()))
                        .cloned()
                        .unwrap_or_default();
                    rep.items.push(InboxItem {
                        board: b.slug.clone(),
                        project: proj,
                        project_name: pname,
                        id: it.task_id.clone(),
                        title: it.title.clone(),
                        assignee: it.assignee.clone(),
                        status: "running".to_string(),
                        kind: it.level.clone(),
                        priority: 0,
                        since: it.started_at.unwrap_or(0),
                        reason: it.reason.clone(),
                        worker_pid: it.worker_pid,
                    });
                }
            }
            Err(e) => {
                // 只对真看板记错（空占位文件跳过）
                if !e.contains("no such table") && !e.contains("数据库不存在") {
                    rep.errors.push(format!("{}：{e}", b.slug));
                }
            }
        }
    }
    sort_items(&mut rep.items);
    rep
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_board(home: &Path, slug: &str, rows: &[(&str, &str, &str, i64, i64, &str)]) {
        let dir = home.join("kanban").join("boards").join(slug);
        std::fs::create_dir_all(&dir).unwrap();
        let con = Connection::open(dir.join("kanban.db")).unwrap();
        con.execute_batch(
            "CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT, assignee TEXT, status TEXT, \
             priority INTEGER, project_id TEXT, created_at INTEGER, started_at INTEGER, \
             last_failure_error TEXT, block_kind TEXT);",
        )
        .unwrap();
        for (id, title, status, created, started, bk) in rows {
            con.execute(
                "INSERT INTO tasks (id,title,assignee,status,priority,project_id,created_at,started_at,last_failure_error,block_kind) \
                 VALUES (?,?,'worker1',?,0,'p1',?,?,'',?)",
                rusqlite::params![id, title, status, created, started, bk],
            )
            .unwrap();
        }
    }

    fn tmp(tag: &str) -> std::path::PathBuf {
        let p = std::env::temp_dir().join(format!(
            "flowlens-inbox-{tag}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&p).unwrap();
        p
    }

    #[test]
    fn collects_review_and_blocked_across_boards_sorted() {
        let home = tmp("scan");
        make_board(
            &home,
            "alpha",
            &[
                ("t_aaaaaaaa", "待审的卡", "review", 100, 150, ""),
                ("t_bbbbbbbb", "阻塞的卡", "blocked", 90, 0, "needs_input"),
                ("t_cccccccc", "已完成的卡", "done", 50, 0, ""),
                ("t_dddddddd", "在跑的卡", "running", 40, 60, ""),
            ],
        );
        make_board(
            &home,
            "beta",
            &[("t_eeeeeeee", "另一看板待审", "review", 70, 80, "")],
        );
        // 顶层 0 字节占位库（真实布局里有）：不应报错也不应影响结果
        std::fs::write(home.join("kanban.db"), b"").unwrap();

        let rep = scan_tasks_at(&home, 1000);
        assert!(rep.errors.is_empty(), "{:?}", rep.errors);
        assert_eq!(rep.boards, 2);
        let ids: Vec<&str> = rep.items.iter().map(|i| i.id.as_str()).collect();
        // 待审按 since 早的在前：t_eeeeeeee(80) → t_aaaaaaaa(150)；阻塞排后
        assert_eq!(ids, vec!["t_eeeeeeee", "t_aaaaaaaa", "t_bbbbbbbb"]);
        let blk = rep.items.iter().find(|i| i.id == "t_bbbbbbbb").unwrap();
        assert_eq!(blk.kind, "blocked");
        assert_eq!(blk.reason, "阻塞类型：needs_input");
        assert_eq!(blk.board, "alpha");
        let rev = rep.items.iter().find(|i| i.id == "t_aaaaaaaa").unwrap();
        assert_eq!(rev.kind, "review");
        assert_eq!(rev.since, 150);
        std::fs::remove_dir_all(&home).ok();
    }

    #[test]
    fn missing_home_is_empty_not_error() {
        let home = tmp("empty");
        let rep = scan_tasks_at(&home, 5);
        assert_eq!(rep.boards, 0);
        assert!(rep.items.is_empty());
        assert!(rep.errors.is_empty());
        std::fs::remove_dir_all(&home).ok();
    }

    /// 默认看板 = Hermes 根目录顶层 `kanban.db`；卡死/孤儿的项目信息、项目名与定位都靠它。
    #[test]
    fn default_board_resolves_top_level_db_for_project_and_inbox() {
        let home = tmp("default-board");
        let con = Connection::open(home.join("kanban.db")).unwrap();
        con.execute_batch(
            "CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT, assignee TEXT, status TEXT, \
             priority INTEGER, project_id TEXT, created_at INTEGER, started_at INTEGER, \
             last_failure_error TEXT, block_kind TEXT);\
             INSERT INTO tasks (id,title,assignee,status,priority,project_id,created_at,started_at,last_failure_error,block_kind) \
             VALUES ('t_default','默认看板运行卡','worker1','running',0,'p_default',50,60,'','');\
             INSERT INTO tasks (id,title,assignee,status,priority,project_id,created_at,started_at,last_failure_error,block_kind) \
             VALUES ('t_review','默认看板待审卡','worker1','review',0,'p_default',100,120,'','');\
             INSERT INTO tasks (id,title,assignee,status,priority,project_id,created_at,started_at,last_failure_error,block_kind) \
             VALUES ('t_blank','默认看板空归属卡','worker1','review',0,'p_blank',101,121,'','');",
        )
        .unwrap();
        // 同名目录占位库必须被忽略：误拼 kanban/boards/default/kanban.db 会查到这里而拿不到项目。
        std::fs::create_dir_all(home.join("kanban/boards/default")).unwrap();
        Connection::open(home.join("kanban/boards/default/kanban.db"))
            .unwrap()
            .execute_batch(
                "CREATE TABLE tasks (id TEXT PRIMARY KEY, project_id TEXT);\
                 INSERT INTO tasks VALUES ('t_wrong','p_wrong');",
            )
            .unwrap();
        assert_eq!(task_project_in(&home, "default", "t_default"), "p_default");
        assert_eq!(task_project_in(&home, "", "t_default"), "p_default");

        // 具名看板仍读 kanban/boards/<slug>/kanban.db
        let named = home.join("kanban/boards/alpha");
        std::fs::create_dir_all(&named).unwrap();
        Connection::open(named.join("kanban.db"))
            .unwrap()
            .execute_batch(
                "CREATE TABLE tasks (id TEXT PRIMARY KEY, project_id TEXT);\
                 INSERT INTO tasks VALUES ('t_alpha','p_alpha');",
            )
            .unwrap();
        assert_eq!(task_project_in(&home, "alpha", "t_alpha"), "p_alpha");

        // profiles/<profile>/projects.db 的项目名按 (board, project) 匹配 default 看板
        std::fs::create_dir_all(home.join("profiles/dev")).unwrap();
        Connection::open(home.join("profiles/dev/projects.db"))
            .unwrap()
            .execute_batch(
                "CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT, board_slug TEXT);\
                 INSERT INTO projects VALUES ('p_default','默认看板项目','default');\
                 INSERT INTO projects VALUES ('p_blank','默认看板空归属项目','');",
            )
            .unwrap();
        let rep = scan_tasks_at(&home, 1000);
        let rev = rep.items.iter().find(|i| i.id == "t_review").unwrap();
        assert_eq!(rev.board, "default");
        assert_eq!(rev.project, "p_default");
        assert_eq!(rev.project_name, "默认看板项目");
        // projects.board_slug 为空也按默认看板解析项目名
        let blank = rep.items.iter().find(|i| i.id == "t_blank").unwrap();
        assert_eq!(blank.board, "default");
        assert_eq!(blank.project, "p_blank");
        assert_eq!(blank.project_name, "默认看板空归属项目");
        std::fs::remove_dir_all(&home).ok();
    }
}
