//! 任务用量与成本：只读汇总各 profile state.db 的 sessions 表。
//! 口径与全局一致：只读打开（SQLITE_OPEN_READ_ONLY），打不开/表缺失一律返回默认值，绝不 panic。
use crate::model::NodeUsage;
use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashMap};

/// 对单个 state.db，按 session id 列表汇总 token 用量与费用。
///
/// 费用优先取 actual_cost_usd，缺失时退回 estimated_cost_usd，两者都没有记 0。
/// 任何失败（文件不存在、只读打开失败、sessions 表不存在、SQL 出错）都返回默认值。
pub fn sum_sessions(db_path: &str, ids: &[String]) -> NodeUsage {
    if ids.is_empty() {
        return NodeUsage::default();
    }
    let path = std::path::Path::new(db_path);
    if !path.exists() {
        return NodeUsage::default();
    }
    let Ok(conn) = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    ) else {
        return NodeUsage::default();
    };
    // 只读护栏 + 忙等（state.db 可能被 profile 进程占用）
    let _ = conn.execute_batch("PRAGMA query_only=ON; PRAGMA busy_timeout=3000;");

    let q = vec!["?"; ids.len()].join(",");
    let sql = format!(
        "SELECT coalesce(sum(input_tokens),0), coalesce(sum(output_tokens),0), \
         coalesce(sum(cache_read_tokens),0), coalesce(sum(cache_write_tokens),0), \
         coalesce(sum(reasoning_tokens),0), \
         coalesce(sum(coalesce(actual_cost_usd, estimated_cost_usd, 0.0)),0.0), \
         coalesce(max(model),'') \
         FROM sessions WHERE id IN ({q})"
    );
    let mut stmt = match conn.prepare(&sql) {
        Ok(s) => s,
        Err(_) => return NodeUsage::default(),
    };
    stmt.query_row(rusqlite::params_from_iter(ids.iter()), |r| {
        Ok(NodeUsage {
            input_tokens: r.get(0)?,
            output_tokens: r.get(1)?,
            cache_read_tokens: r.get(2)?,
            cache_write_tokens: r.get(3)?,
            reasoning_tokens: r.get(4)?,
            cost_usd: r.get(5)?,
            model: r.get(6)?,
        })
    })
    .unwrap_or_default()
}

/// 合并多份用量（同一任务可能跨多个 state.db）：数值相加；
/// model 取非空值里字典序最大者（与 SQL 的 `max(model)` 口径一致，
/// 也保证跨库合并结果不依赖 HashMap 遍历顺序）。
pub fn add_usage(a: &NodeUsage, b: &NodeUsage) -> NodeUsage {
    NodeUsage {
        input_tokens: a.input_tokens + b.input_tokens,
        output_tokens: a.output_tokens + b.output_tokens,
        cache_read_tokens: a.cache_read_tokens + b.cache_read_tokens,
        cache_write_tokens: a.cache_write_tokens + b.cache_write_tokens,
        reasoning_tokens: a.reasoning_tokens + b.reasoning_tokens,
        cost_usd: a.cost_usd + b.cost_usd,
        model: [a.model.as_str(), b.model.as_str()]
            .into_iter()
            .filter(|m| !m.is_empty())
            .max()
            .unwrap_or("")
            .to_string(),
    }
}

/// 每个 state.db 单次 `IN` 查询的分片大小：远低于 SQLite 变量上限，避免整批拼出超长 SQL。
const SESSION_IN_CHUNK: usize = 500;

