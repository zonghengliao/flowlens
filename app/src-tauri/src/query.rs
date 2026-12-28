//! 只读查询台（FlowLens-48）：本机模式对两个只读连接执行单条 SELECT。
//!
//! 守卫（四道，全部在本文件里，便于单测）：
//!   1. 只允许 `SELECT` 开头；不允许 `;` 分隔多语句；禁 `PRAGMA/ATTACH/DETACH/VACUUM`
//!      与所有写语句关键字（INSERT/UPDATE/DELETE/DROP/ALTER/CREATE/REPLACE/REINDEX/
//!      ANALYZE/BEGIN/COMMIT/ROLLBACK/SAVEPOINT/RELEASE/LOAD_EXTENSION）。
//!   2. 连接用 `SQLITE_OPEN_READ_ONLY` + `PRAGMA query_only=ON`（复用 `hermes::open_ro`）。
//!   3. 结果行数硬上限 [`MAX_ROWS`]（200 行），超出只标 `truncated` 不再取。
//!   4. 2 秒超时：另起看门狗线程，到点调 `InterruptHandle::interrupt()` 打断正在执行的语句。
//! 只开放两个库：当前看板的 `kanban.db`（`target = "board"`）与当前 profile 的项目库
//! `~/.hermes/profiles/<profile>/projects.db`（`target = "projects"`）。远程模式由 lib.rs 的 `require_local_mode` 直接拒绝。

use crate::hermes::{board_db_path, hermes_home, open_ro};
use rusqlite::types::ValueRef;
use rusqlite::{Connection, ErrorCode};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc};
use std::thread;
use std::time::{Duration, Instant};

/// 结果最多返回的行数（硬上限，超出部分不取，只标 `truncated`）。
pub const MAX_ROWS: usize = 200;
/// 单条语句执行超时（毫秒）。
pub const TIMEOUT_MS: u64 = 2000;

/// 出现在任何位置都拒绝的关键字（按「完整词」比较，大小写不敏感）。
pub const FORBIDDEN: [&str; 19] = [
    "pragma",
    "attach",
    "detach",
    "vacuum",
    "insert",
    "update",
    "delete",
    "drop",
    "alter",
    "create",
    "replace",
    "reindex",
    "analyze",
    "begin",
    "commit",
    "rollback",
    "savepoint",
    "release",
    "load_extension",
];

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct QueryResult {
    /// 执行时刻（unix 秒）
    pub at: i64,
    /// `board` | `projects`
    pub target: String,
    /// 给人看的数据源名（如「看板库 · dev」）
    pub db_label: String,
    /// 实际执行的 SQL（去尾分号后）
    pub sql: String,
    pub columns: Vec<String>,
    pub rows: Vec<Vec<String>>,
    pub row_count: usize,
    /// 行数超过 [`MAX_ROWS`]，只返回前 200 行
    pub truncated: bool,
    pub elapsed_ms: u64,
    /// 非空即失败（校验不通过 / 超时 / SQLite 报错）
    pub err: String,
}

pub fn now_sec() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// 校验失败 / 远程拒绝时返回的空结果（只带错误文案）。
pub fn failed(target: &str, sql: &str, err: &str) -> QueryResult {
    QueryResult {
        at: now_sec(),
        target: target.to_string(),
        db_label: db_label(target, ""),
        sql: sql.trim().to_string(),
        err: err.to_string(),
        ..Default::default()
    }
}

/// 把用户输入的 SQL 收紧成「单条 SELECT」：去首尾空白、去开头的 `--` 注释行、去尾部 `;`。
pub fn normalize_sql(sql: &str) -> String {
    let mut s = sql.trim();
    // 去掉开头的 -- 注释行与 /* */ 块注释（只看开头，避免误伤字符串字面量里的 /*）
    loop {
        if let Some(rest) = s.strip_prefix("--") {
            s = match rest.find('\n') {
                Some(i) => rest[i + 1..].trim_start(),
                None => "",
            };
            continue;
        }
        if let Some(rest) = s.strip_prefix("/*") {
            s = match rest.find("*/") {
                Some(i) => rest[i + 2..].trim_start(),
                None => return s.to_string(),
            };
            continue;
        }
        break;
    }
    s.trim().trim_end_matches(';').trim().to_string()
}

fn is_word_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
}

