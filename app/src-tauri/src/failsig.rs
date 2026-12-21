//! 失败指纹聚类（FlowLens-46，只读）：把失败 run 的 error 文本 / 任务日志尾部归一化成错误签名并聚合。
//! 归一化规则（与前端 `src/errorsig.js` 保持一致，双端单测锁死）：
//! 1. 拆 token，去首尾标点；
//! 2. 时间戳 token（含 `:` 且只由数字与 `:.-TZ+` 组成）整段丢弃；
//! 3. 路径 token（含 `/` 且不是 URL）→ `<path>`；URL 保留主机、路径与端口数字归 `#`；
//! 4. `t_xxx` → `t_<id>`、`local-xxx` → `local-<id>`；纯十六进制 ≥6 位 → `<hex>`；
//! 5. 其余 token 内数字串 → `#`；小写、单空格拼接、截断 160 字符；
//! 6. 指纹 = FNV-1a 64 位取低 32 位，8 位十六进制。
//! 只读：只 SELECT + 读日志尾部（≤64KB/任务），不写任何东西。
use crate::hermes::{board_db_path, open_ro};
use crate::task_create::valid_board;
use crate::tasklog::{log_dir, read_tail, valid_task_id};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

/// 每个任务最多看日志尾部 64KB。
pub const MAX_LOG_BYTES: usize = 64 * 1024;
/// 最多处理的失败 run 数（按时间倒序，防止超大库拖慢）。
pub const MAX_RUNS: usize = 600;

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SigTask {
    pub task_id: String,
    pub title: String,
    pub assignee: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SigGroup {
    pub sig: String,
    /// 归一化后的签名文本
    pub normalized: String,
    /// 原始错误行样例（截断 200 字符）
    pub sample: String,
    pub count: i64,
    pub first_seen: i64,
    pub last_seen: i64,
    /// 出现的 outcome 集合（crashed / timed_out / …）
    pub outcomes: Vec<String>,
    pub tasks: Vec<SigTask>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SigReport {
    pub at: i64,
    /// 参与聚合的失败 run 数
    pub total_runs: i64,
    /// 成功提取指纹的 run 数
    pub parsed: i64,
    /// 没找到错误行、无法归类的 run 数
    pub unparsed: i64,
    pub groups: Vec<SigGroup>,
    /// 出错时的中文原因（正常为空）
    pub err: String,
}

fn strip_punct(t: &str) -> &str {
    t.trim_matches(|c: char| {
        matches!(
            c,
            '[' | ']' | '(' | ')' | '{' | '}' | '"' | '\'' | ',' | ';' | '`' | '<' | '>' | '|'
        )
    })
}

fn is_ts_token(t: &str) -> bool {
    t.len() >= 8
        && (t.contains(':') || t.contains('-'))
        && t.chars().any(|c| c.is_ascii_digit())
        && t.chars().all(|c| {
            c.is_ascii_digit() || matches!(c, ':' | '.' | '-' | 'T' | 'Z' | '+' | 't' | 'z')
        })
}

fn is_hex_token(t: &str) -> bool {
    let n = t.len();
    (6..=64).contains(&n) && t.chars().all(|c| c.is_ascii_hexdigit())
}

fn digits_to_hash(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut prev_digit = false;
    for c in s.chars() {
        if c.is_ascii_digit() {
            if !prev_digit {
                out.push('#');
            }
            prev_digit = true;
        } else {
            out.push(c);
            prev_digit = false;
        }
    }
    out
}

/// 归一化一行错误文本（返回空串代表这行没有可用信息）。
pub fn normalize_line(line: &str) -> String {
    let mut toks: Vec<String> = Vec::new();
    for raw in line.split_whitespace() {
        let t = strip_punct(raw);
        if t.is_empty() || is_ts_token(t) {
            continue;
        }
        let low = t.to_ascii_lowercase();
        if low.starts_with("t_")
            && low.len() > 2
            && low.len() <= 40
            && low[2..]
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '_')
        {
            toks.push("t_<id>".to_string());
            continue;
        }
        if low.starts_with("local-") && low.len() > 12 && is_hex_token(&low[6..]) {
            toks.push("local-<id>".to_string());
            continue;
        }
        if low.contains("://") {
            // URL：保留 scheme://host，其余归 <path>（端口等数字在后续 digits_to_hash 统一处理）
            let (scheme, rest) = low.split_once("://").unwrap();
            let (host, _path) = rest.split_once('/').unwrap_or((rest, ""));
            let host = digits_to_hash(host);
            toks.push(format!("{scheme}://{host}/<path>"));
            continue;
        }
        if is_hex_token(&low)
            && low.chars().any(|c| c.is_ascii_digit())
            && low.chars().any(|c| c.is_ascii_alphabetic())
        {
            toks.push("<hex>".to_string());
            continue;
        }
        if low.contains('/') && low.len() > 1 {
            toks.push("<path>".to_string());
            continue;
        }
        toks.push(digits_to_hash(&low));
    }
    let joined = toks.join(" ");
    if joined.chars().count() > 160 {
        joined.chars().take(160).collect()
    } else {
        joined
    }
}

/// FNV-1a 64 → 低 32 位 8 位十六进制。
pub fn sig_of(normalized: &str) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in normalized.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{:08x}", (h & 0xffff_ffff) as u32)
}

