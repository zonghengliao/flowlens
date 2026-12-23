//! 全局检索（只读）：跨全部看板，包含已归档任务，匹配任务字段 / 评论 / 事件 / 运行记录。
//! 只开只读连接，不改任何看板数据；单个看板读失败不影响其它看板。
use crate::hermes;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap};

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GlobalHit {
    pub board: String,
    pub project: String,
    pub project_name: String,
    pub id: String,
    pub title: String,
    pub status: String,
    pub assignee: String,
    pub priority: i64,
    pub created_at: i64,
    pub completed_at: i64,
    pub archived: bool,
    pub matched_in: Vec<String>,
    pub snippet: String,
}

struct Meta {
    id: String,
    title: String,
    status: String,
    assignee: String,
    priority: i64,
    project: String,
    created_at: i64,
    completed_at: i64,
}

fn clip(s: &str, max_chars: usize) -> String {
    let mut out: String = s.chars().take(max_chars).collect();
    if s.chars().count() > max_chars {
        out.push('…');
    }
    out.replace(['\n', '\r', '\t'], " ")
}

fn like_pattern(q: &str) -> String {
    let escaped = q
        .replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_");
    format!("%{escaped}%")
}

fn contains(hay: &str, needle_lower: &str) -> bool {
    hay.to_lowercase().contains(needle_lower)
}

fn load_meta(con: &Connection, id: &str) -> Option<Meta> {
    con.query_row(
        "SELECT id, title, status, coalesce(assignee,''), coalesce(priority,0), \
                coalesce(project_id,''), coalesce(created_at,0), coalesce(completed_at,0) \
         FROM tasks WHERE id=?1",
        params![id],
        |r| {
            Ok(Meta {
                id: r.get(0)?,
                title: r.get(1)?,
                status: r.get(2)?,
                assignee: r.get(3)?,
                priority: r.get(4)?,
                project: r.get(5)?,
                created_at: r.get(6)?,
                completed_at: r.get(7)?,
            })
        },
    )
    .ok()
}

fn push_hit(
    hits: &mut HashMap<String, (Meta, BTreeSet<String>, String)>,
    con: &Connection,
    id: &str,
    field: &str,
    snippet: &str,
) {
    if id.is_empty() {
        return;
    }
    let entry = hits.entry(id.to_string()).or_insert_with(|| {
        let meta = load_meta(con, id).unwrap_or(Meta {
            id: id.to_string(),
            title: id.to_string(),
            status: String::new(),
            assignee: String::new(),
            priority: 0,
            project: String::new(),
            created_at: 0,
            completed_at: 0,
        });
        (meta, BTreeSet::new(), String::new())
    });
    if !field.is_empty() {
        entry.1.insert(field.to_string());
    }
    if !snippet.trim().is_empty() && entry.2.trim().is_empty() {
        entry.2 = clip(snippet.trim(), 140);
    }
}

fn has_table(con: &Connection, name: &str) -> bool {
    con.query_row(
        "SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?1",
        params![name],
        |r| r.get::<_, i64>(0),
    )
    .map(|n| n > 0)
    .unwrap_or(false)
}