/// 按「完整词」检查禁用关键字（`updated_at` 不算 `update`）。
pub fn forbidden_word(sql: &str) -> Option<String> {
    let lower = sql.to_ascii_lowercase();
    let bs = lower.as_bytes();
    let mut i = 0usize;
    while i < bs.len() {
        if !is_word_char(bs[i] as char) {
            i += 1;
            continue;
        }
        let start = i;
        while i < bs.len() && is_word_char(bs[i] as char) {
            i += 1;
        }
        let w = &lower[start..i];
        if FORBIDDEN.contains(&w) {
            return Some(w.to_string());
        }
    }
    None
}

/// 硬校验：通过则返回收紧后的 SQL，否则返回中文原因。
pub fn check_sql(sql: &str) -> Result<String, String> {
    let s = normalize_sql(sql);
    if s.is_empty() {
        return Err("请输入 SQL（只允许单条 SELECT）".to_string());
    }
    let first = s
        .split(|c: char| c.is_whitespace() || c == '(')
        .find(|w| !w.is_empty())
        .unwrap_or("");
    if !first.eq_ignore_ascii_case("select") {
        return Err(format!(
            "只允许单条 SELECT（不支持以 {} 开头的语句）",
            first.to_ascii_uppercase()
        ));
    }
    if s.contains(';') {
        return Err("只允许单条 SELECT，不要带分号或多条语句".to_string());
    }
    if let Some(w) = forbidden_word(&s) {
        return Err(format!(
            "SQL 里不能出现关键字 {}（只读查询台只允许 SELECT）",
            w.to_ascii_uppercase()
        ));
    }
    Ok(s)
}

/// 项目库按 profile 存放（`~/.hermes/profiles/<profile>/projects.db`）；FlowLens 跟随
/// `HERMES_PROFILE`，未设置时按本机实际跑的 `laoliu`。
pub fn profile_name() -> String {
    std::env::var("HERMES_PROFILE")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "laoliu".to_string())
}

/// 数据源名（给人看）。
pub fn db_label(target: &str, board: &str) -> String {
    match target {
        "board" if !board.is_empty() => format!("看板库 · {board}"),
        "board" => "看板库".to_string(),
        "projects" => format!("项目库 · profiles/{}/projects.db", profile_name()),
        other => format!("未知数据源 · {other}"),
    }
}

/// 数据源 → 数据库文件路径。只开放看板库与项目库。
pub fn resolve_db(target: &str, board: &str) -> Result<PathBuf, String> {
    match target {
        "board" => {
            if board.trim().is_empty() {
                return Err("缺少 board（看板名）".to_string());
            }
            // 统一路径安全校验：只允许单一路径组件且结果必须落在 Hermes kanban 根下。
            board_db_path(board)
        }
        "projects" => Ok(hermes_home()
            .join("profiles")
            .join(profile_name())
            .join("projects.db")),
        other => Err(format!(
            "未知数据源：{other}（只开放 board 看板库与 projects 项目库）"
        )),
    }
}

fn is_interrupted(e: &rusqlite::Error) -> bool {
    matches!(
        e,
        rusqlite::Error::SqliteFailure(ffi, _) if ffi.code == ErrorCode::OperationInterrupted
    )
}

fn map_err(e: rusqlite::Error, timed_out: bool) -> String {
    if timed_out || is_interrupted(&e) {
        format!(
            "执行超时：超过 {} 毫秒已中止（请加 WHERE 条件或聚合后再查）",
            TIMEOUT_MS
        )
    } else {
        format!("执行失败：{e}")
    }
}

fn cell(v: ValueRef<'_>) -> String {
    match v {
        ValueRef::Null => String::new(),
        ValueRef::Integer(i) => i.to_string(),
        ValueRef::Real(f) => format!("{f}"),
        ValueRef::Text(t) => String::from_utf8_lossy(t).into_owned(),
        ValueRef::Blob(b) => format!("<{} bytes>", b.len()),
    }
}

