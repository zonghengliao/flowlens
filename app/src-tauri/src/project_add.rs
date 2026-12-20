//! 项目解析 / 新增项目 —— 新建任务对话框的「项目」输入框既可选已有，
//! 也可以直接敲一个新名字：不匹配已有项目就走 `hermes project create <名字> --board <看板>`
//! （官方 CLI、argv 数组、不经 shell），把新项目建出来并绑定到当前看板，再用于建任务。
//!
//! 已有项目读取沿用 `hermes::list_projects`（只读 profile 的 projects.db）。

use crate::hermes;
use crate::model::ProjectInfo;
use crate::task_create::{hermes_bin, valid_board};
use serde::Serialize;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const NAME_MAX: usize = 80;
const RUN_TIMEOUT: Duration = Duration::from_secs(20);

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EnsuredProject {
    pub id: String,
    pub slug: String,
    pub name: String,
    /// true = 本次新建；false = 命中已有项目
    pub created: bool,
}

/// 校验新项目名字（字符串会作为 argv 传给 CLI，不经过 shell，这里只挡明显非法值）。
pub fn valid_project_name(name: &str) -> Result<&str, String> {
    let n = name.trim();
    if n.is_empty() {
        return Err("项目名不能为空".to_string());
    }
    if n.chars().count() > NAME_MAX {
        return Err(format!("项目名太长（最多 {NAME_MAX} 字）"));
    }
    if n.starts_with('-') {
        return Err("项目名不能以 - 开头".to_string());
    }
    if n.chars().any(|c| c.is_control()) {
        return Err("项目名不能包含换行或控制字符".to_string());
    }
    Ok(n)
}

/// 在已有项目里按 id / slug / 名称（忽略大小写与首尾空白）查找。
pub fn match_existing<'a>(existing: &'a [ProjectInfo], input: &str) -> Option<&'a ProjectInfo> {
    let t = input.trim().to_lowercase();
    if t.is_empty() {
        return None;
    }
    existing.iter().find(|p| {
        p.id.to_lowercase() == t
            || p.slug.trim().to_lowercase() == t
            || p.name.trim().to_lowercase() == t
    })
}

/// 从 `hermes project create` 的输出里抠项目 id（`p_` + 至少 6 位十六进制）。
pub fn extract_project_id(out: &str) -> Option<String> {
    let b = out.as_bytes();
    let mut i = 0usize;
    while i + 8 <= b.len() {
        if b[i] == b'p'
            && b[i + 1] == b'_'
            && (i == 0 || !(b[i - 1].is_ascii_alphanumeric() || b[i - 1] == b'_'))
        {
            let mut j = i + 2;
            while j < b.len() && b[j].is_ascii_hexdigit() {
                j += 1;
            }
            if j - (i + 2) >= 6 {
                return Some(out[i..j].to_string());
            }
        }
        i += 1;
    }
    None
}

/// 从 `Created project <slug> (p_xxx)` 里取 slug。
pub fn extract_slug(out: &str) -> Option<String> {
    for line in out.lines() {
        if let Some(rest) = line.trim().strip_prefix("Created project ") {
            if let Some(tok) = rest.split_whitespace().next() {
                if !tok.is_empty() {
                    return Some(tok.to_string());
                }
            }
        }
    }
    None
}