const ERR_WORDS: &[&str] = &[
    "error",
    "panic",
    "exception",
    "traceback",
    "failed",
    "failure",
    "denied",
    "enospc",
    "no space",
    "timeout",
    "timed out",
    "refused",
    "quota",
    "exhausted",
    "exceed",
    "fatal",
    "crashed",
    "abort",
    "gave up",
    "gave_up",
    "exit code",
    "exited with code",
    "eof",
    "unknown",
    "invalid",
    "not found",
    "unavailable",
    "http 4",
    "http 5",
    "status 4",
    "status 5",
];

fn has_err_word(line: &str) -> bool {
    let low = line.to_ascii_lowercase();
    ERR_WORDS.iter().any(|w| low.contains(w))
}

/// 从一段文本里挑错误行：优先第一条命中错误关键词的行（跳过空行与纯 `Session:` 行）。
pub fn pick_error_line(text: &str) -> Option<String> {
    let mut first: Option<String> = None;
    for line in text.lines() {
        let l = line.trim();
        if l.is_empty() {
            continue;
        }
        if has_err_word(l)
            && !l.to_ascii_lowercase().starts_with("session:")
            && !l.to_ascii_lowercase().starts_with("session ")
        {
            if first.is_none() {
                first = Some(l.to_string());
            }
        }
    }
    first
}

/// `error` 字段是结构化文本：没命中关键词时退回第一条非空、非 `Session:` 行（如 `elapsed 7226s > limit 7200s`）。
pub fn pick_error_field(text: &str) -> Option<String> {
    if let Some(l) = pick_error_line(text) {
        return Some(l);
    }
    for line in text.lines() {
        let l = line.trim();
        if l.len() >= 8 && !l.starts_with("Session:") && !l.starts_with("Session ") {
            return Some(l.to_string());
        }
    }
    None
}

/// 指纹 + 归一化文本 + 样例。
pub fn signature_of(text: &str) -> Option<(String, String, String)> {
    let line = pick_error_line(text)?;
    let norm = normalize_line(&line);
    if norm.is_empty() {
        return None;
    }
    let sig = sig_of(&norm);
    let sample: String = line.chars().take(200).collect();
    Some((sig, norm, sample))
}

/// 同 `signature_of`，但允许结构化 error 字段的兜底行。
pub fn signature_of_field(text: &str) -> Option<(String, String, String)> {
    let line = pick_error_field(text)?;
    let norm = normalize_line(&line);
    if norm.is_empty() {
        return None;
    }
    let sig = sig_of(&norm);
    let sample: String = line.chars().take(200).collect();
    Some((sig, norm, sample))
}

pub fn now_sec() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// 哪些 outcome 算失败（reclaimed 里大量是 worker 异常退出后回收的，带 error 也计入）。
fn is_failure_outcome(o: &str) -> bool {
    !matches!(
        o,
        "completed" | "cancelled" | "review_requested" | "scheduled" | "blocked" | ""
    )
}