/// 批量汇总多个任务的会话用量：输入为 `(task_id, [(state_db, session_id)])`。
///
/// - 每个 state.db 只打开一次，同一连接内分批 `IN` 查询全部 session，再按任务归并；
/// - 每个任务的数值、cost fallback（actual → estimated → 0）与 model 选择
///   （跨库取非空字典序最大）与逐个任务调用 [`sum_sessions`] + [`add_usage`] 完全一致；
/// - 只要任务带了会话引用就出现在结果里（库打不开/表缺失时为 [`NodeUsage::default`]）；
///   没有任何引用的任务不出现在结果中（调用方据此保留 `usage: None`）。
pub fn sum_sessions_by_task(
    tasks: &[(String, Vec<(String, String)>)],
) -> HashMap<String, NodeUsage> {
    // task -> db -> 去重后的 session id（BTree 显式排序，聚合顺序稳定）
    let mut per_task: BTreeMap<String, BTreeMap<String, BTreeSet<String>>> = BTreeMap::new();
    for (task, pairs) in tasks {
        for (db, sid) in pairs {
            per_task
                .entry(task.clone())
                .or_default()
                .entry(db.clone())
                .or_default()
                .insert(sid.clone());
        }
    }
    // db -> 全批需要查的 session id（同一会话被多个任务引用时只查一次）
    let mut per_db: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    for dbs in per_task.values() {
        for (db, sids) in dbs {
            per_db
                .entry(db.clone())
                .or_default()
                .extend(sids.iter().cloned());
        }
    }
    let mut rows_by_db: BTreeMap<String, HashMap<String, NodeUsage>> = BTreeMap::new();
    for (db, ids) in &per_db {
        rows_by_db.insert(db.clone(), query_session_rows(db, ids));
    }
    let mut out: HashMap<String, NodeUsage> = HashMap::with_capacity(per_task.len());
    for (task, dbs) in per_task {
        let mut total = NodeUsage::default();
        for (db, sids) in dbs {
            let mut u = NodeUsage::default();
            if let Some(rows) = rows_by_db.get(&db) {
                for sid in &sids {
                    if let Some(row) = rows.get(sid) {
                        u = add_usage(&u, row);
                    }
                }
            }
            total = add_usage(&total, &u);
        }
        out.insert(task, total);
    }
    out
}

/// 打开一个 state.db 并批量取回所需 session 的逐条用量；任何失败都返回空表（该库贡献 0）。
fn query_session_rows(db_path: &str, ids: &BTreeSet<String>) -> HashMap<String, NodeUsage> {
    let mut out = HashMap::new();
    if ids.is_empty() {
        return out;
    }
    let path = std::path::Path::new(db_path);
    if !path.exists() {
        return out;
    }
    let Ok(conn) = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    ) else {
        return out;
    };
    // 只读护栏 + 忙等（state.db 可能被 profile 进程占用）
    let _ = conn.execute_batch("PRAGMA query_only=ON; PRAGMA busy_timeout=3000;");
    let all: Vec<&String> = ids.iter().collect();
    for chunk in all.chunks(SESSION_IN_CHUNK) {
        let q = vec!["?"; chunk.len()].join(",");
        let sql = format!(
            "SELECT id, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, \
             reasoning_tokens, coalesce(actual_cost_usd, estimated_cost_usd, 0.0), model \
             FROM sessions WHERE id IN ({q})"
        );
        let Ok(mut stmt) = conn.prepare(&sql) else {
            continue;
        };
        let Ok(rows) = stmt.query_map(rusqlite::params_from_iter(chunk.iter()), |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, Option<i64>>(1)?.unwrap_or(0),
                r.get::<_, Option<i64>>(2)?.unwrap_or(0),
                r.get::<_, Option<i64>>(3)?.unwrap_or(0),
                r.get::<_, Option<i64>>(4)?.unwrap_or(0),
                r.get::<_, Option<i64>>(5)?.unwrap_or(0),
                r.get::<_, Option<f64>>(6)?.unwrap_or(0.0),
                r.get::<_, Option<String>>(7)?.unwrap_or_default(),
            ))
        }) else {
            continue;
        };
        for row in rows.flatten() {
            let (sid, input, output, cr, cw, reasoning, cost, model) = row;
            let u = NodeUsage {
                input_tokens: input,
                output_tokens: output,
                cache_read_tokens: cr,
                cache_write_tokens: cw,
                reasoning_tokens: reasoning,
                cost_usd: cost,
                model,
            };
            // sessions.id 是主键：跨分片不会重复；仍用 add_usage 兜住异常重复行。
            out.entry(sid)
                .and_modify(|e: &mut NodeUsage| *e = add_usage(e, &u))
                .or_insert(u);
        }
    }
    out
}

// ---------- 按天用量趋势（FlowLens-36） ----------

/// 某一天（本地东八区 YYYY-MM-DD）的成本与 token 汇总。
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DayUsage {
    pub day: String,
    pub cost_usd: f64,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub cache_read_tokens: i64,
    pub cache_write_tokens: i64,
    pub sessions: i64,
}

/// 东八区固定偏移（秒）：与看板/数据库里显示的本地日期口径一致，不引入本地时区依赖。
const TZ_OFFSET_SECS: i64 = 8 * 3600;

