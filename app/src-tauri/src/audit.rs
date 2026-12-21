//! 操作审计留痕（FlowLens-50）——FlowLens 发起的写操作落一行 JSON 到本机
//! `audit.jsonl`（配置目录下；`FLOWLENS_AUDIT_FILE` 可覆盖整条路径），保留最近 200 条。
//!
//! 只记：时间（毫秒）、动作标识、对象、成功与否、≤120 字的结果摘要。
//! **不记**令牌、webhook 地址、完整命令输出。写盘是尽力而为（失败静默，不影响主操作）。
//! 单元测试里不落真实文件（[`record`] 在 `cfg!(test)` 下直接返回）。

use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// 保留条数上限。
pub const MAX_ENTRIES: usize = 200;
/// 单字段（act / target / note）字符上限。
pub const FIELD_MAX: usize = 120;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Entry {
    /// 毫秒时间戳
    pub ts: i64,
    /// 动作：create_task / create_board / create_project / task_action:<动作名> / task_link / task_unlink / agent_create / notify_send / ai_summary
    pub act: String,
    /// 对象：看板名、项目名、任务号等
    pub target: String,
    pub ok: bool,
    /// 结果摘要（≤120 字，不含令牌与完整命令输出）
    pub note: String,
}

/// 审计文件路径：`FLOWLENS_AUDIT_FILE` 覆盖（空白视为未设置），否则配置目录下 `audit.jsonl`。
pub fn path_from_env(env: crate::settings::EnvLookup) -> PathBuf {
    if let Some(v) = crate::settings::non_empty(env("FLOWLENS_AUDIT_FILE")) {
        return PathBuf::from(v);
    }
    crate::settings::config_dir_with(env).join("audit.jsonl")
}

pub fn path() -> PathBuf {
    path_from_env(&crate::settings::env_lookup)
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// 压掉换行并截到 [`FIELD_MAX`] 个字符。
pub fn clip(s: &str) -> String {
    let flat: String = s
        .chars()
        .map(|c| {
            if c == '\n' || c == '\r' || c == '\t' {
                ' '
            } else {
                c
            }
        })
        .collect();
    let flat = flat.trim();
    if flat.chars().count() <= FIELD_MAX {
        flat.to_string()
    } else {
        flat.chars().take(FIELD_MAX).collect::<String>() + "…"
    }
}

/// 读全部有效条目（坏行跳过）。
pub fn read_at(p: &Path) -> Vec<Entry> {
    let txt = match std::fs::read_to_string(p) {
        Ok(t) => t,
        Err(_) => return Vec::new(),
    };
    txt.lines()
        .filter(|l| !l.trim().is_empty())
        .filter_map(|l| serde_json::from_str::<Entry>(l).ok())
        .collect()
}

fn write_all_at(p: &Path, items: &[Entry]) -> Result<(), String> {
    if let Some(dir) = p.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("建目录失败：{e}"))?;
    }
    let mut buf = String::new();
    for e in items {
        let line = serde_json::to_string(e).map_err(|e| format!("序列化失败：{e}"))?;
        buf.push_str(&line);
        buf.push('\n');
    }
    let tmp = p.with_extension("jsonl.tmp");
    let mut f = std::fs::File::create(&tmp).map_err(|e| format!("写审计文件失败：{e}"))?;
    f.write_all(buf.as_bytes())
        .map_err(|e| format!("写审计文件失败：{e}"))?;
    f.flush().map_err(|e| format!("写审计文件失败：{e}"))?;
    std::fs::rename(&tmp, p).map_err(|e| format!("替换审计文件失败：{e}"))?;
    Ok(())
}

/// 追加一条：读现有 → 追加 → 只留最近 [`MAX_ENTRIES`] 条 → 原子替换。
pub fn append_at(p: &Path, e: &Entry) -> Result<(), String> {
    let mut items = read_at(p);
    items.push(e.clone());
    if items.len() > MAX_ENTRIES {
        let cut = items.len() - MAX_ENTRIES;
        items.drain(0..cut);
    }
    write_all_at(p, &items)
}

