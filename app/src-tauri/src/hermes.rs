//! Read-only access to Hermes data: kanban boards, projects, flow graph, activity.
use crate::activity::build_activity;
use crate::model::*;
use crate::text::{ev_detail, trim_chars};
use rusqlite::{params, Connection, OpenFlags};
use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};

const BAD_OUTCOMES: [&str; 7] = [
    "crashed",
    "timed_out",
    "gave_up",
    "spawn_failed",
    "rate_limited",
    "blocked",
    "reclaimed",
];

pub fn hermes_home() -> PathBuf {
    // NOTE: Hermes sets HERMES_HOME to the active *profile* dir, which is not where
    // kanban boards live. Only honour our own override; default to ~/.hermes.
    if let Ok(v) = std::env::var("FLOWLENS_HOME") {
        if !v.trim().is_empty() {
            return PathBuf::from(v.trim());
        }
    }
    let home = std::env::var("HOME").unwrap_or_else(|_| "/".into());
    PathBuf::from(home).join(".hermes")
}

pub fn board_db_path(board: &str) -> PathBuf {
    let h = hermes_home();
    if board.is_empty() || board == "default" {
        h.join("kanban.db")
    } else {
        h.join("kanban")
            .join("boards")
            .join(board)
            .join("kanban.db")
    }
}

pub fn open_ro(path: &Path) -> Result<Connection, String> {
    if !path.exists() {
        return Err(format!("数据库不存在：{}", path.display()));
    }
    let c = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|e| format!("打开 {} 失败：{e}", path.display()))?;
    c.execute_batch("PRAGMA query_only=ON; PRAGMA busy_timeout=3000;")
        .map_err(|e| format!("设置只读失败：{e}"))?;
    Ok(c)
}

fn require_tables(con: &Connection, names: &[&str]) -> Result<(), String> {
    let mut stmt = con
        .prepare("SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?")
        .map_err(|e| e.to_string())?;
    for n in names {
        let c: i64 = stmt.query_row(params![n], |r| r.get(0)).unwrap_or(0);
        if c == 0 {
            return Err(format!("schema 自检失败：缺少表 {}", n));
        }
    }
    Ok(())
}

// ---------- boards ----------

pub fn list_boards() -> Result<Vec<BoardInfo>, String> {
    let h = hermes_home();
    let mut paths: Vec<(String, PathBuf)> = Vec::new();
    let def = h.join("kanban.db");
    if def.exists() {
        paths.push(("default".into(), def));
    }
    if let Ok(rd) = std::fs::read_dir(h.join("kanban").join("boards")) {
        let mut dirs: Vec<(String, PathBuf)> = rd
            .filter_map(|e| e.ok())
            .map(|e| {
                let p = e.path().join("kanban.db");
                (e.file_name().to_string_lossy().to_string(), p)
            })
            .filter(|(_, p)| p.exists())
            .collect();
        dirs.sort_by(|a, b| a.0.cmp(&b.0));
        paths.extend(dirs);
    }
    let mut out = Vec::new();
    for (slug, path) in paths {
        let mut statuses = Vec::new();
        if let Ok(con) = open_ro(&path) {
            if let Ok(mut stmt) = con.prepare(
                "SELECT status, count(*) FROM tasks GROUP BY status ORDER BY count(*) DESC",
            ) {
                if let Ok(rows) = stmt.query_map([], |r| {
                    Ok(StatusCount {
                        status: r.get(0)?,
                        count: r.get(1)?,
                    })
                }) {
                    statuses = rows.flatten().collect();
                }
            }
        }
        out.push(BoardInfo {
            slug,
            path: path.display().to_string(),
            statuses,
        });
    }
    Ok(out)
}

// ---------- projects ----------

