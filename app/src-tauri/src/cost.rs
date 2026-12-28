//! 费用归因（FlowLens-45）：只读。
//!
//! 数据口径与 `usage::daily`（体检「近 N 天成本趋势」）完全同源，保证
//! 「各维求和 = 日趋势总和」：
//!   - 会话集合：本看板 `task_events` 里 `kind='owner_admitted'` 的 (db, session_id)；
//!   - 时间窗口：与 `usage::daily(board, days)` 一致（TZ+8 的自然日，含 started_at 非空）；
//!   - 成本：`coalesce(actual_cost_usd, estimated_cost_usd, 0.0)`。
//!
//! 归属链：session → `request_id`（形如 `kanban:["dev","t_xxx",2448]`）→ task →
//!   assignee（任务负责人）/ project（看板任务 project_id → list_projects 名称）/ model（sessions.model）。
//! 无 request_id 或任务已删除的会话落到「(未归属)」，仍计入合计并归入模型维度。

use crate::hermes::{board_db_path, list_projects, open_ro};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

const TZ_OFFSET_SECS: i64 = 8 * 3600;
const SUCCESS_OUTCOMES: [&str; 5] = [
    "completed",
    "cancelled",
    "review_requested",
    "scheduled",
    "blocked",
];

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CostRow {
    pub key: String,
    pub cost_usd: f64,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub sessions: i64,
    pub tasks: i64,
    pub done_tasks: i64,
    pub failed_runs: i64,
    pub cost_per_done: Option<f64>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WasteRow {
    pub task_id: String,
    pub title: String,
    pub assignee: String,
    pub status: String,
    pub cost_usd: f64,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub sessions: i64,
    pub failed_runs: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CostReport {
    pub at: i64,
    pub days: u32,
    pub total: CostRow,
    pub by_assignee: Vec<CostRow>,
    pub by_model: Vec<CostRow>,
    pub by_project: Vec<CostRow>,
    pub waste: Vec<WasteRow>,
    pub err: String,
}

#[derive(Clone, Debug, Default)]
pub struct TaskMeta {
    pub title: String,
    pub assignee: String,
    pub status: String,
    pub project: String,
    pub failed_runs: i64,
}

#[derive(Clone, Debug)]
pub struct SessRow {
    pub db: String,
    pub sid: String,
    pub model: String,
    pub started_at: f64,
    pub input: i64,
    pub output: i64,
    pub cost: f64,
}

#[derive(Clone, Debug)]
pub struct Admission {
    pub db: String,
    pub sid: String,
    pub task_id: String,
}

fn day_index_of(ts: i64) -> i64 {
    (ts + TZ_OFFSET_SECS).div_euclid(86400)
}

/// 解析 `request_id`：`kanban:["dev","t_d64f6e68",2448]` → `t_d64f6e68`。
pub fn task_from_request_id(rid: &str) -> Option<String> {
    let rest = rid.strip_prefix("kanban:")?.trim();
    let v: serde_json::Value = serde_json::from_str(rest).ok()?;
    let arr = v.as_array()?;
    let tid = arr.get(1)?.as_str()?.trim();
    if tid.is_empty() {
        None
    } else {
        Some(tid.to_string())
    }
}

/// 从看板库取 owner_admitted 事件 → (db, session_id, task_id)。
pub fn read_admissions(conn: &Connection) -> Vec<Admission> {
    let mut out = Vec::new();
    let Ok(mut stmt) = conn
        .prepare("SELECT payload FROM task_events WHERE kind = 'owner_admitted' ORDER BY id ASC")
    else {
        return out;
    };
    let Ok(rows) = stmt.query_map([], |r| r.get::<_, Option<String>>(0)) else {
        return out;
    };
    for payload in rows.flatten().flatten() {
        let Ok(v) = serde_json::from_str::<serde_json::Value>(&payload) else {
            continue;
        };
        let db = v.get("db").and_then(|x| x.as_str()).unwrap_or("").trim();
        let sid = v
            .get("session_id")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .trim();
        if db.is_empty() || sid.is_empty() {
            continue;
        }
        let task_id = v
            .get("request_id")
            .and_then(|x| x.as_str())
            .and_then(task_from_request_id)
            .unwrap_or_default();
        out.push(Admission {
            db: db.to_string(),
            sid: sid.to_string(),
            task_id,
        });
    }
    out
}

/// 读任务元数据 + 失败 run 次数。
pub fn read_task_meta(conn: &Connection, board: &str) -> BTreeMap<String, TaskMeta> {
    let pnames: BTreeMap<String, String> = list_projects(board)
        .unwrap_or_default()
        .into_iter()
        .map(|p| (p.id, p.name))
        .collect();
    let mut failed: BTreeMap<String, i64> = BTreeMap::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT task_id, coalesce(outcome,'') FROM task_runs WHERE coalesce(outcome,'') != ''",
    ) {
        if let Ok(rows) =
            stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
        {
            for (tid, outcome) in rows.flatten() {
                if !SUCCESS_OUTCOMES.contains(&outcome.as_str()) {
                    *failed.entry(tid).or_insert(0) += 1;
                }
            }
        }
    }
    let mut out = BTreeMap::new();
    let Ok(mut stmt) = conn.prepare(
        "SELECT id, coalesce(title,''), coalesce(assignee,''), coalesce(status,''), \
         coalesce(project_id,'') FROM tasks",
    ) else {
        return out;
    };
    let Ok(rows) = stmt.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, String>(3)?,
            r.get::<_, String>(4)?,
        ))
    }) else {
        return out;
    };
    for (id, title, assignee, status, pid) in rows.flatten() {
        let project = if pid.is_empty() {
            String::new()
        } else {
            pnames.get(&pid).cloned().unwrap_or(pid)
        };
        let failed_runs = failed.get(&id).copied().unwrap_or(0);
        out.insert(
            id,
            TaskMeta {
                title,
                assignee,
                status,
                project,
                failed_runs,
            },
        );
    }
    out
}

