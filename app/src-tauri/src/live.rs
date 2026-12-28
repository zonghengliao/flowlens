//! 「活动会话」数据源：跨 profile 扫描 Hermes state.db，只收两类会话——
//!   · 运行中：session_admissions.status != 'terminal'（当前正有回合在跑）
//!   · 报错：该会话最近一次有结论的回合（outcome ∈ completed|failed）是 failed，
//!           且最后活动在最近 24h 内。后续成功跑完的旧失败会自动消失。
//! 已完成（最近一次 completed）不返回。全程只读（SQLITE_OPEN_READ_ONLY + query_only）。
use crate::hermes::{board_db_path_in, hermes_home, open_ro};
use crate::model::{LiveData, LiveSession};
use rusqlite::params;
use std::collections::HashMap;
use std::time::{SystemTime, UNIX_EPOCH};

const ERROR_WINDOW_SECS: i64 = 24 * 3600;

fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// kanban 看板里「运行中 / 阻塞」任务标题 → task_id，用于把会话卡片点回流程图节点。
fn running_task_titles() -> HashMap<String, String> {
    let h = hermes_home();
    let mut dbs: Vec<std::path::PathBuf> = Vec::new();
    if h.join("kanban.db").exists() {
        if let Ok(def) = board_db_path_in(&h, "default") {
            if def.exists() {
                dbs.push(def);
            }
        }
    }
    let bdir = h.join("kanban").join("boards");
    if let Ok(rd) = std::fs::read_dir(&bdir) {
        for e in rd.flatten() {
            let Some(slug) = e.file_name().to_str().map(str::to_string) else {
                continue;
            };
            if slug == "default" {
                continue;
            }
            if let Ok(p) = board_db_path_in(&h, &slug) {
                if p.exists() {
                    dbs.push(p);
                }
            }
        }
    }
    let mut out = HashMap::new();
    for db in dbs {
        let Ok(con) = open_ro(&db) else { continue };
        let Ok(mut stmt) = con
            .prepare("SELECT id, title FROM tasks WHERE status IN ('running','blocked') AND coalesce(title,'') != ''")
        else {
            continue;
        };
        let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)));
        if let Ok(rows) = rows {
            for (id, title) in rows.flatten() {
                out.entry(title.trim().to_string()).or_insert(id);
            }
        }
    }
    out
}

struct RawRow {
    #[allow(dead_code)]
    seq: i64,
    status: String,
    outcome: String,
    sid: String,
    title: String,
    source: String,
    model: String,
    started_at: i64,
    activity_at: i64,
    activity_desc: String,
    end_reason: String,
}

fn scan_profile(profile: &str, db: &std::path::Path, cutoff: i64) -> Vec<RawRow> {
    let Ok(con) = open_ro(db) else {
        return Vec::new();
    };
    // 运行中：非 terminal 的 admission，每个会话取最新一条
    let mut out: Vec<RawRow> = Vec::new();
    let mut seen: HashMap<String, ()> = HashMap::new();

    let run_sql = "SELECT a.seq, a.status, coalesce(a.outcome,''), s.id, coalesce(s.title,''), coalesce(s.source,''), \
                   coalesce(s.model,''), coalesce(cast(s.started_at as integer),0), \
                   coalesce(cast(s.last_activity_at as integer), coalesce(cast(s.started_at as integer),0)), \
                   coalesce(s.last_activity_description,''), coalesce(s.end_reason,'') \
                   FROM session_admissions a JOIN sessions s ON s.id = a.target_session_id \
                   WHERE a.status != 'terminal' ORDER BY a.seq DESC";
    if let Ok(mut stmt) = con.prepare(run_sql) {
        if let Ok(rows) = stmt.query_map([], |r| {
            Ok(RawRow {
                seq: r.get(0)?,
                status: r.get(1)?,
                outcome: r.get(2)?,
                sid: r.get(3)?,
                title: r.get(4)?,
                source: r.get(5)?,
                model: r.get(6)?,
                started_at: r.get(7)?,
                activity_at: r.get(8)?,
                activity_desc: r.get(9)?,
                end_reason: r.get(10)?,
            })
        }) {
            for row in rows.flatten() {
                if seen.insert(row.sid.clone(), ()).is_none() {
                    out.push(row);
                }
            }
        }
    }

    // 报错：该会话最近一次「有结论」的回合 = failed，且发生在最近 24h 内
    let err_sql = "SELECT a.seq, a.status, coalesce(a.outcome,''), s.id, coalesce(s.title,''), coalesce(s.source,''), \
                   coalesce(s.model,''), coalesce(cast(s.started_at as integer),0), \
                   coalesce(cast(s.last_activity_at as integer), coalesce(cast(s.started_at as integer),0)), \
                   coalesce(s.end_reason,'') \
                   FROM session_admissions a JOIN sessions s ON s.id = a.target_session_id \
                   WHERE a.outcome = 'failed' \
                     AND a.seq = (SELECT max(b.seq) FROM session_admissions b \
                                  WHERE b.target_session_id = a.target_session_id \
                                    AND b.outcome IN ('completed','failed')) \
                     AND coalesce(cast(s.last_activity_at as integer), coalesce(cast(s.started_at as integer),0)) >= ?1 \
                   ORDER BY a.seq DESC";
    if let Ok(mut stmt) = con.prepare(err_sql) {
        if let Ok(rows) = stmt.query_map(params![cutoff], |r| {
            Ok(RawRow {
                seq: r.get(0)?,
                status: r.get(1)?,
                outcome: r.get(2)?,
                sid: r.get(3)?,
                title: r.get(4)?,
                source: r.get(5)?,
                model: r.get(6)?,
                started_at: r.get(7)?,
                activity_at: r.get(8)?,
                activity_desc: String::new(),
                end_reason: r.get(9)?,
            })
        }) {
            for row in rows.flatten() {
                // 正在跑的会话不重复算报错
                if seen.contains_key(&row.sid) {
                    continue;
                }
                // 同一会话多条 failed 只留最新一条
                if seen.insert(row.sid.clone(), ()).is_none() {
                    out.push(row);
                }
            }
        }
    }
    let _ = profile;
    out
}

