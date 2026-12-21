//! 任务工作区 git 现场（只读）：分支、HEAD、最后一笔提交、未提交改动统计。
//! 口径：只跑只读 git 查询命令（rev-parse / log / status / diff），一律 argv 数组不经 shell；
//! 任何一步失败都返回 ok=false 与中文说明，绝不 panic、绝不写入。
use serde::{Deserialize, Serialize};

/// 任务工作区的 git 只读快照。ok=false 时看 err（中文说明）。
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct GitInfo {
    /// 是否成功读取；false 表示 err 里有原因
    pub ok: bool,
    /// 当前分支名（游离 HEAD 时为字面量 HEAD）
    pub branch: String,
    /// HEAD 短哈希
    pub head: String,
    /// 最后一笔提交的标题
    pub subject: String,
    /// 未提交改动文件数（git status --porcelain 非空行数）
    pub dirty: i64,
    /// 相对 HEAD 的新增行数
    pub insertions: i64,
    /// 相对 HEAD 的删除行数
    pub deletions: i64,
    /// 最后一笔提交时间（Unix 秒；取不到为 0）
    pub last_at: i64,
    /// 失败原因（中文）；成功时为空串
    pub err: String,
}

/// 在 path 下跑只读 git 命令，返回 stdout 文本；失败返回中文错误（argv 数组，不经 shell）。
fn git_out(path: &str, args: &[&str]) -> Result<String, String> {
    let cmd = args.join(" ");
    let out = std::process::Command::new("git")
        .args(args)
        .current_dir(path)
        .output()
        .map_err(|e| format!("git 无法启动（git {cmd}）：{e}"))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        let first = stderr.lines().next().unwrap_or("").trim().to_string();
        if first.is_empty() {
            Err(format!("git {cmd} 执行失败"))
        } else {
            Err(format!("git {cmd} 执行失败：{first}"))
        }
    } else {
        Ok(String::from_utf8_lossy(&out.stdout).to_string())
    }
}

/// 取一段文本里最前面的连续数字（shortstat 片段如 " 12 insertions(+)" → 12）。
fn leading_number(part: &str) -> i64 {
    part.trim()
        .chars()
        .take_while(|c| c.is_ascii_digit())
        .collect::<String>()
        .parse()
        .unwrap_or(0)
}

/// 解析 `git diff --shortstat` 输出，如 `3 files changed, 12 insertions(+), 4 deletions(-)`。
/// 缺项（无新增/无删除/单复数/空输出）一律记 0。纯函数，便于单测。
fn parse_shortstat(s: &str) -> (i64, i64) {
    let mut ins = 0i64;
    let mut del = 0i64;
    for part in s.split(',') {
        if part.contains("insertion") {
            ins = leading_number(part);
        } else if part.contains("deletion") {
            del = leading_number(part);
        }
    }
    (ins, del)
}