fn day_index_of(ts_secs: i64) -> i64 {
    (ts_secs + TZ_OFFSET_SECS).div_euclid(86_400)
}

/// 从 Unix 纪元起的天数还原成 (年, 月, 日)（Howard Hinnant 的 civil_from_days 算法）。
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m as u32, d as u32)
}

fn day_label(day_index: i64) -> String {
    let (y, m, d) = civil_from_days(day_index);
    format!("{y:04}-{m:02}-{d:02}")
}

/// 对多份 (state.db 路径, session id 列表) 按本地日期聚合最近 `days` 天（含今天），
/// 结果按日期升序、缺数据的日期补 0。`days` 夹在 1..=90。任何读取失败都跳过该库。
pub fn daily(db_groups: &[(String, Vec<String>)], days: u32, now_sec: i64) -> Vec<DayUsage> {
    let days = days.clamp(1, 90) as i64;
    let today = day_index_of(now_sec);
    let first = today - (days - 1);
    let mut out: Vec<DayUsage> = (first..=today)
        .map(|i| DayUsage {
            day: day_label(i),
            ..Default::default()
        })
        .collect();

    for (db_path, ids) in db_groups {
        if ids.is_empty() {
            continue;
        }
        let path = std::path::Path::new(db_path);
        if !path.exists() {
            continue;
        }
        let Ok(conn) = Connection::open_with_flags(
            path,
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        ) else {
            continue;
        };
        let _ = conn.execute_batch("PRAGMA query_only=ON; PRAGMA busy_timeout=3000;");
        let q = vec!["?"; ids.len()].join(",");
        let sql = format!(
            "SELECT started_at, coalesce(input_tokens,0), coalesce(output_tokens,0), \
             coalesce(coalesce(actual_cost_usd, estimated_cost_usd, 0.0), 0.0), \
             coalesce(cache_read_tokens,0), coalesce(cache_write_tokens,0) \
             FROM sessions WHERE id IN ({q})"
        );
        let Ok(mut stmt) = conn.prepare(&sql) else {
            continue;
        };
        let Ok(rows) = stmt.query_map(rusqlite::params_from_iter(ids.iter()), |r| {
            Ok((
                r.get::<_, Option<f64>>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, f64>(3)?,
                r.get::<_, i64>(4)?,
                r.get::<_, i64>(5)?,
            ))
        }) else {
            continue;
        };
        for row in rows.flatten() {
            let (ts, input, output, cost, cache_read, cache_write) = row;
            let Some(ts) = ts else { continue };
            // started_at 是 REAL 纪元秒；个别旧库可能存毫秒，> 1e12 时按毫秒折算
            let secs = if ts > 1e12 {
                (ts / 1000.0) as i64
            } else {
                ts as i64
            };
            let di = day_index_of(secs);
            if di < first || di > today {
                continue;
            }
            let slot = &mut out[(di - first) as usize];
            slot.cost_usd += cost;
            slot.input_tokens += input;
            slot.output_tokens += output;
            slot.cache_read_tokens += cache_read;
            slot.cache_write_tokens += cache_write;
            slot.sessions += 1;
        }
    }
    out
}

/// 扫描本看板所有 owner_admitted 事件收集 (state.db, session_id)，再按天聚合。
pub fn usage_daily(board: &str, days: u32) -> Result<Vec<DayUsage>, String> {
    let board = board.trim();
    if !crate::task_create::valid_board(board) {
        return Err("看板标识不合法".to_string());
    }
    let db = crate::hermes::board_db_path(board)?;
    let con = crate::hermes::open_ro(&db)?;
    let mut stmt = con
        .prepare(
            "SELECT payload FROM task_events WHERE kind='owner_admitted' AND payload IS NOT NULL",
        )
        .map_err(|e| format!("查询事件失败：{e}"))?;
    let mut grouped: std::collections::BTreeMap<String, std::collections::BTreeSet<String>> =
        std::collections::BTreeMap::new();
    if let Ok(rows) = stmt.query_map([], |r| r.get::<_, String>(0)) {
        for raw in rows.flatten() {
            let Ok(v) = serde_json::from_str::<serde_json::Value>(&raw) else {
                continue;
            };
            let dbp = v.get("db").and_then(|x| x.as_str()).unwrap_or("");
            let sid = v.get("session_id").and_then(|x| x.as_str()).unwrap_or("");
            if !dbp.is_empty() && !sid.is_empty() {
                grouped
                    .entry(dbp.to_string())
                    .or_default()
                    .insert(sid.to_string());
            }
        }
    }
    let groups: Vec<(String, Vec<String>)> = grouped
        .into_iter()
        .map(|(db, set)| (db, set.into_iter().collect()))
        .collect();
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    Ok(daily(&groups, days, now))
}