/// 从关联的 state.db 读会话成本行（只读；列缺失时返回空）。
pub fn read_sessions(db: &str, ids: &[String]) -> Vec<SessRow> {
    let mut out = Vec::new();
    if ids.is_empty() {
        return out;
    }
    let path = std::path::Path::new(db);
    if !path.exists() {
        return out;
    }
    let Ok(conn) = open_ro(path) else {
        return out;
    };
    let q = vec!["?"; ids.len()].join(",");
    let sql = format!(
        "SELECT id, coalesce(model,''), started_at, coalesce(input_tokens,0), \
         coalesce(output_tokens,0), coalesce(coalesce(actual_cost_usd, estimated_cost_usd, 0.0), 0.0) \
         FROM sessions WHERE id IN ({q})"
    );
    let Ok(mut stmt) = conn.prepare(&sql) else {
        return out;
    };
    let Ok(rows) = stmt.query_map(rusqlite::params_from_iter(ids.iter()), |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, Option<f64>>(2)?,
            r.get::<_, i64>(3)?,
            r.get::<_, i64>(4)?,
            r.get::<_, f64>(5)?,
        ))
    }) else {
        return out;
    };
    for (sid, model, ts, input, output, cost) in rows.flatten() {
        let ts = ts.unwrap_or(0.0);
        out.push(SessRow {
            db: db.to_string(),
            sid,
            model,
            started_at: ts,
            input,
            output,
            cost,
        });
    }
    out
}

fn finalize(mut rows: Vec<CostRow>) -> Vec<CostRow> {
    for r in &mut rows {
        r.cost_per_done = if r.done_tasks > 0 {
            Some(r.cost_usd / r.done_tasks as f64)
        } else {
            None
        };
    }
    rows.sort_by(|a, b| {
        b.cost_usd
            .partial_cmp(&a.cost_usd)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| b.sessions.cmp(&a.sessions))
            .then_with(|| a.key.cmp(&b.key))
    });
    rows
}