pub fn list_projects(board: &str) -> Result<Vec<ProjectInfo>, String> {
    let h = hermes_home();
    let mut out: Vec<ProjectInfo> = Vec::new();
    let mut seen: BTreeSet<String> = BTreeSet::new();
    let mut rd_entries: Vec<PathBuf> = std::fs::read_dir(h.join("profiles"))
        .map(|rd| {
            rd.filter_map(|e| e.ok())
                .map(|e| e.path().join("projects.db"))
                .filter(|p| p.exists())
                .collect()
        })
        .unwrap_or_default();
    rd_entries.sort();
    for pdb in rd_entries {
        let profile = pdb
            .parent()
            .and_then(|p| p.file_name())
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_default();
        let Ok(con) = open_ro(&pdb) else { continue };
        let Ok(mut stmt) =
            con.prepare("SELECT id, slug, name, primary_path, board_slug FROM projects WHERE COALESCE(archived, 0) = 0")
        else {
            continue;
        };
        let Ok(rows) = stmt.query_map([], |r| {
            Ok(ProjectInfo {
                id: r.get::<_, String>(0)?,
                slug: r.get::<_, Option<String>>(1)?.unwrap_or_default(),
                name: r.get::<_, Option<String>>(2)?.unwrap_or_default(),
                primary_path: r.get::<_, Option<String>>(3)?.unwrap_or_default(),
                board_slug: r.get::<_, Option<String>>(4)?.unwrap_or_default(),
                profile: String::new(),
            })
        }) else {
            continue;
        };
        for mut p in rows.flatten() {
            let bs = if p.board_slug.is_empty() {
                board.to_string()
            } else {
                p.board_slug.clone()
            };
            if bs != board && !p.board_slug.is_empty() {
                continue;
            }
            // don't leak projects registered only on other boards
            if p.board_slug.is_empty() && board != "default" {
                continue;
            }
            if !seen.insert(p.id.clone()) {
                continue;
            }
            p.board_slug = bs;
            p.profile = profile.clone();
            out.push(p);
        }
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(out)
}

fn find_project(project_id: &str, board: &str) -> ProjectInfo {
    let fallback = ProjectInfo {
        id: project_id.to_string(),
        slug: project_id.to_string(),
        name: project_id.to_string(),
        primary_path: String::new(),
        board_slug: board.to_string(),
        profile: String::new(),
    };
    list_projects(board)
        .ok()
        .and_then(|v| v.into_iter().find(|p| p.id == project_id))
        .unwrap_or(fallback)
}

// ---------- flow ----------

#[derive(Debug, Clone)]
struct TaskRow {
    id: String,
    title: String,
    body: String,
    status: String,
    assignee: String,
    priority: i64,
    created_at: i64,
    started_at: Option<i64>,
    completed_at: Option<i64>,
    current_run_id: Option<i64>,
    workspace: String,
    branch: String,
    result: String,
}

const TASK_COLS: &str =
    "id,title,coalesce(body,''),status,coalesce(assignee,''),coalesce(priority,0),coalesce(created_at,0),\
started_at,completed_at,current_run_id,\
coalesce(workspace_path,''),coalesce(branch_name,''),coalesce(result,'')";

fn map_task(r: &rusqlite::Row) -> rusqlite::Result<TaskRow> {
    Ok(TaskRow {
        id: r.get(0)?,
        title: r.get::<_, Option<String>>(1)?.unwrap_or_default(),
        body: r.get(2)?,
        status: r.get::<_, Option<String>>(3)?.unwrap_or_default(),
        assignee: r.get(4)?,
        priority: r.get(5)?,
        created_at: r.get(6)?,
        started_at: r.get(7)?,
        completed_at: r.get(8)?,
        current_run_id: r.get(9)?,
        workspace: r.get(10)?,
        branch: r.get(11)?,
        result: r.get(12)?,
    })
}

fn qmarks(n: usize) -> String {
    std::iter::repeat("?").take(n).collect::<Vec<_>>().join(",")
}

pub fn get_flow(board: &str, project_id: &str) -> Result<Flow, String> {
    let board_db = board_db_path(board);
    let k = open_ro(&board_db)?;
    require_tables(
        &k,
        &[
            "tasks",
            "task_links",
            "task_runs",
            "task_events",
            "task_comments",
        ],
    )?;

    let project = find_project(project_id, board);

    // tasks in project + boundary nodes
    let trows: Vec<TaskRow> = {
        let mut stmt = k
            .prepare(&format!(
                "SELECT {} FROM tasks WHERE project_id=? ORDER BY created_at",
                TASK_COLS
            ))
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![project_id], map_task)
            .map_err(|e| format!("tasks 查询失败：{e}"))?;
        rows.flatten().collect()
    };
    let ids: BTreeSet<String> = trows.iter().map(|t| t.id.clone()).collect();

    let mut edges: Vec<Edge> = Vec::new();
    let mut boundary_ids: BTreeSet<String> = BTreeSet::new();
    {
        let mut stmt = k
            .prepare("SELECT parent_id, child_id FROM task_links")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            .map_err(|e| e.to_string())?;
        for (p, c) in rows.flatten() {
            let pi = ids.contains(&p);
            let ci = ids.contains(&c);
            if pi || ci {
                edges.push(Edge {
                    source: p.clone(),
                    target: c.clone(),
                    boundary: pi != ci,
                });
                if !pi {
                    boundary_ids.insert(p);
                }
                if !ci {
                    boundary_ids.insert(c);
                }
            }
        }
    }

    let mut brows: Vec<TaskRow> = Vec::new();
    if !boundary_ids.is_empty() {
        let bl: Vec<&String> = boundary_ids.iter().collect();
        let sql = format!(
            "SELECT {} FROM tasks WHERE id IN ({})",
            TASK_COLS,
            qmarks(bl.len())
        );
        let mut stmt = k.prepare(&sql).map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(rusqlite::params_from_iter(bl.iter()), map_task)
            .map_err(|e| e.to_string())?;
        brows = rows.flatten().collect();
    }

    let mut all_ids: Vec<String> = ids.union(&boundary_ids).cloned().collect();
    all_ids.sort();

    let mut runs_by: HashMap<String, Vec<Run>> = HashMap::new();
    let mut ev_by: HashMap<String, Vec<Ev>> = HashMap::new();
    let mut ev_total: HashMap<String, i64> = HashMap::new();
    let mut cm_by: HashMap<String, Vec<Comment>> = HashMap::new();
    let mut owner_adm: HashMap<(String, i64), String> = HashMap::new();
    // 每个任务所有 run 的会话引用 (db, session_id)，用于汇总 token 用量与费用
    let mut owner_sessions: HashMap<String, Vec<(String, String)>> = HashMap::new();

    if !all_ids.is_empty() {
        let q = qmarks(all_ids.len());

        {
            let sql = format!(
                "SELECT id,task_id,coalesce(profile,''),status,coalesce(outcome,''),started_at,ended_at,\
                 coalesce(summary,''),coalesce(error,'') FROM task_runs WHERE task_id IN ({}) ORDER BY started_at",
                q
            );
            let mut stmt = k.prepare(&sql).map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(rusqlite::params_from_iter(all_ids.iter()), |r| {
                    Ok((
                        r.get::<_, String>(1)?,
                        Run {
                            id: r.get(0)?,
                            profile: r.get(2)?,
                            status: r.get(3)?,
                            outcome: r.get(4)?,
                            started_at: r.get(5)?,
                            ended_at: r.get(6)?,
                            summary: trim_chars(&r.get::<_, String>(7)?, 600),
                            error: trim_chars(&r.get::<_, String>(8)?, 300),
                        },
                    ))
                })
                .map_err(|e| e.to_string())?;
            for (tid, run) in rows.flatten() {
                runs_by.entry(tid).or_default().push(run);
            }
        }

        // 所有历史 owner_admitted 仍全量扫描：累计用量与活动会话要完整口径。
        {
            let sql = format!(
                "SELECT task_id,run_id,payload FROM task_events \
                 WHERE task_id IN ({}) AND kind='owner_admitted' AND payload IS NOT NULL",
                q
            );
            let mut stmt = k.prepare(&sql).map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(rusqlite::params_from_iter(all_ids.iter()), |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, Option<i64>>(1)?,
                        r.get::<_, String>(2)?,
                    ))
                })
                .map_err(|e| e.to_string())?;
            for (tid, run_id, raw) in rows.flatten() {
                let payload: serde_json::Value =
                    serde_json::from_str(&raw).unwrap_or(serde_json::Value::Null);
                if let Some(rid) = run_id {
                    owner_adm.insert((tid.clone(), rid), raw.clone());
                }
                if let (Some(db), Some(sid)) = (
                    payload.get("db").and_then(|x| x.as_str()),
                    payload.get("session_id").and_then(|x| x.as_str()),
                ) {
                    if !db.is_empty() && !sid.is_empty() {
                        owner_sessions
                            .entry(tid.clone())
                            .or_default()
                            .push((db.to_string(), sid.to_string()));
                    }
                }
            }
        }

        // 抽屉事件只取每个任务最新 60 条（更早的走 task_events 命令分页）。
        {
            let sql = format!(
                "SELECT id,task_id,run_id,kind,payload,coalesce(created_at,0) FROM ( \
                   SELECT id,task_id,run_id,kind,payload,created_at, \
                          row_number() OVER (PARTITION BY task_id ORDER BY id DESC) AS rn \
                   FROM task_events WHERE task_id IN ({}) AND kind!='heartbeat' \
                 ) WHERE rn <= 60 ORDER BY id",
                q
            );
            let mut stmt = k.prepare(&sql).map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(rusqlite::params_from_iter(all_ids.iter()), |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, Option<i64>>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, Option<String>>(4)?,
                        r.get::<_, i64>(5)?,
                    ))
                })
                .map_err(|e| e.to_string())?;
            for (id, tid, run_id, kind, payload_raw, ts) in rows.flatten() {
                let payload: serde_json::Value = payload_raw
                    .as_deref()
                    .and_then(|s| serde_json::from_str(s).ok())
                    .unwrap_or(serde_json::Value::Null);
                let map = payload.as_object().cloned().unwrap_or_default();
                let st = event_status(&kind, &map);
                ev_by.entry(tid).or_default().push(Ev {
                    id: Some(id),
                    label: event_label(&kind).to_string(),
                    tone: event_tone(&kind).to_string(),
                    ts,
                    run_id,
                    detail: ev_detail(&kind, &map),
                    st,
                    kind,
                });
            }
        }

        {
            let sql = format!(
                "SELECT task_id,count(*) FROM task_events WHERE task_id IN ({}) AND kind!='heartbeat' GROUP BY task_id",
                q
            );
            let mut stmt = k.prepare(&sql).map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(rusqlite::params_from_iter(all_ids.iter()), |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
                })
                .map_err(|e| e.to_string())?;
            for (tid, c) in rows.flatten() {
                ev_total.insert(tid, c);
            }
        }

        {
            let sql = format!(
                "SELECT task_id,coalesce(author,''),coalesce(body,''),coalesce(created_at,0) FROM task_comments \
                 WHERE task_id IN ({}) ORDER BY created_at",
                q
            );
            let mut stmt = k.prepare(&sql).map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(rusqlite::params_from_iter(all_ids.iter()), |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        Comment {
                            author: r.get(1)?,
                            ts: r.get(3)?,
                            body: trim_chars(&r.get::<_, String>(2)?, 1200),
                        },
                    ))
                })
                .map_err(|e| e.to_string())?;
            for (tid, c) in rows.flatten() {
                cm_by.entry(tid).or_default().push(c);
            }
        }
    }

    let mut nodes: Vec<Node> = Vec::new();
    for r in trows.iter().chain(brows.iter()) {
        let runs = runs_by.remove(&r.id).unwrap_or_default();
        let failures = runs
            .iter()
            .filter(|x| BAD_OUTCOMES.contains(&x.outcome.as_str()))
            .count() as i64;
        let summary = runs
            .iter()
            .rev()
            .find(|x| x.outcome == "completed" && !x.summary.is_empty())
            .map(|x| x.summary.clone())
            .or_else(|| {
                runs.last().and_then(|x| {
                    if BAD_OUTCOMES.contains(&x.outcome.as_str()) && !x.error.is_empty() {
                        Some(x.error.clone())
                    } else if !x.summary.is_empty() {
                        Some(x.summary.clone())
                    } else {
                        None
                    }
                })
            })
            .unwrap_or_default();

        let orphan = r.status == "running"
            && match r.current_run_id {
                Some(cr) => runs
                    .iter()
                    .find(|x| x.id == cr)
                    .map(|x| x.ended_at.is_some())
                    .unwrap_or(false),
                None => false,
            };

        let events = ev_by.remove(&r.id).unwrap_or_default();
        let event_total = ev_total.remove(&r.id).unwrap_or(events.len() as i64);

        let usage = build_node_usage(owner_sessions.remove(&r.id));

        nodes.push(Node {
            id: r.id.clone(),
            title: r.title.clone(),
            status: r.status.clone(),
            assignee: r.assignee.clone(),
            priority: r.priority,
            created_at: r.created_at,
            started_at: r.started_at,
            completed_at: r.completed_at,
            current_run_id: r.current_run_id,
            failures,
            run_count: runs.len() as i64,
            boundary: boundary_ids.contains(&r.id),
            orphan,
            body: trim_chars(&r.body, 1500),
            workspace: r.workspace.clone(),
            branch: r.branch.clone(),
            summary: trim_chars(&summary, 400),
            result: trim_chars(&r.result, 400),
            runs,
            events,
            event_total,
            comments: cm_by.remove(&r.id).unwrap_or_default(),
            usage,
        });
    }

    // activity for the (single) live running task
    let mut activity: Option<Activity> = None;
    for n in &nodes {
        if n.status != "running" || n.orphan {
            continue;
        }
        let Some(cr) = n.current_run_id else { continue };
        let Some(raw) = owner_adm.get(&(n.id.clone(), cr)) else {
            continue;
        };
        let Ok(v) = serde_json::from_str::<serde_json::Value>(raw) else {
            continue;
        };
        let db = v.get("db").and_then(|x| x.as_str()).unwrap_or("");
        let sid = v.get("session_id").and_then(|x| x.as_str()).unwrap_or("");
        let sdb = PathBuf::from(db);
        if sid.is_empty() || db.is_empty() || !sdb.exists() {
            continue;
        }
        match build_activity(&sdb, sid, &n.workspace) {
            Ok((items, stats, sess)) => {
                activity = Some(Activity {
                    task_id: n.id.clone(),
                    run_id: Some(cr),
                    session_id: sid.to_string(),
                    db: sdb.display().to_string(),
                    total: items.len(),
                    items,
                    stats,
                    session: sess,
                });
                break;
            }
            Err(_) => continue,
        }
    }

    Ok(Flow {
        board: board.to_string(),
        board_path: board_db.display().to_string(),
        project,
        generated_at: now_ts(),
        nodes,
        edges,
        activity,
    })
}