/// 在已打开的只读连接上执行：取列名 + 最多 [`MAX_ROWS`] 行 + 超时看门狗。
pub fn run_on(
    conn: &Connection,
    sql: &str,
) -> Result<(Vec<String>, Vec<Vec<String>>, bool), String> {
    let timed_out = Arc::new(AtomicBool::new(false));
    let (tx, rx) = mpsc::channel::<()>();
    let ih = conn.get_interrupt_handle();
    let flag = timed_out.clone();
    let killer = thread::spawn(move || {
        if rx.recv_timeout(Duration::from_millis(TIMEOUT_MS)).is_err() {
            flag.store(true, Ordering::SeqCst);
            ih.interrupt();
        }
    });
    let res = (|| -> Result<(Vec<String>, Vec<Vec<String>>, bool), String> {
        let mut stmt = conn.prepare(sql).map_err(|e| map_err(e, false))?;
        let cols: Vec<String> = stmt.column_names().map(|s| s.to_string()).collect();
        let mut rows: Vec<Vec<String>> = Vec::new();
        let mut truncated = false;
        let mut iter = stmt.query([]).map_err(|e| map_err(e, false))?;
        loop {
            let next = iter
                .next()
                .map_err(|e| map_err(e, timed_out.load(Ordering::SeqCst)));
            match next {
                Ok(Some(row)) => {
                    if rows.len() >= MAX_ROWS {
                        truncated = true;
                        break;
                    }
                    let mut out = Vec::with_capacity(cols.len());
                    for i in 0..cols.len() {
                        out.push(cell(row.get_ref(i).map_err(|e| map_err(e, false))?));
                    }
                    rows.push(out);
                }
                Ok(None) => break,
                Err(e) => return Err(e),
            }
        }
        Ok((cols, rows, truncated))
    })();
    let _ = tx.send(());
    let _ = killer.join();
    res
}