fn to_session(
    profile: &str,
    table: &HashMap<String, String>,
    r: RawRow,
    state: &str,
) -> LiveSession {
    let title = r.title.trim().to_string();
    let task_id = if r.source == "kanban" && !title.is_empty() {
        table.get(&title).cloned()
    } else {
        None
    };
    let detail = if state == "running" {
        let d = r.activity_desc.trim().to_string();
        if !d.is_empty() {
            d
        } else if !r.result_outcome().is_empty() {
            r.result_outcome()
        } else {
            "运行中…".to_string()
        }
    } else if !r.end_reason.trim().is_empty() && r.end_reason != "error" {
        format!("运行失败 · {}", r.end_reason.trim())
    } else {
        "运行失败".to_string()
    };
    crate::harness::tag_session(LiveSession {
        profile: profile.to_string(),
        session_id: r.sid,
        title,
        source: r.source,
        model: r.model,
        state: state.to_string(),
        detail,
        started_at: r.started_at,
        activity_at: r.activity_at,
        task_id,
        harness: String::new(),
        harness_label: String::new(),
        provider: String::new(),
    })
}

impl RawRow {
    fn result_outcome(&self) -> String {
        let o = self.outcome.trim();
        if o.is_empty() {
            // 运行中时 status 更有意义（started/queued）
            self.status.clone()
        } else {
            o.to_string()
        }
    }
}