/// 纯聚合：与 `usage::daily` 同一过滤口径（ts 非空、窗口内），按三维归属 + 无效开销排行。
pub fn aggregate(
    admissions: &[Admission],
    sessions: &[SessRow],
    tasks: &BTreeMap<String, TaskMeta>,
    days: u32,
    now_sec: i64,
    waste_limit: usize,
) -> CostReport {
    let days = days.clamp(1, 90);
    let today = day_index_of(now_sec);
    let first = today - (days as i64 - 1);
    // (db, sid) → task_id（优先取有 task 的那条；同一 session 多事件不重复计）
    let mut sess_task: BTreeMap<(String, String), String> = BTreeMap::new();
    for a in admissions {
        let key = (a.db.clone(), a.sid.clone());
        let e = sess_task.entry(key).or_default();
        if e.is_empty() && !a.task_id.is_empty() {
            *e = a.task_id.clone();
        }
    }
    let mut total = CostRow {
        key: "合计".to_string(),
        ..Default::default()
    };
    let mut by_assignee: BTreeMap<String, (CostRow, BTreeSet<String>)> = BTreeMap::new();
    let mut by_model: BTreeMap<String, (CostRow, BTreeSet<String>)> = BTreeMap::new();
    let mut by_project: BTreeMap<String, (CostRow, BTreeSet<String>)> = BTreeMap::new();
    let mut per_task: BTreeMap<String, WasteRow> = BTreeMap::new();
    let mut total_tasks: BTreeSet<String> = BTreeSet::new();
    let mut total_done: BTreeSet<String> = BTreeSet::new();
    let mut seen_sessions: BTreeSet<(String, String)> = BTreeSet::new();

    for s in sessions {
        let Some(tid) = sess_task.get(&(s.db.clone(), s.sid.clone())) else {
            continue;
        };
        if !seen_sessions.insert((s.db.clone(), s.sid.clone())) {
            continue;
        }
        let ts = if s.started_at > 1e12 {
            (s.started_at / 1000.0) as i64
        } else {
            s.started_at as i64
        };
        if s.started_at <= 0.0 && s.started_at.is_nan() {
            // 不存在的 started_at 由调用方以 0.0 表示 → 跳过（与 usage::daily 一致）
            continue;
        }
        if s.started_at <= 0.0 {
            continue;
        }
        let di = day_index_of(ts);
        if di < first || di > today {
            continue;
        }
        let meta = tasks.get(tid);
        let assignee = meta.map(|m| m.assignee.clone()).unwrap_or_default();
        let assignee_key = if assignee.trim().is_empty() {
            "(未分配)".to_string()
        } else {
            assignee
        };
        let model_key = if s.model.trim().is_empty() {
            "(未知模型)".to_string()
        } else {
            s.model.trim().to_string()
        };
        let project_key = meta
            .map(|m| m.project.clone())
            .filter(|p| !p.trim().is_empty())
            .unwrap_or_else(|| "(未归属项目)".to_string());
        let is_done = meta.map(|m| m.status == "done").unwrap_or(false);

        total.cost_usd += s.cost;
        total.input_tokens += s.input;
        total.output_tokens += s.output;
        total.sessions += 1;
        if !tid.is_empty() {
            total_tasks.insert(tid.clone());
        }
        if is_done && !tid.is_empty() {
            total_done.insert(tid.clone());
        }

        for (map, key) in [
            (&mut by_assignee, assignee_key.clone()),
            (&mut by_model, model_key.clone()),
            (&mut by_project, project_key.clone()),
        ] {
            let e = map.entry(key).or_insert_with(|| {
                (
                    CostRow {
                        key: String::new(),
                        ..Default::default()
                    },
                    BTreeSet::new(),
                )
            });
            e.0.cost_usd += s.cost;
            e.0.input_tokens += s.input;
            e.0.output_tokens += s.output;
            e.0.sessions += 1;
            if !tid.is_empty() {
                e.1.insert(tid.clone());
            }
        }
        if !tid.is_empty() {
            let w = per_task.entry(tid.clone()).or_insert_with(|| WasteRow {
                task_id: tid.clone(),
                title: meta.map(|m| m.title.clone()).unwrap_or_default(),
                assignee: assignee_key.clone(),
                status: meta.map(|m| m.status.clone()).unwrap_or_default(),
                ..Default::default()
            });
            w.cost_usd += s.cost;
            w.input_tokens += s.input;
            w.output_tokens += s.output;
            w.sessions += 1;
            w.failed_runs = meta.map(|m| m.failed_runs).unwrap_or(0);
        }
    }

    let mut finish =
        |map: BTreeMap<String, (CostRow, BTreeSet<String>)>, with_failed: bool| -> Vec<CostRow> {
            let mut rows = Vec::new();
            for (k, (mut r, tids)) in map {
                r.key = k;
                r.tasks = tids.len() as i64;
                r.done_tasks = tids
                    .iter()
                    .filter(|t| tasks.get(*t).map(|m| m.status == "done").unwrap_or(false))
                    .count() as i64;
                if with_failed {
                    r.failed_runs = tids
                        .iter()
                        .map(|t| tasks.get(t).map(|m| m.failed_runs).unwrap_or(0))
                        .sum();
                    total.failed_runs += r.failed_runs;
                }
                rows.push(r);
            }
            finalize(rows)
        };
    // 失败 run 数只挂到负责人维度，避免模型/项目维度重复口径
    let by_assignee = finish(by_assignee, true);
    let by_model = finish(by_model, false);
    let by_project = finish(by_project, false);

    total.tasks = total_tasks.len() as i64;
    total.done_tasks = total_done.len() as i64;
    total.cost_per_done = if total.done_tasks > 0 {
        Some(total.cost_usd / total.done_tasks as f64)
    } else {
        None
    };

    let mut waste: Vec<WasteRow> = per_task
        .into_values()
        // 本地自托管模型没有单价（cost=0）时，按 token 用量兜底排序，避免整块空掉
        .filter(|w| {
            w.status != "done" && (w.cost_usd > 0.0 || w.input_tokens + w.output_tokens > 0)
        })
        .collect();
    waste.sort_by(|a, b| {
        b.cost_usd
            .partial_cmp(&a.cost_usd)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| {
                (b.input_tokens + b.output_tokens).cmp(&(a.input_tokens + a.output_tokens))
            })
            .then_with(|| b.failed_runs.cmp(&a.failed_runs))
            .then_with(|| a.task_id.cmp(&b.task_id))
    });
    waste.truncate(waste_limit);

    CostReport {
        at: now_sec,
        days,
        total,
        by_assignee,
        by_model,
        by_project,
        waste,
        err: String::new(),
    }
}