/// 解析 / 新建项目。输入命中已有（id/slug/名称）直接返回；否则调 CLI 新建并绑定看板。
pub fn ensure(board: &str, input: &str) -> Result<EnsuredProject, String> {
    if !valid_board(board) {
        return Err("看板名称不合法".to_string());
    }
    let existing = hermes::list_projects(board).unwrap_or_default();
    if let Some(p) = match_existing(&existing, input) {
        return Ok(EnsuredProject {
            id: p.id.clone(),
            slug: p.slug.clone(),
            name: if p.name.is_empty() {
                p.slug.clone()
            } else {
                p.name.clone()
            },
            created: false,
        });
    }
    let name = valid_project_name(input)?;
    let bin = hermes_bin();
    let mut child = Command::new(&bin)
        .args(["project", "create", name, "--board", board])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("无法启动 Hermes 创建项目：{e}"))?;
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {
                if start.elapsed() > RUN_TIMEOUT {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err("新建项目超时（20 秒）".to_string());
                }
                std::thread::sleep(Duration::from_millis(40));
            }
            Err(e) => return Err(format!("等待 Hermes 创建项目失败：{e}")),
        }
    }
    let out = child
        .wait_with_output()
        .map_err(|e| format!("读取 Hermes 输出失败：{e}"))?;
    let stdout = String::from_utf8_lossy(&out.stdout).to_string();
    let stderr = String::from_utf8_lossy(&out.stderr).to_string();
    if !out.status.success() {
        let detail = if stderr.trim().is_empty() {
            stdout.trim()
        } else {
            stderr.trim()
        };
        return Err(format!(
            "新建项目失败：{}",
            detail.chars().take(300).collect::<String>()
        ));
    }
    let id = extract_project_id(&stdout)
        .ok_or_else(|| format!("新建项目成功但没解析到项目 id：{}", stdout.trim()))?;
    // 从 list_projects 复核（同时拿到最终 slug / 名称）
    let after = hermes::list_projects(board).unwrap_or_default();
    if let Some(p) = after.iter().find(|p| p.id == id) {
        return Ok(EnsuredProject {
            id: p.id.clone(),
            slug: p.slug.clone(),
            name: if p.name.is_empty() {
                name.to_string()
            } else {
                p.name.clone()
            },
            created: true,
        });
    }
    Ok(EnsuredProject {
        id,
        slug: extract_slug(&stdout).unwrap_or_default(),
        name: name.to_string(),
        created: true,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn proj(id: &str, slug: &str, name: &str) -> ProjectInfo {
        ProjectInfo {
            id: id.into(),
            slug: slug.into(),
            name: name.into(),
            primary_path: String::new(),
            board_slug: "dev".into(),
            profile: "laoliu".into(),
        }
    }

    #[test]
    fn parse_create_output() {
        let out = "Created project flowlens (p_48f7cfa0)\nflowlens  [p_48f7cfa0]\n  name:    FlowLens临时测试\n  board:   dev\n";
        assert_eq!(extract_project_id(out).as_deref(), Some("p_48f7cfa0"));
        assert_eq!(extract_slug(out).as_deref(), Some("flowlens"));
        assert_eq!(extract_project_id("no id here"), None);
        assert_eq!(extract_project_id("xp_1234567"), None);
        assert_eq!(extract_project_id("p_abc"), None);
    }

    #[test]
    fn match_by_id_slug_or_name_ci() {
        let list = vec![
            proj("p_5e3b67a3", "cloudpivot", "云枢 CloudPivot"),
            proj("p_11111111", "ops-hub", "运营中台"),
        ];
        assert_eq!(
            match_existing(&list, "p_5e3b67a3").unwrap().slug,
            "cloudpivot"
        );
        assert_eq!(
            match_existing(&list, "CloudPivot").unwrap().id,
            "p_5e3b67a3"
        );
        assert_eq!(
            match_existing(&list, " 云枢 cloudpivot ").unwrap().id,
            "p_5e3b67a3"
        );
        assert_eq!(match_existing(&list, "运营中台").unwrap().slug, "ops-hub");
        assert!(match_existing(&list, "新项目").is_none());
        assert!(match_existing(&list, "   ").is_none());
    }

    #[test]
    fn project_name_validation() {
        assert_eq!(valid_project_name("  新项目 ").unwrap(), "新项目");
        assert!(valid_project_name("").is_err());
        assert!(valid_project_name("   ").is_err());
        assert!(valid_project_name("-项目").is_err());
        assert!(valid_project_name("a\nb").is_err());
        assert!(valid_project_name(&"长".repeat(81)).is_err());
    }
}
