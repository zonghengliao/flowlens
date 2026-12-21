//! 任务运行日志（只读）：读看板 logs/<task_id>.log 的尾部片段，供抽屉「日志」页签排查失败用。
//!
//! 安全约定：
//! - task_id 只允许 `[A-Za-z0-9_]`（长度 1..=48），board 复用 `task_create::valid_board`，
//!   两者都过了才拼路径，杜绝 `../` 之类的路径穿越；
//! - 只读普通文本文件，不写入、不执行任何东西；
//! - 文件不存在/不是普通文件都返回 `ok=false` + 中文 err，不 panic。
use crate::hermes::hermes_home;
use crate::task_create::valid_board;
use serde::{Deserialize, Serialize};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

/// 默认读取的尾部字节数（64KB），上限 512KB。
pub const DEFAULT_MAX_BYTES: usize = 64 * 1024;
pub const MIN_MAX_BYTES: usize = 4096;
pub const MAX_MAX_BYTES: usize = 512 * 1024;

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TaskLog {
    pub ok: bool,
    pub path: String,
    pub size: u64,
    pub text: String,
    pub truncated: bool,
    pub err: String,
    /// 下次增量读取应传的 from_offset（= 本次读到的文件末尾字节位置）。
    pub offset: u64,
    /// 传了 from_offset 但文件变小/轮转（偏移越界）时为 true：本次返回的是重读的尾部，前端应替换而不是追加。
    pub reset: bool,
}