// ---------- full task body (clone / copy as new task) ----------

/// 读取单个任务的完整正文（不做字数截断）。`get_flow` 里的 `body` 只取前 1500 字，
/// 复制为新任务时必须单独取全文，否则长任务书会被静默截断。
pub fn task_body(board: &str, task_id: &str) -> Result<String, String> {
    let db = board_db_path(board);
    let con = open_ro(&db)?;
    require_tables(&con, &["tasks"])?;
    task_body_conn(&con, task_id)
}

/// 跨看板定位一个任务：依次扫本机所有看板库的 tasks 表，返回它所属的看板 / 项目 / 标题 / 状态。
/// 只读；远程模式在命令层拒绝。任务号在全库唯一，找到即返回。
pub fn locate_task(task_id: &str) -> Result<TaskLocation, String> {
    let id = task_id.trim();
    if id.is_empty() {
        return Err("缺少任务号".to_string());
    }
    for b in list_boards()? {
        let Ok(con) = open_ro(&board_db_path(&b.slug)) else {
            continue;
        };
        if let Some(loc) = locate_task_conn(&con, id, &b.slug) {
            return Ok(loc);
        }
    }
    Err(format!("任务不存在于任何看板：{id}"))
}

fn locate_task_conn(con: &Connection, task_id: &str, board: &str) -> Option<TaskLocation> {
    con.query_row(
        "SELECT coalesce(project_id,''), coalesce(title,''), coalesce(status,'') FROM tasks WHERE id=?1",
        params![task_id],
        |r| {
            Ok(TaskLocation {
                board: board.to_string(),
                project: r.get(0)?,
                task_id: task_id.to_string(),
                title: r.get(1)?,
                status: r.get(2)?,
            })
        },
    )
    .ok()
}