/// 最新在前，最多 `limit` 条。
pub fn list_at(p: &Path, limit: usize) -> Vec<Entry> {
    let mut items = read_at(p);
    items.reverse();
    items.truncate(limit.min(MAX_ENTRIES));
    items
}

pub fn clear_at(p: &Path) -> Result<(), String> {
    if !p.exists() {
        return Ok(());
    }
    write_all_at(p, &[])
}

pub fn list(limit: usize) -> Vec<Entry> {
    list_at(&path(), limit)
}

pub fn clear() -> Result<(), String> {
    clear_at(&path())
}

/// 记一条审计（尽力而为；单元测试里不动真实文件）。
pub fn record(act: &str, target: &str, ok: bool, note: &str) {
    if cfg!(test) {
        return;
    }
    let e = Entry {
        ts: now_ms(),
        act: clip(act),
        target: clip(target),
        ok,
        note: clip(note),
    };
    let _ = append_at(&path(), &e);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("fl-audit-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir.join(name)
    }

    fn ent(i: usize) -> Entry {
        Entry {
            ts: 1000 + i as i64,
            act: "create_task".into(),
            target: "dev".into(),
            ok: true,
            note: format!("任务 {i}"),
        }
    }

    #[test]
    fn append_keeps_last_200_only() {
        let p = tmp("full.jsonl");
        let _ = std::fs::remove_file(&p);
        for i in 0..205 {
            append_at(&p, &ent(i)).unwrap();
        }
        let all = read_at(&p);
        assert_eq!(all.len(), MAX_ENTRIES);
        assert_eq!(all.first().unwrap().note, "任务 5");
        assert_eq!(all.last().unwrap().note, "任务 204");
    }

    #[test]
    fn list_is_newest_first_and_limited() {
        let p = tmp("list.jsonl");
        let _ = std::fs::remove_file(&p);
        for i in 0..5 {
            append_at(&p, &ent(i)).unwrap();
        }
        let l = list_at(&p, 3);
        assert_eq!(l.len(), 3);
        assert_eq!(l[0].note, "任务 4");
        assert_eq!(l[2].note, "任务 2");
        assert_eq!(list_at(&p, 999).len(), 5);
    }

    #[test]
    fn bad_lines_are_skipped_and_missing_file_is_empty() {
        let p = tmp("bad.jsonl");
        std::fs::write(
            &p,
            "not json\n{\"ts\":1,\"act\":\"a\",\"target\":\"t\",\"ok\":false,\"note\":\"n\"}\n\n",
        )
        .unwrap();
        let l = read_at(&p);
        assert_eq!(l.len(), 1);
        assert_eq!(l[0].act, "a");
        assert_eq!(read_at(&tmp("nope.jsonl")), Vec::new());
        assert_eq!(list_at(&tmp("nope.jsonl"), 10), Vec::new());
    }

    #[test]
    fn clear_empties_file() {
        let p = tmp("clear.jsonl");
        append_at(&p, &ent(0)).unwrap();
        clear_at(&p).unwrap();
        assert_eq!(read_at(&p).len(), 0);
        assert!(clear_at(&p).is_ok()); // 文件不存在也返回 Ok
    }

    #[test]
    fn clip_flattens_and_truncates() {
        assert_eq!(clip("  a\nb\tc  "), "a b c");
        let long = "字".repeat(200);
        let c = clip(&long);
        assert_eq!(c.chars().count(), FIELD_MAX + 1);
        assert!(c.ends_with('…'));
    }

    #[test]
    fn path_honors_env_override() {
        let env = |k: &str| -> Option<String> {
            if k == "FLOWLENS_AUDIT_FILE" {
                Some("/tmp/x/audit.jsonl".to_string())
            } else {
                None
            }
        };
        assert_eq!(path_from_env(&env), PathBuf::from("/tmp/x/audit.jsonl"));
    }
}