/// 在单个看板连接里检索；`projects` 是项目 id → 项目名。
pub fn search_conn(
    con: &Connection,
    board: &str,
    projects: &HashMap<String, String>,
    q: &str,
    limit: usize,
) -> Result<Vec<GlobalHit>, String> {
    let needle = q.trim().to_lowercase();
    if needle.is_empty() || limit == 0 {
        return Ok(Vec::new());
    }
    let pat = like_pattern(q.trim());
    let mut raw: HashMap<String, (Meta, BTreeSet<String>, String)> = HashMap::new();

    if has_table(con, "tasks") {
        let sql = "SELECT id, title, coalesce(body,''), coalesce(assignee,''), \
                          coalesce(result,''), coalesce(last_failure_error,'') \
                   FROM tasks \
                   WHERE title LIKE ?1 ESCAPE '\\' OR id LIKE ?1 ESCAPE '\\' \
                      OR coalesce(body,'') LIKE ?1 ESCAPE '\\' \
                      OR coalesce(assignee,'') LIKE ?1 ESCAPE '\\' \
                      OR coalesce(result,'') LIKE ?1 ESCAPE '\\' \
                      OR coalesce(last_failure_error,'') LIKE ?1 ESCAPE '\\' \
                   ORDER BY coalesce(created_at,0) DESC LIMIT 300";
        if let Ok(mut stmt) = con.prepare(sql) {
            if let Ok(rows) = stmt.query_map(params![pat], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, String>(5)?,
                ))
            }) {
                for (id, title, body, assignee, result, err) in rows.flatten() {
                    // 逐个字段判断命中原因，片段取命中的字段
                    let fields = [
                        ("编号", id.as_str()),
                        ("标题", title.as_str()),
                        ("正文", body.as_str()),
                        ("负责人", assignee.as_str()),
                        ("结果", result.as_str()),
                        ("失败原因", err.as_str()),
                    ];
                    let mut any = false;
                    for (label, val) in fields {
                        if !val.is_empty() && contains(val, &needle) {
                            any = true;
                            let snip = if label == "正文" || label == "结果" || label == "失败原因"
                            {
                                val
                            } else {
                                ""
                            };
                            push_hit(&mut raw, con, &id, label, snip);
                        }
                    }
                    if !any {
                        // SQLite LIKE 对大小写不敏感，极少数场景可能只在 SQL 命中
                        push_hit(&mut raw, con, &id, "任务", "");
                    }
                }
            }
        }
    }

    if has_table(con, "task_comments") {
        let sql = "SELECT c.task_id, coalesce(c.body,''), coalesce(c.author,'') \
                   FROM task_comments c \
                   WHERE coalesce(c.body,'') LIKE ?1 ESCAPE '\\' \
                      OR coalesce(c.author,'') LIKE ?1 ESCAPE '\\' \
                   ORDER BY coalesce(c.created_at,0) DESC LIMIT 160";
        if let Ok(mut stmt) = con.prepare(sql) {
            if let Ok(rows) = stmt.query_map(params![pat], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                ))
            }) {
                for (tid, body, author) in rows.flatten() {
                    let snip = if contains(&body, &needle) {
                        body
                    } else {
                        author
                    };
                    push_hit(&mut raw, con, &tid, "评论", &snip);
                }
            }
        }
    }

    if has_table(con, "task_events") {
        let sql = "SELECT task_id, coalesce(kind,''), coalesce(payload,'') FROM task_events \
                   WHERE kind != 'heartbeat' AND coalesce(payload,'') LIKE ?1 ESCAPE '\\' \
                   ORDER BY id DESC LIMIT 160";
        if let Ok(mut stmt) = con.prepare(sql) {
            if let Ok(rows) = stmt.query_map(params![pat], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                ))
            }) {
                for (tid, kind, payload) in rows.flatten() {
                    let label = if kind.is_empty() {
                        "事件".to_string()
                    } else {
                        format!("事件:{kind}")
                    };
                    push_hit(&mut raw, con, &tid, &label, &payload);
                }
            }
        }
    }

    if has_table(con, "task_runs") {
        let sql = "SELECT task_id, coalesce(summary,''), coalesce(error,''), coalesce(profile,'') \
                   FROM task_runs \
                   WHERE coalesce(summary,'') LIKE ?1 ESCAPE '\\' \
                      OR coalesce(error,'') LIKE ?1 ESCAPE '\\' \
                      OR coalesce(profile,'') LIKE ?1 ESCAPE '\\' \
                   ORDER BY started_at DESC LIMIT 160";
        if let Ok(mut stmt) = con.prepare(sql) {
            if let Ok(rows) = stmt.query_map(params![pat], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                ))
            }) {
                for (tid, summary, error, profile) in rows.flatten() {
                    let snip = if contains(&summary, &needle) {
                        summary
                    } else if contains(&error, &needle) {
                        error
                    } else {
                        profile
                    };
                    push_hit(&mut raw, con, &tid, "运行记录", &snip);
                }
            }
        }
    }

    let mut out: Vec<GlobalHit> = raw
        .into_values()
        .map(|(m, fields, snippet)| {
            let archived = m.status == "archived";
            let pname = projects.get(&m.project).cloned().unwrap_or_else(|| {
                if m.project.is_empty() {
                    "未归属项目".into()
                } else {
                    m.project.clone()
                }
            });
            let mut matched_in: Vec<String> = fields.into_iter().collect();
            if matched_in.is_empty() {
                matched_in.push("任务".into());
            }
            if !pname.is_empty()
                && contains(&pname, &needle)
                && !matched_in.iter().any(|f| f == "项目")
            {
                matched_in.push("项目".into());
            }
            GlobalHit {
                board: board.to_string(),
                project: m.project,
                project_name: pname,
                id: m.id,
                title: m.title,
                status: m.status,
                assignee: m.assignee,
                priority: m.priority,
                created_at: m.created_at,
                completed_at: m.completed_at,
                archived,
                matched_in,
                snippet,
            }
        })
        .collect();

    sort_hits(&mut out, q);
    out.truncate(limit);
    Ok(out)
}