/// 只看某个项目：owner_admitted 事件 → request_id 里的任务号 → tasks.project_id。
/// 用于指挥中心「近 7 天活动」的每日 tokens，口径与任务页当前项目一致。
pub fn usage_daily_project(board: &str, project: &str, days: u32) -> Result<Vec<DayUsage>, String> {
    let board = board.trim();
    if !crate::task_create::valid_board(board) {
        return Err("看板标识不合法".to_string());
    }
    let project = project.trim();
    if project.is_empty() {
        return Err("项目标识不合法".to_string());
    }
    let db = crate::hermes::board_db_path(board)?;
    let con = crate::hermes::open_ro(&db)?;
    let mut stmt = con
        .prepare("SELECT id FROM tasks WHERE project_id = ?1")
        .map_err(|e| format!("查询项目任务失败：{e}"))?;
    let mut tasks = std::collections::HashSet::new();
    if let Ok(rows) = stmt.query_map(rusqlite::params![project], |r| r.get::<_, String>(0)) {
        for id in rows.flatten() {
            tasks.insert(id);
        }
    }
    let mut stmt = con
        .prepare(
            "SELECT payload FROM task_events WHERE kind='owner_admitted' AND payload IS NOT NULL",
        )
        .map_err(|e| format!("查询事件失败：{e}"))?;
    let mut grouped: std::collections::BTreeMap<String, std::collections::BTreeSet<String>> =
        std::collections::BTreeMap::new();
    if let Ok(rows) = stmt.query_map([], |r| r.get::<_, String>(0)) {
        for raw in rows.flatten() {
            let Ok(v) = serde_json::from_str::<serde_json::Value>(&raw) else {
                continue;
            };
            let tid = v
                .get("request_id")
                .and_then(|x| x.as_str())
                .and_then(crate::cost::task_from_request_id);
            let Some(tid) = tid else { continue };
            if !tasks.contains(&tid) {
                continue;
            }
            let dbp = v.get("db").and_then(|x| x.as_str()).unwrap_or("");
            let sid = v.get("session_id").and_then(|x| x.as_str()).unwrap_or("");
            if !dbp.is_empty() && !sid.is_empty() {
                grouped
                    .entry(dbp.to_string())
                    .or_default()
                    .insert(sid.to_string());
            }
        }
    }
    let groups: Vec<(String, Vec<String>)> = grouped
        .into_iter()
        .map(|(db, set)| (db, set.into_iter().collect()))
        .collect();
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    Ok(daily(&groups, days, now))
}

/// 本机全部 profile 的会话用量汇总：口径 = 近 `days` 天所有会话（按 started_at 归日），
/// 同时统计有多少会话能对应到看板任务（owner_admitted 事件里的 session_id），
/// 多少会话未归属任何看板任务。只读扫描各 profile/state.db 与全部看板事件。
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MachineUsage {
    pub rows: Vec<DayUsage>,
    pub sessions: i64,
    pub attributed_sessions: i64,
    pub unattributed_sessions: i64,
    pub cache_write_reported: bool,
}

fn assigned_session_ids(home: &std::path::Path) -> std::collections::HashSet<String> {
    let mut out = std::collections::HashSet::new();
    let mut boards: Vec<std::path::PathBuf> = Vec::new();
    if home.join("kanban.db").exists() {
        if let Ok(def) = crate::hermes::board_db_path_in(home, "default") {
            if def.exists() {
                boards.push(def);
            }
        }
    }
    if let Ok(rd) = std::fs::read_dir(home.join("kanban").join("boards")) {
        let mut paths: Vec<std::path::PathBuf> = rd
            .filter_map(|e| e.ok())
            .filter_map(|e| {
                let slug = e.file_name().to_str()?.to_string();
                if slug == "default" {
                    return None;
                }
                let p = crate::hermes::board_db_path_in(home, &slug).ok()?;
                p.exists().then_some(p)
            })
            .collect();
        paths.sort();
        boards.extend(paths);
    }
    for db in boards {
        let Ok(con) = crate::hermes::open_ro(&db) else {
            continue;
        };
        let Ok(mut stmt) = con.prepare(
            "SELECT payload FROM task_events WHERE kind='owner_admitted' AND payload IS NOT NULL",
        ) else {
            continue;
        };
        if let Ok(rows) = stmt.query_map([], |r| r.get::<_, String>(0)) {
            for raw in rows.flatten() {
                let Ok(v) = serde_json::from_str::<serde_json::Value>(&raw) else {
                    continue;
                };
                if let Some(sid) = v.get("session_id").and_then(|x| x.as_str()) {
                    if !sid.is_empty() {
                        out.insert(sid.to_string());
                    }
                }
            }
        };
    }
    out
}