/// 对外入口：校验 → 解析数据源 → 只读打开 → 执行。任何失败都放进 `err`，不 panic。
pub fn run_query(target: &str, board: &str, sql: &str) -> QueryResult {
    let t0 = Instant::now();
    let label = db_label(target, board);
    let mut out = QueryResult {
        at: now_sec(),
        target: target.to_string(),
        db_label: label,
        sql: sql.trim().to_string(),
        ..Default::default()
    };
    let checked = match check_sql(sql) {
        Ok(s) => s,
        Err(e) => {
            out.err = e;
            return out;
        }
    };
    out.sql = checked.clone();
    let path = match resolve_db(target, board) {
        Ok(p) => p,
        Err(e) => {
            out.err = e;
            return out;
        }
    };
    let conn = match open_ro(&path) {
        Ok(c) => c,
        Err(e) => {
            out.err = e;
            out.elapsed_ms = t0.elapsed().as_millis() as u64;
            return out;
        }
    };
    match run_on(&conn, &checked) {
        Ok((cols, rows, truncated)) => {
            out.row_count = rows.len();
            out.columns = cols;
            out.rows = rows;
            out.truncated = truncated;
        }
        Err(e) => out.err = e,
    }
    out.elapsed_ms = t0.elapsed().as_millis() as u64;
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp_db(tag: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!(
            "flowlens-query-test-{}-{}.db",
            tag,
            std::process::id()
        ));
        let _ = std::fs::remove_file(&p);
        p
    }

    fn seeded(tag: &str) -> PathBuf {
        let p = tmp_db(tag);
        let c = Connection::open(&p).unwrap();
        c.execute_batch(
            "CREATE TABLE tasks (id TEXT, title TEXT, n INTEGER, score REAL, note TEXT);",
        )
        .unwrap();
        for i in 0..5 {
            c.execute(
                "INSERT INTO tasks VALUES (?1, ?2, ?3, ?4, ?5)",
                rusqlite::params![
                    format!("t_{i}"),
                    format!("任务 {i}"),
                    i,
                    i as f64 / 2.0,
                    if i == 1 { None } else { Some("ok") }
                ],
            )
            .unwrap();
        }
        p
    }

    #[test]
    fn check_sql_accepts_select_and_trims() {
        assert_eq!(check_sql("  select 1  ").unwrap(), "select 1");
        assert_eq!(
            check_sql("SELECT * FROM tasks;").unwrap(),
            "SELECT * FROM tasks"
        );
        assert_eq!(
            check_sql("-- 注释\nselect id from tasks").unwrap(),
            "select id from tasks"
        );
        assert_eq!(check_sql("/* 块注释 */ select 1").unwrap(), "select 1");
        // 列名里带 update 不算关键字
        assert_eq!(
            check_sql("select updated_at from tasks").unwrap(),
            "select updated_at from tasks"
        );
    }

    #[test]
    fn check_sql_rejects_non_select_and_writes() {
        for bad in [
            "delete from tasks",
            "update tasks set title='x'",
            "insert into tasks values (1)",
            "drop table tasks",
            "create table x (a int)",
            "pragma table_info(tasks)",
            "attach database 'x.db' as x",
            "vacuum",
            "with x as (select 1) select * from x",
            "",
            "   ",
        ] {
            assert!(check_sql(bad).is_err(), "应拒绝：{bad}");
        }
        // 关键字出现在字段/字符串里也拒绝（保守，只读查询台不需要这些词）
        assert!(check_sql("select * from tasks where title = 'drop'").is_err());
        // 分号多语句拒绝
        let e = check_sql("select 1; select 2").unwrap_err();
        assert!(e.contains("单条"), "{e}");
    }

    #[test]
    fn resolve_db_only_two_targets() {
        let b = resolve_db("board", "dev").unwrap();
        assert!(
            b.ends_with("kanban/boards/dev/kanban.db"),
            "{}",
            b.display()
        );
        let p = resolve_db("projects", "").unwrap();
        assert!(p.ends_with("projects.db"), "{}", p.display());
        assert!(p.to_string_lossy().contains("profiles"), "{}", p.display());
        assert!(resolve_db("board", "").is_err());
        assert!(resolve_db("state", "dev").is_err());
        assert_eq!(db_label("board", "dev"), "看板库 · dev");
        assert!(db_label("projects", "").starts_with("项目库 · profiles/"));
    }

    #[test]
    fn resolve_db_rejects_board_traversal_and_keeps_unicode_board() {
        for bad in ["../evil", "dev/../../etc", "a/b", "a\\b", "..", "."] {
            assert!(resolve_db("board", bad).is_err(), "应拒绝：{bad}");
        }
        let zh = resolve_db("board", "项目-A（测试）.v2").unwrap();
        assert!(
            zh.ends_with("kanban/boards/项目-A（测试）.v2/kanban.db"),
            "{}",
            zh.display()
        );
    }

    #[test]
    fn runs_select_and_formats_cells() {
        let p = seeded("cells");
        let c = open_ro(&p).unwrap();
        let (cols, rows, trunc) =
            run_on(&c, "select id, n, score, note from tasks order by n").unwrap();
        assert_eq!(cols, vec!["id", "n", "score", "note"]);
        assert!(!trunc);
        assert_eq!(rows.len(), 5);
        assert_eq!(rows[0], vec!["t_0", "0", "0", "ok"]);
        assert_eq!(rows[1][3], ""); // NULL → 空串
        assert_eq!(rows[2][2], "1"); // 2.0/2 显示为 1
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn truncates_at_max_rows() {
        let p = tmp_db("trunc");
        {
            let c = Connection::open(&p).unwrap();
            c.execute_batch("CREATE TABLE nums (n INTEGER);").unwrap();
            let tx = c.unchecked_transaction().unwrap();
            for i in 0..(MAX_ROWS + 30) {
                tx.execute("INSERT INTO nums VALUES (?1)", [i as i64])
                    .unwrap();
            }
            tx.commit().unwrap();
        }
        let c = open_ro(&p).unwrap();
        let (_, rows, trunc) = run_on(&c, "select n from nums").unwrap();
        assert_eq!(rows.len(), MAX_ROWS);
        assert!(trunc);
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn sql_error_returns_message() {
        let p = seeded("err");
        let c = open_ro(&p).unwrap();
        let e = run_on(&c, "select nope from tasks").unwrap_err();
        assert!(e.starts_with("执行失败："), "{e}");
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn timeout_interrupts_slow_query() {
        let p = seeded("slow");
        let c = open_ro(&p).unwrap();
        // 交叉递归造一个算不完的查询（用 recursive CTE 会先被 check_sql 拒，这里直接调 run_on）
        let sql =
            "WITH RECURSIVE r(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM r) SELECT count(*) FROM r";
        let t0 = Instant::now();
        let e = run_on(&c, sql).unwrap_err();
        assert!(e.contains("超时"), "{e}");
        assert!(t0.elapsed().as_millis() < 4000, "看门狗应在 ~2 秒内打断");
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn run_query_keeps_errors_in_struct() {
        let r = run_query("board", "dev", "delete from tasks");
        assert!(r.err.contains("只允许单条 SELECT"), "{}", r.err);
        assert!(r.rows.is_empty());
        let r2 = run_query("state", "dev", "select 1");
        assert!(r2.err.contains("未知数据源"), "{}", r2.err);
        let r3 = failed("projects", "select 1", "远程模式下不支持只读查询台");
        assert!(r3.err.contains("远程模式"));
    }
}