/// 相关性打分：编号完全匹配 > 编号前缀 > 标题 > 负责人/项目名 > 正文/评论/事件/运行记录。
/// 用于抵消「只按时间排序」把精确命中挤出前 80 条的问题。
fn relevance(h: &GlobalHit, needle_lower: &str) -> u8 {
    let id = h.id.to_lowercase();
    if id == needle_lower {
        return 5;
    }
    if !id.is_empty() && id.starts_with(needle_lower) {
        return 4;
    }
    if h.title.to_lowercase().contains(needle_lower) {
        return 3;
    }
    if h.assignee.to_lowercase().contains(needle_lower)
        || h.project_name.to_lowercase().contains(needle_lower)
        || h.matched_in.iter().any(|f| f == "负责人" || f == "项目")
    {
        return 2;
    }
    1
}

fn sort_hits(hits: &mut [GlobalHit], needle: &str) {
    let needle_lower = needle.trim().to_lowercase();
    hits.sort_by(|a, b| {
        relevance(b, &needle_lower)
            .cmp(&relevance(a, &needle_lower))
            .then(a.archived.cmp(&b.archived))
            .then(
                b.completed_at
                    .max(b.created_at)
                    .cmp(&a.completed_at.max(a.created_at)),
            )
            .then(a.board.cmp(&b.board))
            .then(a.id.cmp(&b.id))
    });
}