pub fn machine_usage(home: &std::path::Path, days: u32, now_sec: i64) -> MachineUsage {
    let days = days.clamp(1, 90) as i64;
    let today = day_index_of(now_sec);
    let first = today - (days - 1);
    let assigned = assigned_session_ids(home);
    let mut groups: Vec<(String, Vec<String>)> = Vec::new();
    let mut sessions = 0i64;
    let mut attributed = 0i64;
    let mut dirs: Vec<std::path::PathBuf> = std::fs::read_dir(home.join("profiles"))
        .map(|rd| rd.filter_map(|e| e.ok()).map(|e| e.path()).collect())
        .unwrap_or_default();
    dirs.sort();
    for dir in dirs {
        let db = dir.join("state.db");
        if !db.exists() {
            continue;
        }
        let Ok(con) = crate::hermes::open_ro(&db) else {
            continue;
        };
        let Ok(mut stmt) = con.prepare("SELECT id, started_at FROM sessions") else {
            continue;
        };
        let mut ids: Vec<String> = Vec::new();
        if let Ok(rows) = stmt.query_map([], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, Option<f64>>(1)?))
        }) {
            for (id, ts) in rows.flatten() {
                let Some(ts) = ts else { continue };
                let secs = if ts > 1e12 {
                    (ts / 1000.0) as i64
                } else {
                    ts as i64
                };
                let di = day_index_of(secs);
                if di < first || di > today {
                    continue;
                }
                sessions += 1;
                if assigned.contains(&id) {
                    attributed += 1;
                }
                ids.push(id);
            }
        };
        if !ids.is_empty() {
            groups.push((db.to_string_lossy().to_string(), ids));
        }
    }
    let rows = daily(&groups, days as u32, now_sec);
    let cache_write_reported = rows.iter().any(|r| r.cache_write_tokens > 0);
    MachineUsage {
        sessions,
        attributed_sessions: attributed,
        unattributed_sessions: sessions - attributed,
        cache_write_reported,
        rows,
    }
}