/// 读取 path 工作区的 git 现场。path 必须是非空且存在的目录，且本身是有效 git 仓库
/// （已有一笔提交）；不满足时 ok=false、err 给中文说明。全程只读。
pub fn info(path: &str) -> GitInfo {
    let mut g = GitInfo::default();
    let p = path.trim();
    if p.is_empty() {
        g.err = "路径为空，无法读取 git 信息".to_string();
        return g;
    }
    match std::fs::metadata(p) {
        Ok(m) if m.is_dir() => {}
        Ok(_) => {
            g.err = format!("路径不是目录：{p}");
            return g;
        }
        Err(e) => {
            g.err = format!("路径不存在或无法访问：{p}（{e}）");
            return g;
        }
    }

    // 分支 / HEAD / 最后一笔提交：任一步失败即整体失败（常见于非 git 仓库或还没有提交）
    let branch = match git_out(p, &["rev-parse", "--abbrev-ref", "HEAD"]) {
        Ok(s) => s.trim().to_string(),
        Err(e) => {
            g.err = e;
            return g;
        }
    };
    let head = match git_out(p, &["rev-parse", "--short", "HEAD"]) {
        Ok(s) => s.trim().to_string(),
        Err(e) => {
            g.err = e;
            return g;
        }
    };
    let subject = match git_out(p, &["log", "-1", "--format=%s"]) {
        Ok(s) => s.trim().to_string(),
        Err(e) => {
            g.err = e;
            return g;
        }
    };
    // 提交时间：取不到只记 0，不算失败
    g.last_at = git_out(p, &["log", "-1", "--format=%ct"])
        .ok()
        .and_then(|s| s.trim().parse::<i64>().ok())
        .unwrap_or(0);

    // 未提交改动文件数：porcelain 输出按非空行数计
    let porcelain = match git_out(p, &["status", "--porcelain"]) {
        Ok(s) => s,
        Err(e) => {
            g.err = e;
            return g;
        }
    };
    g.dirty = porcelain.lines().filter(|l| !l.trim().is_empty()).count() as i64;

    // 相对 HEAD 的增删行数：shortstat 为空或无提交基线时记 0
    match git_out(p, &["diff", "HEAD", "--shortstat"]) {
        Ok(s) => {
            let (ins, del) = parse_shortstat(&s);
            g.insertions = ins;
            g.deletions = del;
        }
        Err(e) => {
            g.err = e;
            return g;
        }
    }

    g.ok = true;
    g.branch = branch;
    g.head = head;
    g.subject = subject;
    g
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::{Path, PathBuf};

    /// 在 dir 下跑 git 设置命令（仅测试用），失败直接断言炸掉。
    fn git(dir: &Path, args: &[&str]) {
        let st = std::process::Command::new("git")
            .args(args)
            .current_dir(dir)
            .output()
            .expect("测试环境里 git 应可启动");
        assert!(st.status.success(), "git {} 失败", args.join(" "));
    }

    /// 建一个干净的临时目录（唯一名，避免并行测试互踩）。
    fn tmp_dir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!(
            "flowlens-gitinfo-test-{}-{}",
            std::process::id(),
            tag
        ));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    /// 建一个带一笔初始提交的临时仓库，返回路径。
    fn init_repo(tag: &str) -> PathBuf {
        let d = tmp_dir(tag);
        git(&d, &["init"]);
        std::fs::write(d.join("a.txt"), "hello\n").unwrap();
        git(
            &d,
            &[
                "-c",
                "user.email=a@b",
                "-c",
                "user.name=t",
                "-c",
                "commit.gpgsign=false",
                "add",
                "-A",
            ],
        );
        git(
            &d,
            &[
                "-c",
                "user.email=a@b",
                "-c",
                "user.name=t",
                "-c",
                "commit.gpgsign=false",
                "commit",
                "-m",
                "初始",
            ],
        );
        d
    }

    #[test]
    fn info_reads_committed_repo() {
        let d = init_repo("committed");
        let p = d.to_string_lossy().to_string();
        let g = info(&p);
        assert!(g.ok, "应成功读取，err={}", g.err);
        assert!(!g.branch.is_empty(), "分支名不应为空");
        assert!(!g.head.is_empty(), "HEAD 短哈希不应为空");
        assert_eq!(g.subject, "初始");
        assert!(g.last_at > 0, "提交时间应为正数");
        assert_eq!(g.dirty, 0, "干净仓库不应有未提交改动");
        assert_eq!(g.insertions, 0);
        assert_eq!(g.deletions, 0);
        assert!(g.err.is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn info_counts_dirty_and_insertions() {
        let d = init_repo("dirty");
        let p = d.to_string_lossy().to_string();
        // 修改已跟踪文件（加一行）+ 新增一个未跟踪文件
        std::fs::write(d.join("a.txt"), "hello\nworld\n").unwrap();
        std::fs::write(d.join("b.txt"), "new\n").unwrap();
        let g = info(&p);
        assert!(g.ok, "应成功读取，err={}", g.err);
        assert!(g.dirty >= 1, "改动文件数应至少 1，实际 {}", g.dirty);
        assert!(g.insertions >= 1, "新增行数应至少 1，实际 {}", g.insertions);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn info_rejects_bad_paths() {
        // 不存在的目录
        let d =
            std::env::temp_dir().join(format!("flowlens-gitinfo-missing-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let g = info(&d.to_string_lossy());
        assert!(!g.ok);
        assert!(!g.err.is_empty(), "失败应带中文说明");
        // 空路径
        let g2 = info("");
        assert!(!g2.ok);
        assert!(!g2.err.is_empty());
        // 是文件不是目录
        let f = tmp_dir("file").join("x.txt");
        std::fs::write(&f, "x").unwrap();
        let g3 = info(&f.to_string_lossy());
        assert!(!g3.ok);
        assert!(g3.err.contains("不是目录"));
        let _ = std::fs::remove_dir_all(f.parent().unwrap());
    }

    #[test]
    fn shortstat_parsing_covers_common_shapes() {
        assert_eq!(
            parse_shortstat(" 3 files changed, 12 insertions(+), 4 deletions(-)\n"),
            (12, 4)
        );
        assert_eq!(parse_shortstat(" 1 file changed, 2 insertions(+)"), (2, 0));
        assert_eq!(parse_shortstat(" 1 file changed, 5 deletions(-)"), (0, 5));
        assert_eq!(parse_shortstat(" 1 file changed"), (0, 0));
        assert_eq!(parse_shortstat(""), (0, 0));
    }
}

// ---------- 按任务 ID 查提交列表（FlowLens-41） ----------

/// 一笔与任务相关的提交（只读）。
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GitCommit {
    pub hash: String,
    pub subject: String,
    pub at: i64,
    pub files: i64,
    pub insertions: i64,
    pub deletions: i64,
}

/// grep 关键字白名单：空串（取最近提交）或只含 `[A-Za-z0-9_-]`、≤64 字符。
pub fn valid_grep(grep: &str) -> bool {
    let g = grep.trim();
    if g.len() > 64 {
        return false;
    }
    let mut chars = g.chars();
    match chars.next() {
        // 允许空串（取最近提交）
        None => true,
        // 首字符不许是 `-`，避免被 git 当成选项；其余只允许字母数字、下划线、连字符
        Some(c) if c.is_ascii_alphanumeric() || c == '_' => {
            chars.all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
        }
        Some(_) => false,
    }
}

/// 解析 git log 输出（格式见 [`commits`]）：每行 `hash␟subject␟ct` 开新条目，
/// 紧随的 shortstat 行填 files/insertions/deletions。纯函数，便于单测。
pub fn parse_log(out: &str) -> Vec<GitCommit> {
    let mut list: Vec<GitCommit> = Vec::new();
    for line in out.lines() {
        if line.contains('\u{1f}') {
            let parts: Vec<&str> = line.split('\u{1f}').collect();
            if parts.len() < 3 {
                continue;
            }
            list.push(GitCommit {
                hash: parts[0].trim().to_string(),
                subject: parts[1].trim().to_string(),
                at: parts[2].trim().parse().unwrap_or(0),
                files: 0,
                insertions: 0,
                deletions: 0,
            });
        } else if let Some(cur) = list.last_mut() {
            if line.contains("changed") {
                for part in line.split(',') {
                    if part.contains("file") && part.contains("changed") {
                        cur.files = leading_number(part);
                    } else if part.contains("insertion") {
                        cur.insertions = leading_number(part);
                    } else if part.contains("deletion") {
                        cur.deletions = leading_number(part);
                    }
                }
            }
        }
    }
    list
}

/// 在 path 工作区里查提交：grep 非空时按 `--fixed-strings --grep=<grep>` 过滤（通常传任务 id），
/// 空串取最近提交；limit 夹在 1..=20。任何失败都返回空 vec（只读、不 panic）。
pub fn commits(path: &str, grep: &str, limit: usize) -> Vec<GitCommit> {
    let p = path.trim();
    if p.is_empty() || !std::path::Path::new(p).is_dir() {
        return Vec::new();
    }
    let g = grep.trim();
    if !valid_grep(g) {
        return Vec::new();
    }
    let n = limit.clamp(1, 20).to_string();
    let mut args: Vec<String> = vec![
        "log".into(),
        "--format=%h%x1f%s%x1f%ct".into(),
        "--shortstat".into(),
        "-n".into(),
        n,
    ];
    if !g.is_empty() {
        args.push("--fixed-strings".into());
        args.push(format!("--grep={g}"));
    }
    let arg_refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    match git_out(p, &arg_refs) {
        Ok(out) => parse_log(&out),
        Err(_) => Vec::new(),
    }
}

#[cfg(test)]
mod tests_commits {
    use super::*;

    fn tmp_repo(name: &str) -> String {
        let dir =
            std::env::temp_dir().join(format!("flowlens-gitcommits-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let d = dir.to_string_lossy().to_string();
        let run = |args: &[&str]| {
            let st = std::process::Command::new("git")
                .args(args)
                .current_dir(&d)
                .output()
                .unwrap();
            assert!(
                st.status.success(),
                "git {:?} 失败: {}",
                args,
                String::from_utf8_lossy(&st.stderr)
            );
        };
        run(&["init", "-q"]);
        run(&["config", "user.email", "t@example.com"]);
        run(&["config", "user.name", "T"]);
        run(&["config", "commit.gpgsign", "false"]);
        std::fs::write(dir.join("a.txt"), "hello\nworld\n").unwrap();
        run(&["add", "-A"]);
        run(&["commit", "-q", "-m", "feat: 修任务 t_abcdef12 的日志"]);
        std::fs::write(dir.join("b.txt"), "x\n").unwrap();
        run(&["add", "-A"]);
        run(&["commit", "-q", "-m", "chore: 无关提交"]);
        d
    }

    #[test]
    fn finds_commit_by_task_id_with_stats() {
        let d = tmp_repo("hit");
        let got = commits(&d, "t_abcdef12", 10);
        assert_eq!(got.len(), 1, "{got:?}");
        assert!(got[0].subject.contains("t_abcdef12"));
        assert_eq!(got[0].files, 1);
        assert_eq!(got[0].insertions, 2);
        assert_eq!(got[0].deletions, 0);
        assert!(got[0].at > 0);
        assert_eq!(got[0].hash.len(), 7, "短哈希 7 位（sha1 仓库）");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn unknown_id_empty_and_recent_without_grep() {
        let d = tmp_repo("miss");
        assert!(commits(&d, "t_00000000", 10).is_empty());
        let recent = commits(&d, "", 5);
        assert_eq!(recent.len(), 2);
        assert_eq!(recent[0].subject, "chore: 无关提交");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn rejects_bad_grep_and_bad_path() {
        let d = tmp_repo("bad");
        assert!(commits(&d, "--all; rm -rf /", 5).is_empty());
        assert!(!valid_grep("--all"));
        assert!(valid_grep("t_abcdef12"));
        assert!(valid_grep(""));
        assert!(commits("/definitely/not/here", "t_abcdef12", 5).is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn parse_log_handles_blank_lines_and_missing_stat() {
        let txt = "abc1234\u{1f}标题一\u{1f}1700000000\n\n 2 files changed, 5 insertions(+), 1 deletion(-)\n\ndef5678\u{1f}标题二\u{1f}1700000100\n";
        let v = parse_log(txt);
        assert_eq!(v.len(), 2);
        assert_eq!(v[0].files, 2);
        assert_eq!(v[0].insertions, 5);
        assert_eq!(v[0].deletions, 1);
        assert_eq!(v[1].deletions, 0);
    }
}