/// 扫描看板失败指纹（只读）。
pub fn scan(board: &str) -> Result<SigReport, String> {
    if !valid_board(board) {
        return Err(format!("看板名非法：{board}"));
    }
    let con = open_ro(&board_db_path(board))?;
    scan_conn(&con, &log_dir(board), now_sec(), true)
}

/// 核心扫描：`logs_enabled=false` 时不读日志（单测用临时库）。
pub fn scan_conn(
    con: &Connection,
    logs: &Path,
    now: i64,
    logs_enabled: bool,
) -> Result<SigReport, String> {
    let mut meta: HashMap<String, (String, String)> = HashMap::new();
    if let Ok(mut st) =
        con.prepare("SELECT id, coalesce(title,''), coalesce(assignee,'') FROM tasks")
    {
        if let Ok(rows) = st.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
            ))
        }) {
            for (id, title, assignee) in rows.flatten() {
                meta.insert(id, (title, assignee));
            }
        }
    }
    let mut runs: Vec<(String, String, String, Option<i64>, Option<i64>)> = Vec::new();
    {
        let mut stmt = con
            .prepare(
                "SELECT r.task_id, coalesce(r.outcome, r.status, ''), coalesce(r.error, ''), r.started_at, r.ended_at
                 FROM task_runs r
                 WHERE coalesce(r.outcome, '') != ''
                   AND coalesce(r.outcome, '') NOT IN ('completed','cancelled','review_requested','scheduled','blocked')
                 ORDER BY coalesce(r.ended_at, r.started_at, 0) DESC
                 LIMIT ?1",
            )
            .map_err(|e| format!("查询失败 run 失败：{e}"))?;
        let it = stmt
            .query_map([MAX_RUNS as i64], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, Option<i64>>(3)?,
                    r.get::<_, Option<i64>>(4)?,
                ))
            })
            .map_err(|e| format!("查询失败 run 失败：{e}"))?;
        for x in it.flatten() {
            runs.push(x);
        }
    }
    let _ = logs_enabled;
    let _ = logs;
    let _ = now;

    let mut map: HashMap<String, SigGroup> = HashMap::new();
    let mut parsed = 0i64;
    let mut unparsed = 0i64;
    let mut log_cache: HashMap<String, String> = HashMap::new();
    for (task_id, outcome, err, started, ended) in runs {
        if !valid_task_id(&task_id) {
            continue;
        }
        let mut parsed_one = signature_of_field(&err);
        if parsed_one.is_none() && logs_enabled {
            // 结构化 error 里没结果 → 读任务日志尾部找错误行（每任务只读一次）
            let tail = log_cache.entry(task_id.clone()).or_insert_with(|| {
                let p = logs.join(format!("{task_id}.log"));
                read_tail(&p, MAX_LOG_BYTES).text
            });
            if !tail.is_empty() {
                parsed_one = signature_of(tail);
            }
        }
        let (sig, norm, sample) = match parsed_one {
            Some(x) => x,
            None => {
                unparsed += 1;
                continue;
            }
        };
        parsed += 1;
        let first = started.or(ended).unwrap_or(0);
        let last = ended.or(started).unwrap_or(0);
        let g = map.entry(sig.clone()).or_insert_with(|| SigGroup {
            sig: sig.clone(),
            normalized: norm.clone(),
            sample: sample.clone(),
            count: 0,
            first_seen: first,
            last_seen: last,
            outcomes: Vec::new(),
            tasks: Vec::new(),
        });
        g.count += 1;
        if first < g.first_seen || g.first_seen == 0 {
            g.first_seen = first;
        }
        if last > g.last_seen {
            g.last_seen = last;
        }
        if !outcome.is_empty() && !g.outcomes.contains(&outcome) {
            g.outcomes.push(outcome.clone());
        }
        if !g.tasks.iter().any(|t| t.task_id == task_id) {
            let (title, assignee) = meta
                .get(&task_id)
                .cloned()
                .unwrap_or((String::new(), String::new()));
            g.tasks.push(SigTask {
                task_id: task_id.clone(),
                title,
                assignee,
            });
        }
    }
    let mut groups: Vec<SigGroup> = map.into_values().collect();
    groups.sort_by(|a, b| {
        b.count
            .cmp(&a.count)
            .then(b.last_seen.cmp(&a.last_seen))
            .then(a.sig.cmp(&b.sig))
    });
    if groups.len() > 40 {
        groups.truncate(40);
    }
    let total_runs: i64 = groups.iter().map(|g| g.count).sum::<i64>() + unparsed;
    let _ = is_failure_outcome;
    Ok(SigReport {
        at: now_sec(),
        total_runs,
        parsed,
        unparsed,
        groups,
        err: String::new(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    #[test]
    fn normalize_strips_timestamps_numbers_paths_hex() {
        let a = normalize_line("[2026-12-21T05:27:51Z] ERROR request failed: POST http://127.0.0.1:10100/v1/responses 400 in 1.2s");
        let b = normalize_line("2026-12-21 05:28:02 error request failed: post http://127.0.0.1:10101/v1/responses 400 in 0.9s");
        assert_eq!(a, b, "仅时间/端口/耗时不同的同一错误应归一成同串");
        assert!(a.contains("error request failed:"));
        assert!(a.contains("http://") && a.contains("/<path>"), "{a}");
        assert!(!a.contains("2026"));
    }

    #[test]
    fn normalize_handles_ids_and_worktree_paths() {
        let a = normalize_line("workspace: task t_60d16398 worktree path '/opt/cloudpivot' is not inside a git repo at 0x9f8e7d6c5b4a");
        let b = normalize_line(
            "workspace: task t_2ae8e2ac worktree path '/srv/other' is not a git repo?",
        );
        assert!(a.contains("task t_<id> worktree path <path> is not inside a git repo"));
        assert!(b.contains("task t_<id> worktree path <path>"));
        let c = normalize_line("pid 992508 exited with code 1 [managed worker lost: EOFError] Session: local-a6bcd8fa2ec8379f04dbc6f1f142513afbca37e4dda107fa409f20968733");
        let d = normalize_line("pid 991409 exited with code 1 [managed worker lost: EOFError] Session: local-501ed68339901def1363641167521d1d9b511861d7ab5ba2656f9a7ceeeb");
        assert_eq!(c, d);
        assert!(c.contains("pid # exited with code #"));
        assert!(c.contains("local-<id>"));
        assert_eq!(sig_of(&normalize_line(&c)), sig_of(&normalize_line(&d)));
    }

    #[test]
    fn pick_error_line_prefers_error_and_skips_session_noise() {
        let text = "Session: local-5f6c10e6\nbooting worker...\nok\nERROR: context needs 300000 bytes, past the 131072 the loaded model can give\nmore stuff";
        let l = pick_error_line(text).unwrap();
        assert!(l.starts_with("ERROR: context needs"));
        assert_eq!(pick_error_line("just progress\nno problems here"), None);
    }

    #[test]
    fn session_lines_and_hex_403_are_not_errors() {
        let s = "Session: local-6c0f6c40d868d4054df54032085b8e51cdeda6c51050d72ff0139c2";
        assert_eq!(pick_error_line(s), None);
        assert!(pick_error_line("HTTP 403 Forbidden: permission denied").is_some());
    }

    #[test]
    fn signature_cases_eight_distinct_errors() {
        let cases = [
            "HTTP 400: context length exceeded (maximum context length is 131072)",
            "OSError: [Errno 28] No space left on device: '/opt/cloudpivot/target'",
            "thread 'main' panicked at src/lib.rs:412: permission denied",
            "Timed out waiting for worker heartbeat after 120s",
            "Error: rate limit exceeded, retry after 30s",
            "fatal: not a git repository (or any of the parent directories): .git",
            "Worker exited with code 1 without calling kanban_complete",
            "Error: spawn ENOENT /opt/homebrew/bin/pnpm",
        ];
        let mut sigs = std::collections::HashSet::new();
        for c in cases {
            let (sig, norm, _) = signature_of(c).expect(c);
            assert_eq!(sig.len(), 8);
            assert!(!norm.is_empty());
            sigs.insert(sig);
        }
        assert_eq!(sigs.len(), 8, "8 类不同错误指纹不应碰撞");
        // 同错不同 pid/耗时 → 同指纹
        let a = signature_of("Error: worker 992508 crashed after 12s")
            .unwrap()
            .0;
        let b = signature_of("Error: worker 444444 crashed after 99s")
            .unwrap()
            .0;
        assert_eq!(a, b);
        // 无错误行 → None
        assert!(signature_of("all good\nprogress 50%\ndone").is_none());
    }

    #[test]
    fn error_field_without_keyword_still_groups() {
        let a = signature_of_field("elapsed 7226s > limit 7200s").unwrap();
        let b = signature_of_field("elapsed 7205s > limit 7200s").unwrap();
        assert_eq!(a.0, b.0);
        assert_eq!(a.1, "elapsed #s limit #s");
        assert!(signature_of("Session: local-abc\nprogress 3%\n").is_none());
    }

    #[test]
    fn scan_groups_repeats_into_one() {
        let p = std::env::temp_dir().join("flowlens-failsig-test.sqlite");
        let _ = std::fs::remove_file(&p);
        let c = Connection::open(&p).unwrap();
        c.execute_batch(
            "CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT, assignee TEXT);
             CREATE TABLE task_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT, status TEXT, outcome TEXT, started_at INTEGER, ended_at INTEGER, error TEXT);
             INSERT INTO tasks VALUES ('t_a','任务A','manong');
             INSERT INTO tasks VALUES ('t_b','任务B','jiucai');
             INSERT INTO task_runs (task_id,status,outcome,started_at,ended_at,error) VALUES
               ('t_a','crashed','crashed',100,110,'pid 111 exited with code 1 [managed worker lost: EOFError]'),
               ('t_a','crashed','crashed',200,210,'pid 222 exited with code 1 [managed worker lost: EOFError]'),
               ('t_b','crashed','crashed',300,310,'pid 333 exited with code 1 [managed worker lost: EOFError]'),
               ('t_b','timed_out','timed_out',400,450,'Iteration budget exhausted (90/90)'),
               ('t_a','done','completed',500,510,NULL);
             INSERT INTO task_runs (task_id,status,outcome,started_at,ended_at,error) VALUES
               ('t_a','reclaimed','reclaimed',600,610,'');",
        )
        .unwrap();
        let r = scan_conn(&c, Path::new("/nonexistent"), 1000, false).unwrap();
        let eof = r
            .groups
            .iter()
            .find(|g| g.normalized.contains("eof"))
            .unwrap();
        assert_eq!(eof.count, 3, "同一错误 3 次聚成 1 条");
        assert_eq!(eof.tasks.len(), 2);
        assert_eq!(eof.first_seen, 100);
        assert_eq!(eof.last_seen, 310);
        assert!(eof.outcomes.contains(&"crashed".to_string()));
        assert_eq!(r.groups[0].sig, eof.sig, "次数最多排最前");
        let budget = r
            .groups
            .iter()
            .find(|g| g.normalized.contains("budget"))
            .unwrap();
        assert_eq!(budget.count, 1, "不同错误不合并");
        assert_eq!(r.unparsed, 1, "空 error 的 reclaimed 记入 unparsed");
        // 完成的 run 不计入
        assert!(r.groups.iter().all(|g| !g.normalized.contains("all good")));
        assert_eq!(r.total_runs, 5);
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn scan_falls_back_to_log_tail() {
        let p = std::env::temp_dir().join("flowlens-failsig-log.sqlite");
        let _ = std::fs::remove_file(&p);
        let c = Connection::open(&p).unwrap();
        c.execute_batch(
            "CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT, assignee TEXT);
             CREATE TABLE task_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT, status TEXT, outcome TEXT, started_at INTEGER, ended_at INTEGER, error TEXT);
             INSERT INTO tasks VALUES ('t_x','任务X','manong');
             INSERT INTO task_runs (task_id,status,outcome,started_at,ended_at,error) VALUES ('t_x','failed','failed',10,20,'');",
        )
        .unwrap();
        let dir = std::env::temp_dir().join("flowlens-failsig-logs");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("t_x.log"),
            "Session: local-abc\nprogress...\nERROR: no space left on device\n",
        )
        .unwrap();
        let r = scan_conn(&c, &dir, 1000, true).unwrap();
        assert_eq!(r.groups.len(), 1);
        assert!(r.groups[0].normalized.contains("no space left"));
        assert_eq!(r.parsed, 1);
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_file(&p);
    }
}