pub fn usage_machine(days: u32) -> Result<MachineUsage, String> {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    Ok(machine_usage(&crate::hermes::hermes_home(), days, now))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 建一个带最小 sessions 表的临时库，返回文件路径。
    fn make_temp_db(name: &str) -> String {
        let path = std::env::temp_dir().join(format!("flowlens-usage-test-{name}.sqlite"));
        let _ = std::fs::remove_file(&path);
        let conn = Connection::open(&path).expect("建临时库失败");
        conn.execute_batch(
            "CREATE TABLE sessions (
                id TEXT PRIMARY KEY,
                model TEXT,
                input_tokens INTEGER,
                output_tokens INTEGER,
                cache_read_tokens INTEGER,
                cache_write_tokens INTEGER,
                reasoning_tokens INTEGER,
                estimated_cost_usd REAL,
                actual_cost_usd REAL
            );",
        )
        .expect("建表失败");
        path.to_string_lossy().to_string()
    }

    fn ids(v: &[&str]) -> Vec<String> {
        v.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn sum_two_rows_and_cost_fallback() {
        let db = make_temp_db("sum");
        {
            let conn = Connection::open(&db).unwrap();
            // 第一行：actual 有值，取 actual
            conn.execute(
                "INSERT INTO sessions (id, model, input_tokens, output_tokens, cache_read_tokens, \
                 cache_write_tokens, reasoning_tokens, estimated_cost_usd, actual_cost_usd) \
                 VALUES ('s1','m-a',100,20,5,3,1,0.50,0.40)",
                [],
            )
            .unwrap();
            // 第二行：actual 为 NULL，退回 estimated
            conn.execute(
                "INSERT INTO sessions (id, model, input_tokens, output_tokens, cache_read_tokens, \
                 cache_write_tokens, reasoning_tokens, estimated_cost_usd, actual_cost_usd) \
                 VALUES ('s2','m-b',7,8,NULL,NULL,NULL,0.25,NULL)",
                [],
            )
            .unwrap();
        }
        let u = sum_sessions(&db, &ids(&["s1", "s2"]));
        assert_eq!(u.input_tokens, 107);
        assert_eq!(u.output_tokens, 28);
        assert_eq!(u.cache_read_tokens, 5);
        assert_eq!(u.cache_write_tokens, 3);
        assert_eq!(u.reasoning_tokens, 1);
        assert!((u.cost_usd - 0.65).abs() < 1e-9, "cost={}", u.cost_usd);
        assert!(!u.model.is_empty());
        let _ = std::fs::remove_file(&db);
    }

    /// 旧口径参照实现（原 hermes::build_node_usage）：逐任务去重 → 逐库 sum_sessions → 合并。
    fn legacy_build_node_usage(pairs: &[(String, String)]) -> Option<NodeUsage> {
        if pairs.is_empty() {
            return None;
        }
        let mut seen: std::collections::BTreeSet<(&str, &str)> = std::collections::BTreeSet::new();
        let mut by_db: std::collections::BTreeMap<&str, Vec<String>> =
            std::collections::BTreeMap::new();
        for (db, sid) in pairs {
            if seen.insert((db.as_str(), sid.as_str())) {
                by_db.entry(db.as_str()).or_default().push(sid.clone());
            }
        }
        let mut total: Option<NodeUsage> = None;
        for (db, sids) in by_db {
            let u = sum_sessions(db, &sids);
            total = Some(match total {
                Some(t) => add_usage(&t, &u),
                None => u,
            });
        }
        total
    }

    #[test]
    fn batch_matches_per_task_legacy_semantics() {
        let db1 = make_temp_db("batch1");
        let db2 = make_temp_db("batch2");
        {
            let c1 = Connection::open(&db1).unwrap();
            c1.execute_batch(
                "INSERT INTO sessions (id,model,input_tokens,output_tokens,cache_read_tokens,\
                 cache_write_tokens,reasoning_tokens,estimated_cost_usd,actual_cost_usd) VALUES \
                 ('s1','m-a',100,20,5,3,1,0.50,0.40), \
                 ('s2','m-c',7,8,NULL,NULL,NULL,0.25,NULL), \
                 ('s3',NULL,1,NULL,NULL,NULL,NULL,NULL,NULL), \
                 ('s4','',2,2,0,0,0,0.0,0.0);",
            )
            .unwrap();
        }
        {
            let c2 = Connection::open(&db2).unwrap();
            c2.execute_batch(
                "INSERT INTO sessions (id,model,input_tokens,output_tokens,cache_read_tokens,\
                 cache_write_tokens,reasoning_tokens,estimated_cost_usd,actual_cost_usd) VALUES \
                 ('s2','m-b',11,12,1,1,1,0.30,0.35), \
                 ('s4','z-model',0,0,0,0,0,NULL,NULL);",
            )
            .unwrap();
        }
        let tasks: Vec<(String, Vec<(String, String)>)> = vec![
            (
                "t_a".into(),
                vec![
                    (db1.clone(), "s1".into()),
                    (db1.clone(), "s2".into()),
                    (db1.clone(), "s1".into()), // 重复引用要去重
                    (db2.clone(), "s2".into()),
                    (db2.clone(), "s4".into()),
                ],
            ),
            (
                "t_b".into(),
                vec![
                    (db1.clone(), "s3".into()),
                    (db1.clone(), "s4".into()),
                    (db2.clone(), "missing".into()),
                ],
            ),
            (
                "t_c".into(),
                vec![("/nonexistent/state.db".into(), "s1".into())],
            ),
            ("t_empty".into(), vec![]),
        ];
        let batch = sum_sessions_by_task(&tasks);
        for (task, pairs) in &tasks {
            let old = legacy_build_node_usage(pairs);
            match (old, batch.get(task)) {
                (Some(a), Some(b)) => {
                    assert_eq!(a.input_tokens, b.input_tokens, "{task}");
                    assert_eq!(a.output_tokens, b.output_tokens, "{task}");
                    assert_eq!(a.cache_read_tokens, b.cache_read_tokens, "{task}");
                    assert_eq!(a.cache_write_tokens, b.cache_write_tokens, "{task}");
                    assert_eq!(a.reasoning_tokens, b.reasoning_tokens, "{task}");
                    assert!(
                        (a.cost_usd - b.cost_usd).abs() < 1e-12,
                        "{task}: {} vs {}",
                        a.cost_usd,
                        b.cost_usd
                    );
                    assert_eq!(a.model, b.model, "{task}");
                }
                (None, None) => {}
                _ => panic!("{task}: 新旧结果存在性不一致"),
            }
        }
        // 具体口径抽查：actual 优先、缺失退回 estimated、model 取跨库字典序最大非空
        let a = batch.get("t_a").unwrap();
        assert_eq!(a.input_tokens, 100 + 7 + 11);
        assert!((a.cost_usd - (0.40 + 0.25 + 0.35)).abs() < 1e-12);
        assert_eq!(a.model, "z-model");
        let b = batch.get("t_b").unwrap();
        assert_eq!(b.input_tokens, 1 + 2);
        assert_eq!(b.model, "");
        assert_eq!(batch["t_c"], NodeUsage::default());
        assert!(!batch.contains_key("t_empty"));
        for db in [&db1, &db2] {
            let _ = std::fs::remove_file(db);
        }
    }

    #[test]
    fn unknown_ids_and_empty_ids_give_default() {
        let db = make_temp_db("unknown");
        {
            let conn = Connection::open(&db).unwrap();
            conn.execute(
                "INSERT INTO sessions (id, model, input_tokens, output_tokens) \
                 VALUES ('s1','m-a',10,20)",
                [],
            )
            .unwrap();
        }
        let u = sum_sessions(&db, &ids(&["nope-1", "nope-2"]));
        assert_eq!(u, NodeUsage::default());
        let u2 = sum_sessions(&db, &[]);
        assert_eq!(u2, NodeUsage::default());
        let _ = std::fs::remove_file(&db);
    }

    #[test]
    fn bad_path_and_missing_table_give_default() {
        // 坏路径
        let u = sum_sessions("/nonexistent/dir/state.db", &ids(&["s1"]));
        assert_eq!(u, NodeUsage::default());
        // 库存在但没有 sessions 表
        let path = std::env::temp_dir().join("flowlens-usage-test-notable.sqlite");
        let _ = std::fs::remove_file(&path);
        Connection::open(&path)
            .unwrap()
            .execute_batch("CREATE TABLE t(x);")
            .unwrap();
        let u2 = sum_sessions(&path.to_string_lossy(), &ids(&["s1"]));
        assert_eq!(u2, NodeUsage::default());
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn add_usage_merges_fields() {
        let a = NodeUsage {
            input_tokens: 1,
            output_tokens: 2,
            cache_read_tokens: 3,
            cache_write_tokens: 4,
            reasoning_tokens: 5,
            cost_usd: 0.1,
            model: "m-a".into(),
        };
        let b = NodeUsage {
            input_tokens: 10,
            output_tokens: 20,
            cache_read_tokens: 30,
            cache_write_tokens: 40,
            reasoning_tokens: 50,
            cost_usd: 0.2,
            model: String::new(),
        };
        let m = add_usage(&a, &b);
        assert_eq!(m.input_tokens, 11);
        assert!((m.cost_usd - 0.3).abs() < 1e-9, "cost={}", m.cost_usd);
        assert_eq!(m.model, "m-a"); // b.model 为空 → 保留 a
    }

    #[test]
    fn add_usage_model_is_order_independent() {
        // 跨库合并时 model 的取值不能依赖 HashMap 遍历顺序
        let a = NodeUsage {
            input_tokens: 1,
            model: "deepseek-flash".into(),
            ..Default::default()
        };
        let b = NodeUsage {
            input_tokens: 2,
            model: "claude-sonnet".into(),
            ..Default::default()
        };
        let ab = add_usage(&a, &b);
        let ba = add_usage(&b, &a);
        assert_eq!(ab.model, "deepseek-flash"); // 字典序最大者
        assert_eq!(ab.model, ba.model);
        assert_eq!(ab.input_tokens, ba.input_tokens);
    }

    #[test]
    fn daily_groups_by_local_day_and_pads_zeros() {
        let db = make_temp_db("daily");
        // 2026-12-21 10:00:00 +08:00 = 1797818400；2026-12-20 23:30 +08 = 1797780600
        let t1: f64 = 1797818400.0;
        let t2: f64 = 1797780600.0;
        let t3: f64 = t1 - 86400.0 * 5.0;
        {
            let conn = Connection::open(&db).unwrap();
            conn.execute_batch(
                "ALTER TABLE sessions ADD COLUMN started_at REAL;
                 INSERT INTO sessions (id, model, input_tokens, output_tokens, estimated_cost_usd, actual_cost_usd, started_at) VALUES ('a','m',100,10,0.5,NULL,1797818400.0);
                 INSERT INTO sessions (id, model, input_tokens, output_tokens, estimated_cost_usd, actual_cost_usd, started_at) VALUES ('b','m',20,2,0.3,0.2,1797818500.0);
                 INSERT INTO sessions (id, model, input_tokens, output_tokens, estimated_cost_usd, actual_cost_usd, started_at) VALUES ('c','m',5,1,0.1,NULL,1797780600.0);
                 INSERT INTO sessions (id, model, input_tokens, output_tokens, estimated_cost_usd, actual_cost_usd, started_at) VALUES ('old','m',9,9,9.0,NULL,1700000000.0);",
            )
            .unwrap();
        }
        let _ = (t2, t3);
        let groups = vec![(db.clone(), ids(&["a", "b", "c", "old"]))];
        let now = 1797818400 + 3600;
        let days = daily(&groups, 3, now);
        assert_eq!(days.len(), 3);
        assert_eq!(days[2].day, "2026-12-21");
        assert_eq!(days[2].sessions, 2);
        assert!((days[2].cost_usd - 0.7).abs() < 1e-9);
        assert_eq!(days[2].input_tokens, 120);
        assert_eq!(days[1].day, "2026-12-20");
        assert_eq!(days[1].sessions, 1);
        assert_eq!(days[0].sessions, 0);
        let _ = std::fs::remove_file(&db);
    }

    #[test]
    fn machine_usage_counts_sessions_and_unattributed() {
        let home =
            std::env::temp_dir().join(format!("flowlens-usage-machine-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        let prof = home.join("profiles").join("laoliu");
        std::fs::create_dir_all(&prof).unwrap();
        let state_db = prof.join("state.db");
        {
            let conn = Connection::open(&state_db).unwrap();
            conn.execute_batch(
                "CREATE TABLE sessions (id TEXT PRIMARY KEY, model TEXT, input_tokens INTEGER, \
                 output_tokens INTEGER, cache_read_tokens INTEGER, cache_write_tokens INTEGER, \
                 reasoning_tokens INTEGER, estimated_cost_usd REAL, actual_cost_usd REAL, started_at REAL);",
            )
            .unwrap();
            let now = 1797818400.0;
            conn.execute_batch(&format!(
                "INSERT INTO sessions (id, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, started_at) \
                 VALUES ('s1','m',100,10,5,0,{now}), ('s2','m',20,2,0,0,{now}), ('old','m',9,9,0,0,1700000000);"
            ))
            .unwrap();
        }
        let board_dir = home.join("kanban").join("boards").join("dev");
        std::fs::create_dir_all(&board_dir).unwrap();
        let board_db = board_dir.join("kanban.db");
        {
            let conn = Connection::open(&board_db).unwrap();
            conn.execute_batch(
                "CREATE TABLE task_events (id INTEGER PRIMARY KEY, task_id TEXT, kind TEXT, payload TEXT, created_at INTEGER);
                 INSERT INTO task_events (task_id, kind, payload, created_at) \
                 VALUES ('t1','owner_admitted','{\"session_id\":\"s1\"}',0);",
            )
            .unwrap();
        }
        let now = 1797818400 + 3600;
        let r = machine_usage(&home, 3, now);
        assert_eq!(r.sessions, 2, "窗口内会话数");
        assert_eq!(r.attributed_sessions, 1);
        assert_eq!(r.unattributed_sessions, 1);
        assert_eq!(r.rows.len(), 3);
        assert_eq!(r.rows[2].input_tokens, 120);
        assert_eq!(r.rows[2].cache_read_tokens, 5);
        assert!(!r.cache_write_reported);
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn daily_clamps_window_and_handles_empty() {
        let out = daily(&[], 0, 1797818400);
        assert_eq!(out.len(), 1);
        let out = daily(&[], 200, 1797818400);
        assert_eq!(out.len(), 90);
        assert!(out.iter().all(|d| d.cost_usd == 0.0 && d.sessions == 0));
    }
}