fn task_body_conn(con: &Connection, task_id: &str) -> Result<String, String> {
    let body: Option<String> = con
        .query_row("SELECT body FROM tasks WHERE id=?", params![task_id], |r| {
            r.get(0)
        })
        .map_err(|e| {
            if e == rusqlite::Error::QueryReturnedNoRows {
                format!("任务不存在：{task_id}")
            } else {
                format!("读取任务正文失败：{e}")
            }
        })?;
    Ok(body.unwrap_or_default())
}

// ---------- event pagination (drawer "load earlier") ----------

/// 抽屉事件后端分页：按 id 降序返回一页，`before_id` 为上一页最后一条的 id（不含）。
/// limit 1..=500（默认 100）；只读看板库，不碰其它表。
pub fn task_events(
    board: &str,
    task_id: &str,
    before_id: Option<i64>,
    limit: Option<u32>,
) -> Result<TaskEventsPage, String> {
    let db = board_db_path(board);
    let con = open_ro(&db)?;
    require_tables(&con, &["task_events"])?;
    task_events_conn(&con, task_id, before_id, limit)
}

fn task_events_conn(
    con: &Connection,
    task_id: &str,
    before_id: Option<i64>,
    limit: Option<u32>,
) -> Result<TaskEventsPage, String> {
    let lim = limit.unwrap_or(100).clamp(1, 500) as i64;
    let total: i64 = con
        .query_row(
            "SELECT count(*) FROM task_events WHERE task_id=? AND kind!='heartbeat'",
            params![task_id],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    let sql = if before_id.is_some() {
        "SELECT id,run_id,kind,payload,coalesce(created_at,0) FROM task_events \
         WHERE task_id=? AND kind!='heartbeat' AND id < ? ORDER BY id DESC LIMIT ?"
    } else {
        "SELECT id,run_id,kind,payload,coalesce(created_at,0) FROM task_events \
         WHERE task_id=? AND kind!='heartbeat' ORDER BY id DESC LIMIT ?"
    };
    let mut stmt = con.prepare(sql).map_err(|e| e.to_string())?;
    type Row = (i64, Option<i64>, String, Option<String>, i64);
    let map = |r: &rusqlite::Row| -> rusqlite::Result<Row> {
        Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
    };
    let rows: Vec<Row> = if let Some(b) = before_id {
        stmt.query_map(params![task_id, b, lim + 1], map)
            .map_err(|e| e.to_string())?
            .flatten()
            .collect()
    } else {
        stmt.query_map(params![task_id, lim + 1], map)
            .map_err(|e| e.to_string())?
            .flatten()
            .collect()
    };
    let has_more = rows.len() as i64 > lim;
    let mut events = Vec::new();
    for (id, run_id, kind, payload_raw, ts) in rows.into_iter().take(lim as usize) {
        let payload: serde_json::Value = payload_raw
            .as_deref()
            .and_then(|s| serde_json::from_str(s).ok())
            .unwrap_or(serde_json::Value::Null);
        let obj = payload.as_object().cloned().unwrap_or_default();
        let st = event_status(&kind, &obj);
        events.push(Ev {
            id: Some(id),
            label: event_label(&kind).to_string(),
            tone: event_tone(&kind).to_string(),
            ts,
            run_id,
            detail: ev_detail(&kind, &obj),
            st,
            kind,
        });
    }
    Ok(TaskEventsPage {
        events,
        total,
        has_more,
    })
}

// ---------- revision fingerprint (cheap poll) ----------

/// 把一个任务的所有 (db, session_id) 会话引用汇总成累计用量。
/// 按 (db, session_id) 去重后按 db 分组，逐库调 usage::sum_sessions 再合并。
/// 没有任何会话引用时返回 None。
fn build_node_usage(pairs: Option<Vec<(String, String)>>) -> Option<NodeUsage> {
    let pairs = pairs?;
    if pairs.is_empty() {
        return None;
    }
    let mut seen: BTreeSet<(&str, &str)> = BTreeSet::new();
    let mut by_db: HashMap<&str, Vec<String>> = HashMap::new();
    for (db, sid) in &pairs {
        if seen.insert((db.as_str(), sid.as_str())) {
            by_db.entry(db.as_str()).or_default().push(sid.clone());
        }
    }
    let mut total: Option<NodeUsage> = None;
    for (db, sids) in by_db {
        let u = crate::usage::sum_sessions(db, &sids);
        total = Some(match total {
            Some(t) => crate::usage::add_usage(&t, &u),
            None => u,
        });
    }
    total
}

fn hash_str(s: &str) -> String {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    s.hash(&mut h);
    format!("{:016x}", h.finish())
}

pub fn flow_rev(board: &str, project_id: &str) -> Result<String, String> {
    let k = open_ro(&board_db_path(board))?;
    let mut s = String::new();

    // per-status counts of project tasks
    let st: Option<String> = k
        .query_row(
            "SELECT group_concat(st||':'||c, ',') FROM (SELECT status AS st, count(*) AS c FROM tasks WHERE project_id=? GROUP BY status ORDER BY status)",
            params![project_id],
            |r| r.get(0),
        )
        .unwrap_or(None);
    s.push_str(&st.unwrap_or_default());
    s.push('|');

    for (label, sql) in [
        ("ev", "SELECT count(*)||':'||coalesce(max(id),0) FROM task_events"),
        ("run", "SELECT count(*)||':'||coalesce(max(id),0) FROM task_runs"),
        ("cm", "SELECT count(*)||':'||coalesce(max(id),0) FROM task_comments"),
        ("lk", "SELECT count(*)||':'||coalesce(max(rowid),0) FROM task_links"),
        ("tk", "SELECT count(*)||':'||coalesce(max(length(coalesce(title,''))+length(coalesce(completed_at,''))+length(coalesce(result,''))),0) FROM tasks"),
    ] {
        let v: String = k.query_row(sql, [], |r| r.get(0)).unwrap_or_default();
        s.push_str(label);
        s.push('=');
        s.push_str(&v);
        s.push('|');
    }

    // live session delta
    let live: Option<(String, Option<i64>, String)> = k
        .query_row(
            "SELECT id, current_run_id, coalesce(workspace_path,'') FROM tasks WHERE project_id=? AND status='running' AND current_run_id IS NOT NULL",
            params![project_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .ok();
    if let Some((tid, Some(crid), _ws)) = live {
        let raw: Option<String> = k
            .query_row(
                "SELECT payload FROM task_events WHERE task_id=? AND kind='owner_admitted' AND run_id=? ORDER BY id DESC LIMIT 1",
                params![tid, crid],
                |r| r.get(0),
            )
            .ok();
        if let Some(raw) = raw {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&raw) {
                let db = v.get("db").and_then(|x| x.as_str()).unwrap_or("");
                let sid = v.get("session_id").and_then(|x| x.as_str()).unwrap_or("");
                if !sid.is_empty() && !db.is_empty() {
                    let sdb = PathBuf::from(db);
                    if sdb.exists() {
                        if let Ok(sc) = open_ro(&sdb) {
                            let m: String = sc
                                .query_row(
                                    "SELECT count(*)||':'||coalesce(max(id),0) FROM messages WHERE session_id=? AND active=1",
                                    params![sid],
                                    |r| r.get(0),
                                )
                                .unwrap_or_default();
                            let sr: String = sc
                                .query_row(
                                    "SELECT coalesce(last_activity_at,0)||':'||coalesce(last_activity_description,'')||':'||coalesce(message_count,0)||':'||coalesce(ended_at,'') FROM sessions WHERE id=?",
                                    params![sid],
                                    |r| r.get(0),
                                )
                                .unwrap_or_default();
                            s.push_str("ms=");
                            s.push_str(&m);
                            s.push_str("|se=");
                            s.push_str(&sr);
                        }
                    }
                }
            }
        }
    }
    Ok(hash_str(&s))
}

// ---------- probe helpers ----------

/// Latest owner_admitted session for a task (any run), used by the probe CLI.
pub fn task_session(
    board: &str,
    task_id: &str,
) -> Result<Option<(i64, PathBuf, String, String)>, String> {
    let k = open_ro(&board_db_path(board))?;
    let row: Option<(Option<i64>, String)> = k
        .query_row(
            "SELECT run_id, payload FROM task_events WHERE task_id=? AND kind='owner_admitted' ORDER BY id DESC LIMIT 1",
            params![task_id],
            |r| Ok((r.get(0)?, r.get::<_, Option<String>>(1)?.unwrap_or_default())),
        )
        .ok();
    let workspace: String = k
        .query_row(
            "SELECT coalesce(workspace_path,'') FROM tasks WHERE id=?",
            params![task_id],
            |r| r.get(0),
        )
        .unwrap_or_default();
    if let Some((run_id, raw)) = row {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&raw) {
            let db = v
                .get("db")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .to_string();
            let sid = v
                .get("session_id")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .to_string();
            if !db.is_empty() && !sid.is_empty() {
                return Ok(Some((
                    run_id.unwrap_or(0),
                    PathBuf::from(db),
                    sid,
                    workspace,
                )));
            }
        }
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    fn home_or_skip() -> Option<PathBuf> {
        let h = hermes_home().join("kanban/boards/dev/kanban.db");
        if h.exists() {
            Some(h)
        } else {
            None
        }
    }

    #[test]
    fn flow_shape_matches_live_board() {
        let Some(_) = home_or_skip() else { return };
        let boards = list_boards().unwrap();
        assert!(boards.iter().any(|b| b.slug == "dev"));
        let projects = list_projects("dev").unwrap();
        let Some(p) = projects.iter().find(|p| p.id == "p_demo") else {
            return;
        };
        assert!(!p.name.is_empty());
        let f = get_flow("dev", "p_demo").unwrap();
        let boundary = f.nodes.iter().filter(|n| n.boundary).count();
        let archived = f
            .nodes
            .iter()
            .filter(|n| !n.boundary && n.status == "archived")
            .count();
        let visible = f.nodes.len() - archived;
        eprintln!(
            "nodes={} boundary={} archived={} visible={} edges={} projectEdges={} activity={:?}",
            f.nodes.len(),
            boundary,
            archived,
            visible,
            f.edges.len(),
            f.edges.iter().filter(|e| !e.boundary).count(),
            f.activity.as_ref().map(|a| (a.total, a.stats.clone()))
        );
        assert_eq!(boundary, 1);
        assert_eq!(archived, 1);
        assert_eq!(visible, 22);
        assert_eq!(f.edges.iter().filter(|e| !e.boundary).count(), 20);
        if let Some(a) = &f.activity {
            assert!(a.total > 0);
            assert!(a.session.is_some());
        }
    }

    #[test]
    fn task_cols_maps_priority_with_null_fallback() {
        // 用内存库验证 TASK_COLS / map_task 的 priority 映射：列值为 NULL 时 coalesce 归 0，显式值原样保留。
        let con = Connection::open_in_memory().unwrap();
        con.execute_batch(
            "CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT, body TEXT, status TEXT, \
             assignee TEXT, priority INTEGER, created_at INTEGER, started_at INTEGER, \
             completed_at INTEGER, current_run_id INTEGER, workspace_path TEXT, branch_name TEXT, result TEXT);\
             INSERT INTO tasks (id,title,status,priority,created_at) VALUES ('t1','缺省优先级','todo',NULL,100);\
             INSERT INTO tasks (id,title,status,priority,created_at,result) VALUES ('t2','高优先级','ready',7,200,'已验收通过');\
             INSERT INTO tasks (id,title,status,priority,created_at) VALUES ('t3','默认零','todo',0,300);",
        )
        .unwrap();
        let sql = format!("SELECT {} FROM tasks ORDER BY id", TASK_COLS);
        let mut stmt = con.prepare(&sql).unwrap();
        let rows: Vec<TaskRow> = stmt.query_map([], map_task).unwrap().flatten().collect();
        let got: Vec<(String, i64)> = rows.iter().map(|r| (r.id.clone(), r.priority)).collect();
        assert_eq!(
            got,
            vec![
                ("t1".to_string(), 0),
                ("t2".to_string(), 7),
                ("t3".to_string(), 0),
            ]
        );
        // result：NULL/缺省归空串，有值时原样映射（抽屉「完成总结」用）
        let res: Vec<(String, String)> = rows
            .iter()
            .map(|r| (r.id.clone(), r.result.clone()))
            .collect();
        assert_eq!(
            res,
            vec![
                ("t1".to_string(), String::new()),
                ("t2".to_string(), "已验收通过".to_string()),
                ("t3".to_string(), String::new()),
            ]
        );
    }

    #[test]
    fn task_events_pages_backwards_and_skips_heartbeat() {
        let con = Connection::open_in_memory().unwrap();
        con.execute_batch(
            "CREATE TABLE task_events (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT, run_id INTEGER, kind TEXT, payload TEXT, created_at INTEGER);\
             INSERT INTO task_events (task_id,run_id,kind,payload,created_at) VALUES ('t1',1,'claimed','{}',1);\
             INSERT INTO task_events (task_id,run_id,kind,payload,created_at) VALUES ('t1',1,'heartbeat','{}',2);\
             INSERT INTO task_events (task_id,run_id,kind,payload,created_at) VALUES ('t1',1,'started','{\"note\":\"go\"}',3);\
             INSERT INTO task_events (task_id,run_id,kind,payload,created_at) VALUES ('t1',1,'heartbeat','{}',4);\
             INSERT INTO task_events (task_id,run_id,kind,payload,created_at) VALUES ('t1',1,'completed','{}',5);\
             INSERT INTO task_events (task_id,run_id,kind,payload,created_at) VALUES ('t1',1,'blocked','{\"reason\":\"x\"}',6);\
             INSERT INTO task_events (task_id,run_id,kind,payload,created_at) VALUES ('t2',2,'claimed','{}',7);",
        )
        .unwrap();
        let p1 = task_events_conn(&con, "t1", None, Some(2)).unwrap();
        assert_eq!(p1.total, 4);
        assert!(p1.has_more);
        assert_eq!(p1.events.len(), 2);
        let ids1: Vec<i64> = p1.events.iter().filter_map(|e| e.id).collect();
        assert!(ids1[0] > ids1[1], "最新在前");
        let p2 = task_events_conn(&con, "t1", Some(ids1[1]), Some(2)).unwrap();
        assert_eq!(p2.events.len(), 2);
        assert!(!p2.has_more);
        let p3 = task_events_conn(&con, "t1", Some(p2.events[1].id.unwrap()), Some(2)).unwrap();
        assert!(p3.events.is_empty());
        assert_eq!(p3.total, 4);
    }

    #[test]
    fn locate_task_finds_board_project_title_and_status() {
        let con = Connection::open_in_memory().unwrap();
        con.execute_batch(
            "CREATE TABLE tasks (id TEXT PRIMARY KEY, project_id TEXT, title TEXT, status TEXT);\
             INSERT INTO tasks (id,project_id,title,status) VALUES ('t_x','p_demo','跨项目任务','running');",
        )
        .unwrap();
        let loc = locate_task_conn(&con, "t_x", "dev").unwrap();
        assert_eq!(loc.board, "dev");
        assert_eq!(loc.project, "p_demo");
        assert_eq!(loc.task_id, "t_x");
        assert_eq!(loc.title, "跨项目任务");
        assert_eq!(loc.status, "running");
        assert!(locate_task_conn(&con, "missing", "dev").is_none());
    }

    #[test]
    fn task_body_reads_full_body_past_1500_chars() {
        let con = Connection::open_in_memory().unwrap();
        con.execute_batch(
            "CREATE TABLE tasks (id TEXT PRIMARY KEY, body TEXT);\
             INSERT INTO tasks (id,body) VALUES ('short','短正文');\
             INSERT INTO tasks (id,body) VALUES ('nullbody',NULL);",
        )
        .unwrap();
        let long = format!("开头\n{}\n结尾标记", "字".repeat(3000));
        con.execute(
            "INSERT INTO tasks (id,body) VALUES ('long',?1)",
            params![long],
        )
        .unwrap();
        let got = task_body_conn(&con, "long").unwrap();
        assert!(got.chars().count() > 3000, "完整正文不能被截断");
        assert!(got.starts_with("开头\n"));
        assert!(got.ends_with("\n结尾标记"));
        assert_eq!(task_body_conn(&con, "short").unwrap(), "短正文");
        assert_eq!(task_body_conn(&con, "nullbody").unwrap(), "");
        assert!(task_body_conn(&con, "missing")
            .unwrap_err()
            .contains("任务不存在"));
    }

    #[test]
    fn flow_rev_changes_on_nothing_is_stable_and_is_fast() {
        let Some(_) = home_or_skip() else { return };
        let t = Instant::now();
        let a = flow_rev("dev", "p_demo").unwrap();
        let b = flow_rev("dev", "p_demo").unwrap();
        let ms = t.elapsed().as_millis();
        eprintln!("flow_rev pair took {} ms", ms);
        assert_eq!(a, b);
        assert!(ms < 2000, "flow_rev too slow: {} ms", ms);
    }
}