pub fn empty(days: u32, now: i64, err: &str) -> CostReport {
    CostReport {
        at: now,
        days: days.clamp(1, 90),
        total: CostRow {
            key: "合计".to_string(),
            ..Default::default()
        },
        err: err.to_string(),
        ..Default::default()
    }
}

/// 扫描看板并归属：读库 → 读会话 → 聚合。全程只读。
pub fn scan(board: &str, days: u32) -> CostReport {
    let days = days.clamp(1, 90);
    let now = crate::failsig::now_sec();
    let bpath = match board_db_path(board) {
        Ok(p) => p,
        Err(e) => return empty(days, now, &e),
    };
    let Ok(bcon) = open_ro(&bpath) else {
        return empty(days, now, "看板库不可读（本机模式才可用）");
    };
    let adm = read_admissions(&bcon);
    let tasks = read_task_meta(&bcon, board);
    // 按 db 分组查会话
    let mut by_db: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for a in &adm {
        let ids = by_db.entry(a.db.clone()).or_default();
        if !ids.contains(&a.sid) {
            ids.push(a.sid.clone());
        }
    }
    let mut sessions: Vec<SessRow> = Vec::new();
    for (db, ids) in &by_db {
        sessions.extend(read_sessions(db, ids));
    }
    aggregate(&adm, &sessions, &tasks, days, now, 10)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn meta(assignee: &str, status: &str, project: &str, failed: i64) -> TaskMeta {
        TaskMeta {
            title: format!("任务 {assignee}"),
            assignee: assignee.to_string(),
            status: status.to_string(),
            project: project.to_string(),
            failed_runs: failed,
        }
    }

    fn sess(db: &str, sid: &str, model: &str, ts: f64, inp: i64, out: i64, cost: f64) -> SessRow {
        SessRow {
            db: db.to_string(),
            sid: sid.to_string(),
            model: model.to_string(),
            started_at: ts,
            input: inp,
            output: out,
            cost,
        }
    }

    #[test]
    fn request_id_parses_task() {
        assert_eq!(
            task_from_request_id("kanban:[\"dev\",\"t_d64f6e68\",2448]"),
            Some("t_d64f6e68".to_string())
        );
        assert_eq!(task_from_request_id("kanban:[\"dev\",\"\",1]"), None);
        assert_eq!(task_from_request_id("other"), None);
    }

    #[test]
    fn dims_sum_to_total() {
        let now = 1_800_000_000i64;
        let adm = vec![
            Admission {
                db: "/a.db".into(),
                sid: "s1".into(),
                task_id: "t1".into(),
            },
            Admission {
                db: "/a.db".into(),
                sid: "s2".into(),
                task_id: "t2".into(),
            },
            Admission {
                db: "/a.db".into(),
                sid: "s3".into(),
                task_id: "t3".into(),
            },
        ];
        let sessions = vec![
            sess(
                "/a.db",
                "s1",
                "deepseek-flash",
                now as f64 - 10.0,
                100,
                50,
                0.25,
            ),
            sess(
                "/a.db",
                "s2",
                "deepseek-flash",
                now as f64 - 20.0,
                200,
                80,
                0.50,
            ),
            sess("/a.db", "s3", "", now as f64 - 30.0, 10, 5, 0.125),
        ];
        let mut tasks = BTreeMap::new();
        tasks.insert("t1".to_string(), meta("manong", "done", "云枢", 0));
        tasks.insert("t2".to_string(), meta("jiucai", "blocked", "云枢", 3));
        // t3 不在看板里 → 落到「(未分配)」「(未归属项目)」
        let r = aggregate(&adm, &sessions, &tasks, 30, now, 10);
        assert!((r.total.cost_usd - 0.875).abs() < 1e-9);
        assert_eq!(r.total.sessions, 3);
        assert_eq!(r.total.input_tokens, 310);
        assert_eq!(r.total.done_tasks, 1);
        assert_eq!(r.total.failed_runs, 3);
        let sum = |rows: &[CostRow]| rows.iter().map(|x| x.cost_usd).sum::<f64>();
        assert!((sum(&r.by_assignee) - r.total.cost_usd).abs() < 1e-9);
        assert!((sum(&r.by_model) - r.total.cost_usd).abs() < 1e-9);
        assert!((sum(&r.by_project) - r.total.cost_usd).abs() < 1e-9);
        // 维度行内 token 求和同样一致
        for rows in [&r.by_assignee, &r.by_model, &r.by_project] {
            assert_eq!(
                rows.iter().map(|x| x.input_tokens).sum::<i64>(),
                r.total.input_tokens
            );
            assert_eq!(
                rows.iter().map(|x| x.sessions).sum::<i64>(),
                r.total.sessions
            );
        }
        let a = r.by_assignee.iter().find(|x| x.key == "manong").unwrap();
        assert!((a.cost_per_done.unwrap() - 0.25).abs() < 1e-9);
        let b = r.by_assignee.iter().find(|x| x.key == "jiucai").unwrap();
        assert!(b.cost_per_done.is_none(), "没有 done 任务时每卡成本为空");
        let m = r.by_model.iter().find(|x| x.key == "(未知模型)").unwrap();
        assert!((m.cost_usd - 0.125).abs() < 1e-9);
        assert!(r.by_project.iter().any(|x| x.key == "(未归属项目)"));
        let un = r.by_assignee.iter().find(|x| x.key == "(未分配)").unwrap();
        assert_eq!(un.tasks, 1);
    }

    #[test]
    fn waste_only_non_done_sorted_top_n() {
        let now = 1_800_000_000i64;
        let adm: Vec<Admission> = ["t1", "t2", "t3", "t4"]
            .iter()
            .map(|t| Admission {
                db: "/a.db".into(),
                sid: format!("s{t}"),
                task_id: t.to_string(),
            })
            .collect();
        let sessions = vec![
            sess("/a.db", "st1", "m", now as f64 - 1.0, 1, 1, 5.0),
            sess("/a.db", "st2", "m", now as f64 - 1.0, 1, 1, 1.0),
            sess("/a.db", "st3", "m", now as f64 - 1.0, 1, 1, 3.0),
            sess("/a.db", "st4", "m", now as f64 - 1.0, 1, 1, 2.0),
        ];
        let mut tasks = BTreeMap::new();
        tasks.insert("t1".to_string(), meta("a", "done", "", 0));
        tasks.insert("t2".to_string(), meta("b", "blocked", "", 2));
        tasks.insert("t3".to_string(), meta("c", "failed", "", 4));
        tasks.insert("t4".to_string(), meta("d", "running", "", 0));
        let r = aggregate(&adm, &sessions, &tasks, 30, now, 2);
        assert_eq!(r.waste.len(), 2);
        assert_eq!(r.waste[0].task_id, "t3", "done 任务不进无效开销");
        assert_eq!(r.waste[1].task_id, "t4");
        assert_eq!(r.waste[0].failed_runs, 4);
        assert_eq!(r.waste[0].status, "failed");
    }

    #[test]
    fn waste_zero_cost_falls_back_to_tokens() {
        let now = 1_800_000_000i64;
        let adm = vec![
            Admission {
                db: "/a.db".into(),
                sid: "s1".into(),
                task_id: "t1".into(),
            },
            Admission {
                db: "/a.db".into(),
                sid: "s2".into(),
                task_id: "t2".into(),
            },
        ];
        let sessions = vec![
            sess("/a.db", "s1", "local", now as f64 - 1.0, 10, 5, 0.0),
            sess("/a.db", "s2", "local", now as f64 - 1.0, 900, 100, 0.0),
        ];
        let mut tasks = BTreeMap::new();
        tasks.insert("t1".to_string(), meta("a", "blocked", "", 1));
        tasks.insert("t2".to_string(), meta("b", "failed", "", 2));
        let r = aggregate(&adm, &sessions, &tasks, 30, now, 10);
        assert_eq!(r.waste.len(), 2, "零成本但有用量也要进无效开销排行");
        assert_eq!(r.waste[0].task_id, "t2", "按 token 用量降序");
        assert!(r.total.cost_usd.abs() < 1e-12);
    }

    #[test]
    fn window_filter_matches_daily_and_empty_is_empty() {
        let now = 1_800_000_000i64;
        let adm = vec![Admission {
            db: "/a.db".into(),
            sid: "old".into(),
            task_id: "t1".into(),
        }];
        let sessions = vec![
            sess(
                "/a.db",
                "old",
                "m",
                now as f64 - 45.0 * 86400.0,
                10,
                10,
                3.0,
            ),
            sess("/a.db", "nos", "m", 0.0, 10, 10, 4.0),
        ];
        let tasks = BTreeMap::new();
        let r = aggregate(&adm, &sessions, &tasks, 30, now, 10);
        assert_eq!(r.total.sessions, 0, "窗口外/无 started_at 不计入");
        assert!((r.total.cost_usd).abs() < 1e-12);
        assert!(r.by_assignee.is_empty() && r.waste.is_empty());
    }

    #[test]
    fn scan_on_missing_board_reports_err() {
        let r = scan("flowlens-no-such-board-xyz", 30);
        assert!(!r.err.is_empty());
        assert_eq!(r.total.sessions, 0);
    }

    #[test]
    fn scan_rejects_board_path_traversal() {
        for bad in ["../evil", "a/b", ".."] {
            let r = scan(bad, 30);
            assert!(
                r.err.contains("看板"),
                "应返回看板路径不合法：{bad} -> {}",
                r.err
            );
            assert_eq!(r.total.sessions, 0);
        }
    }

    #[test]
    fn read_admissions_and_meta_from_conn() {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(
            "CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT, assignee TEXT, status TEXT, project_id TEXT);
             CREATE TABLE task_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT, outcome TEXT);
             CREATE TABLE task_events (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, payload TEXT);
             INSERT INTO tasks VALUES ('t_a','A','manong','done','');
             INSERT INTO task_runs (task_id,outcome) VALUES ('t_a','completed'),('t_a','crashed'),('t_a','reclaimed');
             INSERT INTO task_events (kind,payload) VALUES ('owner_admitted','{\"db\":\"/x.db\",\"session_id\":\"s1\",\"request_id\":\"kanban:[\\\"dev\\\",\\\"t_a\\\",9]\"}');
             INSERT INTO task_events (kind,payload) VALUES ('owner_admitted','not json');",
        )
        .unwrap();
        let adm = read_admissions(&c);
        assert_eq!(adm.len(), 1);
        assert_eq!(adm[0].task_id, "t_a");
        let m = read_task_meta(&c, "flowlens-no-such-board-xyz");
        assert_eq!(m.get("t_a").unwrap().failed_runs, 2, "completed 不算失败");
    }
}