pub fn list_live() -> Result<LiveData, String> {
    let now = now_secs();
    let cutoff = now - ERROR_WINDOW_SECS;
    let table = running_task_titles();
    let pdir = hermes_home().join("profiles");
    let mut running: Vec<LiveSession> = Vec::new();
    let mut errors: Vec<LiveSession> = Vec::new();
    let mut scanned = 0i64;
    if let Ok(rd) = std::fs::read_dir(&pdir) {
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            let db = e.path().join("state.db");
            if !db.exists() || name.starts_with('.') {
                continue;
            }
            scanned += 1;
            for row in scan_profile(&name, &db, cutoff) {
                let is_running = row.status != "terminal";
                let s = to_session(
                    &name,
                    &table,
                    row,
                    if is_running { "running" } else { "error" },
                );
                if s.state == "running" {
                    running.push(s);
                } else {
                    errors.push(s);
                }
            }
        }
    }
    // Codex 适配器：只读扫描 Codex 会话目录，把进行中 / 报错的 Codex 会话并入
    let hcfg = crate::settings::load().harness;
    if hcfg.codex_enabled {
        for c in crate::codex::scan(&hcfg) {
            let s = LiveSession {
                profile: "codex".to_string(),
                session_id: c.id,
                title: c.title,
                source: "codex".to_string(),
                model: c.model,
                state: c.state.clone(),
                detail: c.detail,
                started_at: c.started_at,
                activity_at: c.activity_at,
                task_id: None,
                harness: "codex".to_string(),
                harness_label: "Codex / OpenAI".to_string(),
                provider: "OpenAI".to_string(),
            };
            if s.state == "running" {
                running.push(s);
            } else {
                errors.push(s);
            }
        }
    }
    running.sort_by_key(|a| std::cmp::Reverse(a.activity_at));
    errors.sort_by_key(|a| std::cmp::Reverse(a.activity_at));
    Ok(LiveData {
        running,
        errors,
        generated_at: now,
        profiles_scanned: scanned,
        errors_note: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn live_scan_works_and_is_fast() {
        if !crate::hermes::hermes_home().join("profiles").is_dir() {
            return; // no Hermes install on this machine (CI): fixture tests cover the logic
        }
        let t = std::time::Instant::now();
        let d = list_live().unwrap();
        let ms = t.elapsed().as_millis();
        eprintln!(
            "live: running={} errors={} profiles={} in {} ms",
            d.running.len(),
            d.errors.len(),
            d.profiles_scanned,
            ms
        );
        for s in d.running.iter().chain(d.errors.iter()) {
            eprintln!(
                "  [{}] {} · {} · {} · task={:?}",
                s.state, s.profile, s.title, s.detail, s.task_id
            );
        }
        assert!(d.profiles_scanned > 0);
        assert!(ms < 3000, "list_live too slow: {} ms", ms);
        // 已完成会话绝不能出现
        for s in d.running.iter().chain(d.errors.iter()) {
            assert!(s.state == "running" || s.state == "error");
        }
    }

    #[test]
    fn running_and_error_rules_on_synthetic_db() {
        let path = std::env::temp_dir().join(format!("hf_live_synth_{}.db", std::process::id()));
        let _ = std::fs::remove_file(&path);
        {
            let con = rusqlite::Connection::open(&path).unwrap();
            con.execute_batch(
                "CREATE TABLE sessions(id TEXT PRIMARY KEY, title TEXT, source TEXT, model TEXT, started_at INTEGER, last_activity_at INTEGER, last_activity_description TEXT, end_reason TEXT);
                 CREATE TABLE session_admissions(seq INTEGER PRIMARY KEY, admission_id TEXT, principal_id TEXT, target_session_id TEXT, status TEXT, intent TEXT, outcome TEXT, owner_epoch INTEGER, generation INTEGER);",
            ).unwrap();
            let now = now_secs();
            con.execute_batch(&format!(
                "INSERT INTO sessions VALUES('s_run','运行中任务','kanban','m',{now}-600,{now}-5,'正在跑测试','NULL');
                 INSERT INTO sessions VALUES('s_done','已完成任务','local','m',{now}-900,{now}-100,'完成了',NULL);
                 INSERT INTO sessions VALUES('s_fail','报错任务','local','m',{now}-900,{now}-60,'','error');
                 INSERT INTO sessions VALUES('s_old','很久以前失败','local','m',{now}-200000,{now}-190000,'','error');
                 INSERT INTO sessions VALUES('s_recovered','失败后跑通','local','m',{now}-3000,{now}-30,'成功了',NULL);
                 INSERT INTO session_admissions VALUES(1,'a1','p','s_run','started',NULL,NULL,1,1);
                 INSERT INTO session_admissions VALUES(2,'a2','p','s_done','terminal',NULL,'completed',1,1);
                 INSERT INTO session_admissions VALUES(3,'a3','p','s_fail','terminal',NULL,'failed',1,1);
                 INSERT INTO session_admissions VALUES(4,'a4','p','s_old','terminal',NULL,'failed',1,1);
                 INSERT INTO session_admissions VALUES(5,'a5','p','s_recovered','terminal',NULL,'failed',1,1);
                 INSERT INTO session_admissions VALUES(6,'a6','p','s_recovered','terminal',NULL,'completed',1,1);"
            )).unwrap();
        }
        let rows = scan_profile("t", &path, now_secs() - ERROR_WINDOW_SECS);
        let ids: Vec<(String, String)> = rows
            .iter()
            .map(|r| (r.sid.clone(), r.status.clone()))
            .collect();
        let _ = std::fs::remove_file(&path);
        assert!(
            ids.iter().any(|(s, st)| s == "s_run" && st == "started"),
            "running missing: {ids:?}"
        );
        assert!(
            ids.iter().any(|(s, st)| s == "s_fail" && st == "terminal"),
            "failed missing: {ids:?}"
        );
        assert!(
            !ids.iter().any(|(s, _)| s == "s_done"),
            "completed must not appear: {ids:?}"
        );
        assert!(
            !ids.iter().any(|(s, _)| s == "s_recovered"),
            "recovered must not appear: {ids:?}"
        );
        assert!(
            !ids.iter().any(|(s, _)| s == "s_old"),
            "stale failure (>24h) must not appear: {ids:?}"
        );
        assert_eq!(ids.len(), 2, "exactly 2 rows expected: {ids:?}");
    }
}
