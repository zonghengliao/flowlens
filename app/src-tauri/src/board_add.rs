//! 新建看板 —— 只在「看板下拉菜单 → 新建看板」对话框里显式提交时调用。
//!
//! 走官方 CLI：`hermes kanban boards create <slug> [--name <显示名>]`
//! （argv 数组、不经 shell，20 秒超时）。新建的看板没有注册项目，前端创建后
//! 会自动切过去；看板隔离因此与会话、工作区、队列互相独立。
//!
//! 仅本地模式可用（远程模式没有写权限/接口）。

use serde::Serialize;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use crate::task_create::hermes_bin;

pub const SLUG_MAX: usize = 40;
pub const NAME_MAX: usize = 60;
const RUN_TIMEOUT: Duration = Duration::from_secs(20);

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CreatedBoard {
    pub slug: String,
    pub name: String,
}

/// 看板标识校验：kebab-case（小写字母 / 数字，单个连字符分隔，首尾是字母数字）。
pub fn valid_slug(slug: &str) -> Result<&str, String> {
    let s = slug.trim();
    if s.is_empty() {
        return Err("看板标识不能为空".to_string());
    }
    if s.chars().count() > SLUG_MAX {
        return Err(format!("看板标识太长（最多 {SLUG_MAX} 个字符）"));
    }
    if s.starts_with('-') || s.ends_with('-') {
        return Err("看板标识不能以 - 开头或结尾".to_string());
    }
    if s.contains("--") {
        return Err("看板标识不能有连续连字符".to_string());
    }
    if !s
        .chars()
        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
    {
        return Err("看板标识只允许小写字母、数字和连字符（kebab-case，如 ops-hub）".to_string());
    }
    if !s.chars().next().is_some_and(|c| c.is_ascii_alphanumeric())
        || !s.chars().last().is_some_and(|c| c.is_ascii_alphanumeric())
    {
        return Err("看板标识必须以字母或数字开头结尾".to_string());
    }
    Ok(s)
}

/// 显示名校验（可选）：trim 后为空就不传 --name，由 CLI 按标识自动生成。
pub fn valid_name(name: &str) -> Result<Option<&str>, String> {
    let s = name.trim();
    if s.is_empty() {
        return Ok(None);
    }
    if s.chars().count() > NAME_MAX {
        return Err(format!("显示名称太长（最多 {NAME_MAX} 字）"));
    }
    if s.starts_with('-') {
        return Err("显示名称不能以 - 开头".to_string());
    }
    if s.chars().any(|c| c.is_control()) {
        return Err("显示名称不能包含控制字符".to_string());
    }
    Ok(Some(s))
}

pub fn build_args(slug: &str, name: &str) -> Result<Vec<String>, String> {
    let slug = valid_slug(slug)?;
    let mut a: Vec<String> = vec![
        "kanban".to_string(),
        "boards".to_string(),
        "create".to_string(),
    ];
    if let Some(n) = valid_name(name)? {
        a.push("--name".to_string());
        a.push(n.to_string());
    }
    a.push(slug.to_string());
    Ok(a)
}

pub fn parse_created(slug: &str, name: &str) -> CreatedBoard {
    let n = valid_name(name).ok().flatten().unwrap_or("");
    let name = if n.is_empty() {
        // CLI 默认 Title Case：ops-hub → Ops Hub
        slug.split('-')
            .filter(|w| !w.is_empty())
            .map(|w| {
                let mut cs = w.chars();
                match cs.next() {
                    Some(c) => c.to_ascii_uppercase().to_string() + cs.as_str(),
                    None => String::new(),
                }
            })
            .collect::<Vec<_>>()
            .join(" ")
    } else {
        n.to_string()
    };
    CreatedBoard {
        slug: valid_slug(slug).unwrap_or(slug).to_string(),
        name,
    }
}

/// 真正创建看板：起 hermes 子进程，最多等 20 秒。
fn create_inner(slug: &str, name: &str) -> Result<CreatedBoard, String> {
    let args = build_args(slug, name)?;
    let bin = hermes_bin();
    let mut child = Command::new(&bin)
        .args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("无法启动 Hermes（{}）：{e}", bin.display()))?;

    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {
                if start.elapsed() > RUN_TIMEOUT {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err("Hermes 创建看板超时（20 秒）".to_string());
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(e) => return Err(format!("等待 Hermes 失败：{e}")),
        }
    }
    let out = child
        .wait_with_output()
        .map_err(|e| format!("读取 Hermes 输出失败：{e}"))?;
    let stdout = String::from_utf8_lossy(&out.stdout);
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        let msg = stderr.trim();
        let msg = if msg.is_empty() { stdout.trim() } else { msg };
        let msg = msg
            .lines()
            .filter(|l| !l.trim().is_empty())
            .collect::<Vec<_>>()
            .join(" ");
        return Err(format!(
            "创建看板失败：{}",
            msg.chars().take(300).collect::<String>()
        ));
    }
    let slug = valid_slug(slug)?;
    Ok(parse_created(slug, name))
}

/// 新建看板（含操作审计留痕，FlowLens-50）。
pub fn create(slug: &str, name: &str) -> Result<CreatedBoard, String> {
    let r = create_inner(slug, name);
    crate::audit::record("create_board", slug, r.is_ok(), name);
    r
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slug_validation() {
        assert_eq!(valid_slug(" ops-hub ").unwrap(), "ops-hub");
        assert_eq!(valid_slug("a1").unwrap(), "a1");
        assert!(valid_slug("").is_err());
        assert!(valid_slug("Ops").is_err());
        assert!(valid_slug("ops_hub").is_err());
        assert!(valid_slug("-ops").is_err());
        assert!(valid_slug("ops-").is_err());
        assert!(valid_slug("ops--hub").is_err());
        assert!(valid_slug("ops hub").is_err());
        assert!(valid_slug(&"a".repeat(SLUG_MAX + 1)).is_err());
    }

    #[test]
    fn name_validation() {
        assert_eq!(valid_name("  ").unwrap(), None);
        assert_eq!(valid_name(" 运营中台 ").unwrap(), Some("运营中台"));
        assert!(valid_name("-bad").is_err());
        assert!(valid_name(&"长".repeat(NAME_MAX + 1)).is_err());
        assert!(valid_name("a\nb").is_err());
    }

    #[test]
    fn args_order_and_defaults() {
        let a = build_args("ops-hub", "").unwrap();
        assert_eq!(a, vec!["kanban", "boards", "create", "ops-hub"]);
        let a = build_args("ops-hub", " 运营中台 ").unwrap();
        assert_eq!(
            a,
            vec![
                "kanban",
                "boards",
                "create",
                "--name",
                "运营中台",
                "ops-hub"
            ]
        );
        let b = parse_created("ops-hub", "");
        assert_eq!(b.name, "Ops Hub");
        let b = parse_created("ops-hub", "运营中台");
        assert_eq!(b.name, "运营中台");
    }
}