/// 任务 id 白名单：只允许字母数字下划线，1..=48 字符（真实 id 形如 `t_f39acb29`）。
pub fn valid_task_id(id: &str) -> bool {
    let t = id.trim();
    !t.is_empty() && t.len() <= 48 && t.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// 看板日志目录：默认看板在 `~/.hermes/kanban/logs`，具名看板在 `.../boards/<slug>/logs`。
pub fn log_dir(board: &str) -> PathBuf {
    let h = hermes_home();
    if board.trim().is_empty() || board.trim() == "default" {
        h.join("kanban").join("logs")
    } else {
        h.join("kanban")
            .join("boards")
            .join(board.trim())
            .join("logs")
    }
}

fn fail(path: &Path, size: u64, err: &str) -> TaskLog {
    TaskLog {
        ok: false,
        path: path.to_string_lossy().to_string(),
        size,
        text: String::new(),
        truncated: false,
        err: err.to_string(),
        offset: 0,
        reset: false,
    }
}

/// 读 `path` 的末尾 `max_bytes` 字节；超出时从第一个换行之后开始，保证首行完整。
pub fn read_tail(path: &Path, max_bytes: usize) -> TaskLog {
    let max_bytes = max_bytes.max(1);
    let meta = match std::fs::metadata(path) {
        Ok(m) => m,
        Err(_) => return fail(path, 0, "暂无日志文件"),
    };
    if !meta.is_file() {
        return fail(path, meta.len(), "日志路径不是普通文件");
    }
    let size = meta.len();
    let mut f = match std::fs::File::open(path) {
        Ok(f) => f,
        Err(e) => return fail(path, size, &format!("打开日志失败：{e}")),
    };
    let truncated = size > max_bytes as u64;
    let start = if truncated {
        size - max_bytes as u64
    } else {
        0
    };
    if let Err(e) = f.seek(SeekFrom::Start(start)) {
        return fail(path, size, &format!("定位日志失败：{e}"));
    }
    let mut buf = Vec::new();
    if let Err(e) = f.read_to_end(&mut buf) {
        return fail(path, size, &format!("读取日志失败：{e}"));
    }
    if truncated {
        // 丢掉被从中间截断的首行残片，只保留完整行
        if let Some(pos) = buf.iter().position(|b| *b == b'\n') {
            buf.drain(..=pos);
        }
    }
    let text = String::from_utf8_lossy(&buf).into_owned();
    TaskLog {
        ok: true,
        path: path.to_string_lossy().to_string(),
        size,
        text,
        truncated,
        err: String::new(),
        offset: size,
        reset: false,
    }
}

/// 增量尾读（FlowLens-52）：给了 from_offset 且文件没变小，就从该字节位置读到末尾，
/// 只返回新增部分；文件变小/轮转（偏移越界）时改为重读尾部并标 reset=true。
/// 新增字节超过 max_bytes 时只保留尾部并标 truncated=true（仍保证首行完整）。
pub fn read_tail_from(path: &Path, max_bytes: usize, from_offset: Option<u64>) -> TaskLog {
    let off = match from_offset {
        Some(v) if v > 0 => v,
        _ => return read_tail(path, max_bytes),
    };
    let max_bytes = max_bytes.max(1);
    let meta = match std::fs::metadata(path) {
        Ok(m) => m,
        Err(_) => return fail(path, 0, "暂无日志文件"),
    };
    if !meta.is_file() {
        return fail(path, meta.len(), "日志路径不是普通文件");
    }
    let size = meta.len();
    if off > size {
        let mut r = read_tail(path, max_bytes);
        if r.ok {
            r.reset = true;
        }
        return r;
    }
    if off == size {
        return TaskLog {
            ok: true,
            path: path.to_string_lossy().to_string(),
            size,
            text: String::new(),
            truncated: false,
            err: String::new(),
            offset: size,
            reset: false,
        };
    }
    let mut f = match std::fs::File::open(path) {
        Ok(f) => f,
        Err(e) => return fail(path, size, &format!("打开日志失败：{e}")),
    };
    if let Err(e) = f.seek(SeekFrom::Start(off)) {
        return fail(path, size, &format!("定位日志失败：{e}"));
    }
    let mut buf = Vec::new();
    if let Err(e) = f.read_to_end(&mut buf) {
        return fail(path, size, &format!("读取日志失败：{e}"));
    }
    let truncated = buf.len() > max_bytes;
    if truncated {
        let drop_n = buf.len() - max_bytes;
        buf.drain(..drop_n);
        if let Some(pos) = buf.iter().position(|b| *b == b'\n') {
            buf.drain(..=pos);
        }
    }
    TaskLog {
        ok: true,
        path: path.to_string_lossy().to_string(),
        size,
        text: String::from_utf8_lossy(&buf).into_owned(),
        truncated,
        err: String::new(),
        offset: size,
        reset: false,
    }
}

/// 读本看板某任务的日志尾部：只看不写；远程模式不在这里判（lib 层拦）。
/// from_offset 给了就是增量尾读（只返回该偏移之后的新增字节）。
pub fn task_log(
    board: &str,
    task_id: &str,
    max_bytes: Option<u32>,
    from_offset: Option<u64>,
) -> TaskLog {
    let b = board.trim();
    if !valid_board(b) {
        return fail(Path::new(""), 0, "看板标识不合法");
    }
    if !valid_task_id(task_id) {
        return fail(Path::new(""), 0, "任务编号不合法");
    }
    let cap = max_bytes
        .map(|v| v as usize)
        .unwrap_or(DEFAULT_MAX_BYTES)
        .clamp(MIN_MAX_BYTES, MAX_MAX_BYTES);
    let path = log_dir(b).join(format!("{}.log", task_id.trim()));
    read_tail_from(&path, cap, from_offset)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn tmp_file(name: &str, content: &[u8]) -> PathBuf {
        let p = std::env::temp_dir().join(format!("flowlens-tasklog-test-{name}.log"));
        let mut f = std::fs::File::create(&p).unwrap();
        f.write_all(content).unwrap();
        p
    }

    #[test]
    fn tail_keeps_whole_lines_and_reports_size() {
        let mut content = Vec::new();
        for i in 0..50 {
            content.extend_from_slice(format!("line-{i:03} 中文日志内容\n").as_bytes());
        }
        let p = tmp_file("tail", &content);
        let full = std::fs::metadata(&p).unwrap().len();
        let r = read_tail(&p, 80);
        assert!(r.ok, "{:?}", r);
        assert!(r.truncated);
        assert_eq!(r.size, full);
        // 首行必须是完整一行（以 line- 开头），不是半截
        let first = r.text.lines().next().unwrap_or("");
        assert!(first.starts_with("line-"), "first={first}");
        assert!(
            r.text.ends_with("line-049 中文日志内容\n")
                || r.text.ends_with("line-049 中文日志内容")
        );
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn small_file_not_truncated() {
        let p = tmp_file("small", b"hello\nworld\n");
        let r = read_tail(&p, 4096);
        assert!(r.ok);
        assert!(!r.truncated);
        assert_eq!(r.text, "hello\nworld\n");
        assert_eq!(r.size, 12);
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn missing_file_is_ok_false() {
        let p = std::env::temp_dir().join("flowlens-tasklog-test-missing-nope.log");
        let _ = std::fs::remove_file(&p);
        let r = read_tail(&p, 1024);
        assert!(!r.ok);
        assert_eq!(r.err, "暂无日志文件");
        assert_eq!(r.size, 0);
    }

    #[test]
    fn task_id_whitelist() {
        assert!(valid_task_id("t_f39acb29"));
        assert!(valid_task_id("abc_123"));
        assert!(!valid_task_id(""));
        assert!(!valid_task_id("   "));
        assert!(!valid_task_id("../etc/passwd"));
        assert!(!valid_task_id("t_abc/def"));
        assert!(!valid_task_id(&"a".repeat(49)));
    }

    #[test]
    fn rejects_bad_board_and_id() {
        let r = task_log("../hack", "t_1234", None, None);
        assert!(!r.ok);
        let r = task_log("flowlens", "../../etc/passwd", None, None);
        assert!(!r.ok);
    }

    #[test]
    fn incremental_reads_only_new_bytes() {
        let p = tmp_file("incr", b"one\ntwo\n");
        let first = read_tail_from(&p, 4096, None);
        assert!(first.ok && !first.truncated && !first.reset);
        assert_eq!(first.text, "one\ntwo\n");
        assert_eq!(first.offset, 8);
        // 没增长：返回空串，offset 不变
        let same = read_tail_from(&p, 4096, Some(first.offset));
        assert!(same.ok);
        assert_eq!(same.text, "");
        assert_eq!(same.offset, 8);
        // 追加两行后：只返回新字节
        let mut f = std::fs::OpenOptions::new().append(true).open(&p).unwrap();
        f.write_all("three\nfour\n".as_bytes()).unwrap();
        let inc = read_tail_from(&p, 4096, Some(first.offset));
        assert!(inc.ok && !inc.reset && !inc.truncated);
        assert_eq!(inc.text, "three\nfour\n");
        assert_eq!(inc.offset, 19);
        assert_eq!(inc.size, 19);
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn offset_past_end_resets_to_tail() {
        let p = tmp_file("reset", b"abc\n");
        let r = read_tail_from(&p, 4096, Some(999));
        assert!(r.ok);
        assert!(r.reset);
        assert_eq!(r.text, "abc\n");
        assert_eq!(r.offset, 4);
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn incremental_huge_chunk_keeps_tail_whole_lines() {
        let p = tmp_file("biginc", b"head\n");
        let mut f = std::fs::OpenOptions::new().append(true).open(&p).unwrap();
        for i in 0..40 {
            f.write_all(format!("grow-{i:02}\n").as_bytes()).unwrap();
        }
        drop(f);
        let r = read_tail_from(&p, 60, Some(5));
        assert!(r.ok && r.truncated && !r.reset);
        assert!(r.text.starts_with("grow-"), "text={:?}", r.text);
        assert!(r.text.ends_with("grow-39\n"));
        let _ = std::fs::remove_file(&p);
    }
}
