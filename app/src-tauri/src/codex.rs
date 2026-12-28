//! Codex（OpenAI Codex CLI / 桌面端）会话记录只读扫描。
//!
//! 数据源：Config 里配置的会话目录（默认 `~/.codex/sessions`）。
//! Codex 每次会话写一个 JSONL rollout 文件（按 年/月/日 分目录），格式：
//! - `session_meta`：会话 id / 起始时间 / cwd
//! - `turn_context`：本轮模型名
//! - `event_msg`：`task_started` / `task_complete` / `turn_aborted` 标记回合起止
//! - `response_item`：`message`（role=user/assistant）消息文本
//!
//! 判定口径与 Hermes 活动会话一致：**只收「进行中」与「报错」**——
//! - 进行中：最后一个回合处于 task_started 且文件在最近 10 分钟内仍有写入（活着）；
//! - 报错：最后回合被中止（turn_aborted）且最后活动在 24 小时内。
//! 已正常完成的会话不返回。全程只读，不写任何 Codex 数据。

use crate::settings::HarnessCfg;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

const RUNNING_FRESH_SECS: i64 = 600;
const ERROR_WINDOW_SECS: i64 = 24 * 3600;
const TITLE_MAX_CHARS: usize = 60;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CodexSession {
    pub id: String,
    pub title: String,
    pub model: String,
    pub cwd: String,
    pub started_at: i64,
    pub activity_at: i64,
    /// "running" | "error"
    pub state: String,
    pub detail: String,
}

fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// 展开 `~/`（以及 Windows 常见的 `~\`）前缀；`home` 由统一 home 解析传入（纯函数便于单测）。
fn expand_home_with(p: &str, home: Option<&Path>) -> PathBuf {
    let p = p.trim();
    if let Some(home) = home {
        if let Some(rest) = p.strip_prefix("~/").or_else(|| p.strip_prefix("~\\")) {
            return home.join(rest);
        }
    }
    PathBuf::from(p)
}

/// 展开 `~/`（Windows 也接受 `~\`）前缀，主目录走 [`crate::settings::home_dir`]（Windows 优先 USERPROFILE）。
pub fn expand_home(p: &str) -> PathBuf {
    let home = crate::settings::home_dir();
    expand_home_with(p, home.as_deref())
}

/// Codex 目录：显式配置优先，其次 CODEX_HOME，最后统一主目录下的 ~/.codex。
pub fn codex_home() -> PathBuf {
    if let Ok(v) = std::env::var("CODEX_HOME") {
        let v = v.trim();
        if !v.is_empty() {
            return expand_home(v);
        }
    }
    crate::settings::home_dir()
        .unwrap_or_else(|| PathBuf::from("/"))
        .join(".codex")
}

/// 实际扫描的会话目录（测试可用 FLOWLENS_CODEX_SESSIONS 覆盖）。
pub fn sessions_dir(cfg: &HarnessCfg) -> PathBuf {
    if let Ok(v) = std::env::var("FLOWLENS_CODEX_SESSIONS") {
        let v = v.trim();
        if !v.is_empty() {
            return expand_home(v);
        }
    }
    let d = cfg.codex_dir.trim();
    if !d.is_empty() {
        return expand_home(d);
    }
    codex_home().join("sessions")
}

