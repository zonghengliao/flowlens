//! 构建号注入（复评 P2-7）：把 git 短哈希 / 提交总数（构建号）/ 构建时间塞进二进制，
//! 这样安装包不再是恒定的 0.1.0——设置页「关于」、诊断信息、远程 User-Agent 都能看出
//! 手上这份是不是最新构建。
//!
//! 做法：`cargo:rustc-env=…` 只在 build.rs 真的重跑时刷新；git 状态用 `rerun-if-changed`
//! 盯住 HEAD 与 refs，所以同一个提交重复 `cargo build` 不会把构建时间改掉（可复现）。
//! 三个值都允许用同名环境变量覆盖（CI / 无 git 的源码包用）。

use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

/// 跑一条 git 命令取一行输出；不在 git 仓库里（或没装 git）返回 None，由调用方兜底。
fn git(args: &[&str]) -> Option<String> {
    let out = Command::new("git").args(args).output().ok()?;
    if !out.status.success() {
        return None;
    }
    let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if s.is_empty() {
        None
    } else {
        Some(s)
    }
}

/// 环境变量优先，其次 git，最后兜底。
fn pick(env: &str, git_args: &[&str], fallback: &str) -> String {
    if let Ok(v) = std::env::var(env) {
        let t = v.trim();
        if !t.is_empty() {
            return t.to_string();
        }
    }
    git(git_args).unwrap_or_else(|| fallback.to_string())
}

fn main() {
    let sha = pick(
        "FLOWLENS_GIT_SHA",
        &["rev-parse", "--short=7", "HEAD"],
        "nogit",
    );
    let build_no = pick("FLOWLENS_BUILD_NO", &["rev-list", "--count", "HEAD"], "0");
    let epoch = std::env::var("FLOWLENS_BUILD_TIME")
        .ok()
        .and_then(|v| v.trim().parse::<u64>().ok())
        .unwrap_or_else(|| {
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0)
        });

    println!("cargo:rustc-env=FLOWLENS_GIT_SHA={sha}");
    println!("cargo:rustc-env=FLOWLENS_BUILD_NO={build_no}");
    println!("cargo:rustc-env=FLOWLENS_BUILD_TIME={epoch}");

    // git 变了才重跑：HEAD（分支切换 / 提交）+ 分支引用目录
    println!("cargo:rerun-if-changed=.git/HEAD");
    println!("cargo:rerun-if-changed=.git/refs/heads");
    println!("cargo:rerun-if-changed=.git/packed-refs");
    println!("cargo:rerun-if-env-changed=FLOWLENS_GIT_SHA");
    println!("cargo:rerun-if-env-changed=FLOWLENS_BUILD_NO");
    println!("cargo:rerun-if-env-changed=FLOWLENS_BUILD_TIME");

    tauri_build::build()
}