/// 全看板 + 归档检索：遍历本机全部 kanban 看板，返回合并结果（最多 `limit` 条）。
pub fn global_search(q: &str, limit: u32) -> Result<Vec<GlobalHit>, String> {
    let needle = q.trim();
    if needle.is_empty() {
        return Ok(Vec::new());
    }
    let cap = (limit as usize).clamp(1, 500);
    let boards = hermes::list_boards()?;
    let mut all: Vec<GlobalHit> = Vec::new();
    for b in boards {
        let db = std::path::Path::new(&b.path);
        let Ok(con) = hermes::open_ro(db) else {
            continue;
        };
        let mut pnames: HashMap<String, String> = HashMap::new();
        if let Ok(ps) = hermes::list_projects(&b.slug) {
            for p in ps {
                pnames.insert(p.id, if p.name.is_empty() { p.slug } else { p.name });
            }
        }
        // 不能先按 cap 截断单个看板：否则某个看板里排在 cap 之外的精确编号命中永远进不了全局前 cap。
        if let Ok(mut hits) = search_conn(&con, &b.slug, &pnames, needle, usize::MAX) {
            all.append(&mut hits);
        }
    }
    sort_hits(&mut all, needle);
    all.truncate(cap);
    Ok(all)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> Connection {
        let con = Connection::open_in_memory().unwrap();
        con.execute_batch(
            "CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT, body TEXT, assignee TEXT, status TEXT, priority INTEGER, project_id TEXT, created_at INTEGER, completed_at INTEGER, result TEXT, last_failure_error TEXT);
             CREATE TABLE task_comments (id INTEGER PRIMARY KEY, task_id TEXT, author TEXT, body TEXT, created_at INTEGER);
             CREATE TABLE task_events (id INTEGER PRIMARY KEY, task_id TEXT, kind TEXT, payload TEXT, created_at INTEGER);
             CREATE TABLE task_runs (id INTEGER PRIMARY KEY, task_id TEXT, summary TEXT, error TEXT, profile TEXT, started_at INTEGER);",
        )
        .unwrap();
        con.execute_batch(
            "INSERT INTO tasks VALUES ('t_active','修复账务导出','正文里提到 结账 校验','manong','running',2,'cloudpivot',5000,0,'','');
             INSERT INTO tasks VALUES ('t_arch','旧发布流程说明','历史结账说明','laoliu','archived',0,'cloudpivot',1000,2000,'','');
             INSERT INTO tasks VALUES ('t_other','库存盘点','','frontend-developer','done',1,'erp',3000,4000,'','');
             INSERT INTO task_comments VALUES (1,'t_other','laoliu','这里也涉及结账校验','');
             INSERT INTO task_events VALUES (1,'t_active','owner_admitted','{\"note\":\"Inventory 结账\"}',0);
             INSERT INTO task_runs VALUES (1,'t_other','跑完 Inventory 结账','','','');",
        )
        .unwrap();
        con
    }

    fn projects() -> HashMap<String, String> {
        let mut m = HashMap::new();
        m.insert("cloudpivot".to_string(), "云枢".to_string());
        m.insert("erp".to_string(), "ERP".to_string());
        m
    }

    #[test]
    fn searches_tasks_comments_events_runs_and_archived() {
        let con = fixture();
        let hits = search_conn(&con, "dev", &projects(), "结账", 20).unwrap();
        let ids: Vec<&str> = hits.iter().map(|h| h.id.as_str()).collect();
        assert!(ids.contains(&"t_active"), "标题/正文命中：{ids:?}");
        assert!(ids.contains(&"t_arch"), "归档任务也必须命中：{ids:?}");
        assert!(ids.contains(&"t_other"), "评论/运行命中：{ids:?}");
        let arch = hits.iter().find(|h| h.id == "t_arch").unwrap();
        assert!(arch.archived);
        assert_eq!(arch.project_name, "云枢");
        let other = hits.iter().find(|h| h.id == "t_other").unwrap();
        assert!(other.matched_in.iter().any(|f| f == "评论"));
        assert!(other.matched_in.iter().any(|f| f == "运行记录"));
        let active = hits.iter().find(|h| h.id == "t_active").unwrap();
        assert!(!active.archived);
        assert!(active.matched_in.iter().any(|f| f == "正文"));
    }

    #[test]
    fn case_insensitive_and_no_match() {
        let con = fixture();
        let hits = search_conn(&con, "dev", &projects(), "INVENTORY", 20).unwrap();
        assert!(hits.iter().any(|h| h.id == "t_other"));
        assert!(search_conn(&con, "dev", &projects(), "绝对不存在的词", 20)
            .unwrap()
            .is_empty());
        assert!(search_conn(&con, "dev", &projects(), "   ", 20)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn exact_id_first_and_limit_applies() {
        let con = fixture();
        let hits = search_conn(&con, "dev", &projects(), "t_arch", 10).unwrap();
        assert_eq!(hits.first().map(|h| h.id.as_str()), Some("t_arch"));
        let one = search_conn(&con, "dev", &projects(), "结账", 1).unwrap();
        assert_eq!(one.len(), 1);
    }

    #[test]
    fn relevance_beats_recency_and_archived_penalty() {
        let con = fixture();
        // 新建一条最新但只在正文命中的任务，精确编号命中仍须排第一
        con.execute(
            "INSERT INTO tasks VALUES ('t_new','无关标题','正文里也有结账','manong','done',2,'cloudpivot',9999,9999,'','')",
            [],
        )
        .unwrap();
        let hits = search_conn(&con, "dev", &projects(), "t_active", 10).unwrap();
        assert_eq!(hits.first().map(|h| h.id.as_str()), Some("t_active"));
        // 搜索「结账」：标题/正文都有多个，但排序必须稳定且归档靠后
        let hits = search_conn(&con, "dev", &projects(), "结账", 10).unwrap();
        let arch_idx = hits.iter().position(|h| h.archived).unwrap();
        assert!(
            hits[..arch_idx].iter().all(|h| !h.archived),
            "归档必须排非归档之后"
        );
        // 标题命中优先于仅正文命中
        let hits = search_conn(&con, "dev", &projects(), "修复账务导出", 10).unwrap();
        assert_eq!(hits.first().map(|h| h.id.as_str()), Some("t_active"));
    }

    #[test]
    fn relevance_order_is_id_prefix_then_title_then_other() {
        let mk = |id: &str, title: &str, assignee: &str, project_name: &str| GlobalHit {
            board: "dev".into(),
            project: "p".into(),
            project_name: project_name.into(),
            id: id.into(),
            title: title.into(),
            status: "done".into(),
            assignee: assignee.into(),
            priority: 0,
            created_at: 10,
            completed_at: 0,
            archived: false,
            matched_in: vec![],
            snippet: String::new(),
        };
        let mut hits = vec![
            mk("t_other", "正文无关", "", "未归属项目"),
            mk("foo99", "标题无关", "", "未归属项目"),
            mk("foo", "标题无关", "", "未归属项目"),
            mk("t_zzz", "包含 foo 的标题", "", "未归属项目"),
            mk("t_aaa", "无关", "foo-owner", "未归属项目"),
        ];
        sort_hits(&mut hits, "foo");
        let ids: Vec<&str> = hits.iter().map(|h| h.id.as_str()).collect();
        assert_eq!(ids[0], "foo", "编号完全匹配优先：{ids:?}");
        assert_eq!(ids[1], "foo99", "编号前缀优先：{ids:?}");
        assert_eq!(ids[2], "t_zzz", "标题命中优先于负责人：{ids:?}");
        assert_eq!(ids[3], "t_aaa", "负责人命中优先于正文：{ids:?}");
        assert_eq!(ids[4], "t_other");
    }
}