/// 解析 ISO8601 时间戳（`2026-12-17T19:54:20.123Z` / 带时区偏移）为 Unix 秒。
pub fn parse_iso(ts: &str) -> Option<i64> {
    let b = ts.trim().as_bytes();
    if b.len() < 19 || b[4] != b'-' || b[7] != b'-' || (b[10] != b'T' && b[10] != b' ') {
        return None;
    }
    let num = |a: usize, z: usize| -> Option<i64> { ts.get(a..z)?.parse::<i64>().ok() };
    let (y, mo, d) = (num(0, 4)?, num(5, 7)?, num(8, 10)?);
    let (h, mi, s) = (num(11, 13)?, num(14, 16)?, num(17, 19)?);
    // Howard Hinnant days_from_civil
    let y2 = if mo <= 2 { y - 1 } else { y };
    let era = if y2 >= 0 { y2 } else { y2 - 399 } / 400;
    let yoe = y2 - era * 400;
    let doy = (153 * (mo + if mo > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    let mut secs = days * 86400 + h * 3600 + mi * 60 + s;
    // 可选时区偏移：+08:00 / -05:00
    if b.len() >= 25 {
        let sign = match b[19] {
            b'+' => Some(1),
            b'-' => Some(-1),
            _ => None,
        };
        if let Some(sg) = sign {
            if let (Some(oh), Some(om)) = (num(20, 22), num(23, 25)) {
                secs -= sg * (oh * 3600 + om * 60);
            }
        }
    }
    Some(secs)
}

fn truncate_chars(s: &str, max: usize) -> String {
    let t = s.trim();
    if t.chars().count() <= max {
        t.to_string()
    } else {
        let mut out: String = t.chars().take(max).collect();
        out.push('…');
        out
    }
}

/// 取一条 user message 的标题：剥掉环境 / 指令块，取第一行；指令类消息返回 None。
fn title_from_user_text(text: &str) -> Option<String> {
    let mut t = text.trim();
    if t.is_empty() {
        return None;
    }
    // 取最后一个闭合块之后的内容（环境上下文 / AGENTS 指令块都在前面）
    for end in [
        "</environment_context>",
        "</INSTRUCTIONS>",
        "</user_instructions>",
    ] {
        if let Some(pos) = t.rfind(end) {
            let rest = &t[pos + end.len()..];
            if !rest.trim().is_empty() {
                t = rest.trim();
            }
        }
    }
    if t.starts_with("# AGENTS.md")
        || t.starts_with("<INSTRUCTIONS>")
        || t.starts_with("<environment_context>")
    {
        return None;
    }
    if t.contains("<INSTRUCTIONS>")
        && t.contains("</INSTRUCTIONS>")
        && t.trim_start().starts_with('#')
    {
        return None;
    }
    let line = t.lines().map(|l| l.trim()).find(|l| !l.is_empty())?;
    if line.is_empty() || line == "</environment_context>" {
        return None;
    }
    Some(truncate_chars(line, TITLE_MAX_CHARS))
}

/// 从 response_item 的 content 数组拼出文本。
fn content_text(content: &serde_json::Value) -> String {
    let mut out = String::new();
    if let Some(arr) = content.as_array() {
        for it in arr {
            if let Some(t) = it.get("text").and_then(|x| x.as_str()) {
                if !out.is_empty() {
                    out.push('\n');
                }
                out.push_str(t);
            }
        }
    } else if let Some(t) = content.as_str() {
        out.push_str(t);
    }
    out
}

struct Parsed {
    id: String,
    title: String,
    model: String,
    cwd: String,
    started_at: i64,
    activity_at: i64,
    in_turn: bool,
    failure: Option<String>,
}

/// 解析一个 rollout 文件内容（纯函数，便于单测）。
fn parse_rollout(body: &str) -> Option<Parsed> {
    let mut p = Parsed {
        id: String::new(),
        title: String::new(),
        model: String::new(),
        cwd: String::new(),
        started_at: 0,
        activity_at: 0,
        in_turn: false,
        failure: None,
    };
    let mut first_ts = 0i64;
    for line in body.lines() {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        let Ok(v) = serde_json::from_str::<serde_json::Value>(line) else {
            continue;
        };
        let ts = v
            .get("timestamp")
            .and_then(|x| x.as_str())
            .and_then(parse_iso)
            .unwrap_or(0);
        if ts > 0 {
            if first_ts == 0 {
                first_ts = ts;
            }
            if ts > p.activity_at {
                p.activity_at = ts;
            }
        }
        let ty = v.get("type").and_then(|x| x.as_str()).unwrap_or("");
        let pl = v.get("payload").cloned().unwrap_or(serde_json::Value::Null);
        match ty {
            "session_meta" => {
                if let Some(id) = pl
                    .get("id")
                    .or_else(|| pl.get("session_id"))
                    .and_then(|x| x.as_str())
                {
                    p.id = id.to_string();
                }
                if let Some(cwd) = pl.get("cwd").and_then(|x| x.as_str()) {
                    p.cwd = cwd.to_string();
                }
                if p.started_at == 0 {
                    p.started_at = ts;
                }
            }
            "turn_context" => {
                if let Some(m) = pl.get("model").and_then(|x| x.as_str()) {
                    if !m.trim().is_empty() {
                        p.model = m.trim().to_string();
                    }
                }
            }
            "event_msg" => match pl.get("type").and_then(|x| x.as_str()).unwrap_or("") {
                "task_started" => {
                    p.in_turn = true;
                    p.failure = None;
                }
                "task_complete" => {
                    p.in_turn = false;
                    p.failure = None;
                }
                "turn_aborted" => {
                    p.in_turn = false;
                    let reason = pl
                        .get("reason")
                        .and_then(|x| x.as_str())
                        .unwrap_or("interrupted");
                    p.failure = Some(format!("已中断（{reason}）"));
                }
                "error" => {
                    let msg = pl
                        .get("message")
                        .and_then(|x| x.as_str())
                        .unwrap_or("Codex 运行出错");
                    p.failure = Some(truncate_chars(msg, 80));
                }
                _ => {}
            },
            "response_item" => {
                let rty = pl.get("type").and_then(|x| x.as_str()).unwrap_or("");
                if rty == "message" {
                    let role = pl.get("role").and_then(|x| x.as_str()).unwrap_or("");
                    if role == "user" {
                        let text =
                            content_text(pl.get("content").unwrap_or(&serde_json::Value::Null));
                        if let Some(t) = title_from_user_text(&text) {
                            p.title = t;
                        }
                    }
                }
            }
            _ => {}
        }
    }
    if p.started_at == 0 {
        p.started_at = first_ts;
    }
    if p.id.is_empty() && p.activity_at == 0 {
        return None;
    }
    if p.id.is_empty() {
        p.id = format!("codex-{}", p.started_at);
    }
    if p.title.is_empty() {
        let base = Path::new(&p.cwd)
            .file_name()
            .map(|x| x.to_string_lossy().to_string())
            .unwrap_or_default();
        p.title = if base.is_empty() {
            "Codex 会话".to_string()
        } else {
            format!("Codex · {base}")
        };
    }
    Some(p)
}

fn mtime_secs(p: &Path) -> i64 {
    std::fs::metadata(p)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn walk_jsonl(dir: &Path, depth: usize, out: &mut Vec<PathBuf>) {
    if depth > 6 {
        return;
    }
    let Ok(rd) = std::fs::read_dir(dir) else {
        return;
    };
    for e in rd.flatten() {
        let p = e.path();
        let name = e.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        if p.is_dir() {
            walk_jsonl(&p, depth + 1, out);
        } else if p.extension().and_then(|x| x.to_str()) == Some("jsonl") {
            out.push(p);
        }
    }
}

/// 目录状态：文件数 + 最近修改时间（不读内容，便宜）。
pub fn dir_stats(dir: &Path) -> (i64, i64) {
    let mut files = Vec::new();
    walk_jsonl(dir, 0, &mut files);
    let mut latest = 0i64;
    for f in &files {
        let m = mtime_secs(f);
        if m > latest {
            latest = m;
        }
    }
    (files.len() as i64, latest)
}

/// 扫描最近 24h 内改动过的 Codex 会话，返回进行中 / 报错的会话。
pub fn scan(cfg: &HarnessCfg) -> Vec<CodexSession> {
    let dir = sessions_dir(cfg);
    let now = now_secs();
    let mut files = Vec::new();
    walk_jsonl(&dir, 0, &mut files);
    let mut out = Vec::new();
    for f in files {
        let mtime = mtime_secs(&f);
        if now - mtime > ERROR_WINDOW_SECS {
            continue;
        }
        let Ok(meta) = std::fs::metadata(&f) else {
            continue;
        };
        if meta.len() > 64 * 1024 * 1024 {
            continue;
        }
        let Ok(body) = std::fs::read_to_string(&f) else {
            continue;
        };
        let Some(p) = parse_rollout(&body) else {
            continue;
        };
        let fresh = now - mtime <= RUNNING_FRESH_SECS;
        if p.in_turn {
            if !fresh {
                continue; // 开启的回合但文件很久没动：进程多半已退出，不算实时
            }
            out.push(CodexSession {
                id: p.id,
                title: p.title,
                model: p.model,
                cwd: p.cwd,
                started_at: if p.started_at > 0 {
                    p.started_at
                } else {
                    mtime
                },
                activity_at: if p.activity_at > 0 {
                    p.activity_at
                } else {
                    mtime
                },
                state: "running".to_string(),
                detail: "运行中…".to_string(),
            });
        } else if let Some(reason) = p.failure {
            let act = if p.activity_at > 0 {
                p.activity_at
            } else {
                mtime
            };
            if now - act > ERROR_WINDOW_SECS {
                continue;
            }
            out.push(CodexSession {
                id: p.id,
                title: p.title,
                model: p.model,
                cwd: p.cwd,
                started_at: if p.started_at > 0 {
                    p.started_at
                } else {
                    mtime
                },
                activity_at: act,
                state: "error".to_string(),
                detail: format!("运行失败 · {reason}"),
            });
        }
    }
    out.sort_by_key(|a| std::cmp::Reverse(a.activity_at));
    out
}

/// 相对时间（中文短句），用于设置页适配器状态。
pub fn rel_ago(ts: i64, now: i64) -> String {
    if ts <= 0 {
        return "—".to_string();
    }
    let d = (now - ts).max(0);
    if d < 60 {
        "刚刚".to_string()
    } else if d < 3600 {
        format!("{} 分钟前", d / 60)
    } else if d < 86400 {
        format!("{} 小时前", d / 3600)
    } else {
        format!("{} 天前", d / 86400)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::settings;

    const SAMPLE: &str = r##"{"timestamp":"2026-12-17T19:54:20.000Z","type":"session_meta","payload":{"id":"s-1","timestamp":"2026-12-17T19:54:20.000Z","cwd":"/Users/x/proj","originator":"codex_cli_rs"}}
{"timestamp":"2026-12-17T19:54:21.000Z","type":"event_msg","payload":{"type":"task_started"}}
{"timestamp":"2026-12-17T19:54:22.000Z","type":"turn_context","payload":{"model":"gpt-5.2-codex"}}
{"timestamp":"2026-12-17T19:54:23.000Z","type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"# AGENTS.md instructions\n<INSTRUCTIONS>\nfoo\n</INSTRUCTIONS>"}]}}
{"timestamp":"2026-12-17T19:54:24.000Z","type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"帮我看看流程图"}]}}
{"timestamp":"2026-12-17T19:54:30.000Z","type":"event_msg","payload":{"type":"task_complete","last_agent_message":"好的"}}"##;

    #[test]
    fn expand_home_uses_resolved_home_for_unix_and_windows_prefixes() {
        let home = Path::new("/Users/me");
        assert_eq!(
            expand_home_with("~/proj/a", Some(home)),
            home.join("proj/a")
        );
        assert_eq!(
            expand_home_with("  ~\\proj\\a  ", Some(home)),
            home.join("proj\\a")
        );
        assert_eq!(
            expand_home_with("/abs/path", Some(home)),
            PathBuf::from("/abs/path")
        );
        assert_eq!(expand_home_with("~/x", None), PathBuf::from("~/x"));
        assert_eq!(expand_home_with("~", Some(home)), PathBuf::from("~"));
    }

    #[test]
    fn iso_parse_utc_and_offset() {
        assert_eq!(parse_iso("2026-12-17T19:54:20.123Z"), Some(1797537260));
        assert_eq!(parse_iso("2026-12-18T03:54:20+08:00"), Some(1797537260));
        assert_eq!(parse_iso("bad"), None);
    }

    #[test]
    fn parse_completed_rollout() {
        let p = parse_rollout(SAMPLE).unwrap();
        assert_eq!(p.id, "s-1");
        assert_eq!(p.model, "gpt-5.2-codex");
        assert_eq!(p.title, "帮我看看流程图");
        assert_eq!(p.cwd, "/Users/x/proj");
        assert!(!p.in_turn);
        assert!(p.failure.is_none());
        assert_eq!(p.started_at, 1797537260);
    }

    #[test]
    fn parse_running_and_aborted() {
        let run = SAMPLE.replace(
            r#"{"timestamp":"2026-12-17T19:54:30.000Z","type":"event_msg","payload":{"type":"task_complete","last_agent_message":"好的"}}"#,
            r#"{"timestamp":"2026-12-17T19:54:30.000Z","type":"event_msg","payload":{"type":"task_started"}}"#,
        );
        let p = parse_rollout(&run).unwrap();
        assert!(p.in_turn);
        let ab = SAMPLE.replace(
            r#"{"timestamp":"2026-12-17T19:54:30.000Z","type":"event_msg","payload":{"type":"task_complete","last_agent_message":"好的"}}"#,
            r#"{"timestamp":"2026-12-17T19:54:30.000Z","type":"event_msg","payload":{"type":"turn_aborted","reason":"interrupted"}}"#,
        );
        let p2 = parse_rollout(&ab).unwrap();
        assert!(!p2.in_turn);
        assert_eq!(p2.failure.as_deref(), Some("已中断（interrupted）"));
    }

    #[test]
    fn scan_reads_fixture_dir() {
        let dir = std::env::temp_dir().join(format!("fl_codex_test_{}", std::process::id()));
        let sub = dir.join("2026").join("12").join("17");
        std::fs::create_dir_all(&sub).unwrap();
        let run = SAMPLE.replace(
            r#"{"timestamp":"2026-12-17T19:54:30.000Z","type":"event_msg","payload":{"type":"task_complete","last_agent_message":"好的"}}"#,
            r#"{"timestamp":"2026-12-17T19:54:30.000Z","type":"event_msg","payload":{"type":"task_started"}}"#,
        );
        let f = sub.join("rollout-running.jsonl");
        std::fs::write(&f, run).unwrap();
        let cfg = HarnessCfg {
            codex_dir: dir.display().to_string(),
            ..HarnessCfg::default()
        };
        let got = scan(&cfg);
        assert_eq!(
            got.len(),
            1,
            "fresh running rollout should be picked: {got:?}"
        );
        assert_eq!(got[0].state, "running");
        assert_eq!(got[0].id, "s-1");
        // 完成态不返回
        std::fs::write(&f, SAMPLE).unwrap();
        assert!(scan(&cfg).is_empty());
        // 目录统计
        assert_eq!(dir_stats(&dir).0, 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn title_skips_instruction_blocks() {
        assert_eq!(
            title_from_user_text("<environment_context>\nX\n</environment_context>\n\n你好\n"),
            Some("你好".to_string())
        );
        assert!(
            title_from_user_text("# AGENTS.md instructions\n<INSTRUCTIONS>x</INSTRUCTIONS>")
                .is_none()
        );
        let _ = settings::keywords(&HarnessCfg::default());
    }
}
