//! 项目解析 / 新增项目 —— 新建任务对话框的「项目」输入框既可选已有，
//! 也可以直接敲一个新名字：不匹配已有项目就走 `hermes project create <名字> --board <看板>`
//! （官方 CLI、argv 数组、不经 shell），把新项目建出来并绑定到当前看板，再用于建任务。
//!
//! 已有项目读取沿用 `hermes::list_projects`（只读 profile 的 projects.db）。

use crate::cli::{self, CliError};
use crate::hermes;
use crate::model::ProjectInfo;
use crate::task_create::{hermes_bin, prepare_cli_env, valid_board};
use serde::Serialize;
use std::path::Path;
use std::process::Command;
use std::time::Duration;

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

/// 校验可选项目标识：空串视为「不指定」；非空必须 kebab-case、≤40 字符。
pub fn valid_slug(slug: &str) -> Result<Option<String>, String> {
    let s = slug.trim();
    if s.is_empty() {
        return Ok(None);
    }
    if s.chars().count() > 40 {
        return Err("项目标识太长（最多 40 个字符）".to_string());
    }
    let ok = s
        .chars()
        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        && !s.starts_with('-')
        && !s.ends_with('-')
        && !s.contains("--");
    if !ok {
        return Err(
            "项目标识只允许小写字母、数字和单个连字符（kebab-case，如 ops-hub）".to_string(),
        );
    }
    Ok(Some(s.to_string()))
}

/// 展开工作目录里的 `~` / `~/` / `~\`（纯函数，便于单测）：
/// 优先保留输入的分隔符风格；没有可用 home 时原样返回（随后绝对路径校验会给出明确错误）。
fn expand_tilde(raw: &str, home: Option<&Path>) -> String {
    let raw = raw.trim();
    let home = home
        .map(|h| h.to_string_lossy().into_owned())
        .unwrap_or_default();
    if raw == "~" || raw == "~/" || raw == "~\\" {
        return if home.is_empty() {
            raw.to_string()
        } else {
            home
        };
    }
    if let Some(rest) = raw.strip_prefix("~/") {
        if !home.is_empty() {
            return format!("{home}/{rest}");
        }
    }
    if let Some(rest) = raw.strip_prefix("~\\") {
        if !home.is_empty() {
            return format!("{home}\\{rest}");
        }
    }
    raw.to_string()
}

/// 校验可选工作目录：空 → None；非空必须是已存在的绝对路径（支持 `~` 展开，主目录走统一平台解析）。
pub fn valid_path(path: &str) -> Result<Option<String>, String> {
    let raw = path.trim();
    if raw.is_empty() {
        return Ok(None);
    }
    let expanded = expand_tilde(raw, crate::settings::home_dir().as_deref());
    let p = Path::new(&expanded);
    if !p.is_absolute() {
        return Err(
            "工作目录要填绝对路径（如 /Users/you/projects/demo 或 C:\\work\\demo）".to_string(),
        );
    }
    if !p.is_dir() {
        return Err(format!("工作目录不存在或不是目录：{expanded}"));
    }
    Ok(Some(expanded))
}

/// 运行 `hermes project create`（argv 数组、不经 shell），返回新建项目信息。
fn run_create(
    board: &str,
    name: &str,
    slug: Option<&str>,
    path: Option<&str>,
) -> Result<EnsuredProject, String> {
    let r = run_create_inner(board, name, slug, path);
    crate::audit::record(
        "create_project",
        &format!("{board}/{name}"),
        r.is_ok(),
        name,
    );
    r
}

fn run_create_inner(
    board: &str,
    name: &str,
    slug: Option<&str>,
    path: Option<&str>,
) -> Result<EnsuredProject, String> {
    let bin = hermes_bin();
    let mut cmd = Command::new(&bin);
    prepare_cli_env(&mut cmd);
    cmd.args(["project", "create"]);
    if let Some(s) = slug {
        cmd.args(["--slug", s]);
    }
    cmd.args(["--board", board, name]);
    if let Some(p) = path {
        cmd.arg(p);
    }
    let out = cli::run(&mut cmd, RUN_TIMEOUT).map_err(|e| match e {
        CliError::Spawn(e) => format!("无法启动 Hermes 创建项目：{e}"),
        CliError::Wait(e) => format!("等待 Hermes 创建项目失败：{e}"),
        CliError::Read(e) => format!("读取 Hermes 输出失败：{e}"),
    })?;
    if out.timed_out {
        return Err("新建项目超时（20 秒）".to_string());
    }
    let stdout = out.stdout;
    let stderr = out.stderr;
    if !out.success {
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
    run_create(board, name, None, None)
}

/// 项目菜单「新建项目」用：名字必填，标识 / 工作目录可选；重名直接报错不静默复用。
pub fn create(
    board: &str,
    input: &str,
    slug: Option<&str>,
    path: Option<&str>,
) -> Result<EnsuredProject, String> {
    if !valid_board(board) {
        return Err("看板名称不合法".to_string());
    }
    let name = valid_project_name(input)?;
    let existing = hermes::list_projects(board).unwrap_or_default();
    if let Some(p) = match_existing(&existing, name) {
        return Err(format!("项目「{name}」已存在（{}）", p.id));
    }
    let slug = valid_slug(slug.unwrap_or(""))?;
    let path = valid_path(path.unwrap_or(""))?;
    if let Some(s) = slug.as_deref() {
        if let Some(p) = match_existing(&existing, s) {
            return Err(format!("项目标识「{s}」已被占用（{}）", p.id));
        }
    }
    run_create(board, name, slug.as_deref(), path.as_deref())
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

    #[test]
    fn slug_validation() {
        assert_eq!(valid_slug("  ").unwrap(), None);
        assert_eq!(valid_slug("ops-hub").unwrap().as_deref(), Some("ops-hub"));
        assert_eq!(valid_slug("flow2").unwrap().as_deref(), Some("flow2"));
        assert!(valid_slug("-ops").is_err());
        assert!(valid_slug("ops-").is_err());
        assert!(valid_slug("ops--hub").is_err());
        assert!(valid_slug("Ops").is_err());
        assert!(valid_slug("运营").is_err());
        assert!(valid_slug(&"a".repeat(41)).is_err());
    }

    #[test]
    fn tilde_expansion_handles_unix_and_windows_homes() {
        let unix = Path::new("/home/me");
        assert_eq!(expand_tilde("~", Some(unix)), "/home/me");
        assert_eq!(
            expand_tilde(" ~/work/repo ", Some(unix)),
            "/home/me/work/repo"
        );
        assert_eq!(
            expand_tilde("~\\work\\repo", Some(unix)),
            "/home/me\\work\\repo"
        );
        let win = Path::new("C:\\Users\\me");
        assert_eq!(expand_tilde("~", Some(win)), "C:\\Users\\me");
        assert_eq!(
            expand_tilde("~\\work\\repo", Some(win)),
            "C:\\Users\\me\\work\\repo"
        );
        assert_eq!(
            expand_tilde("~/work/repo", Some(win)),
            "C:\\Users\\me/work/repo"
        );
        // 没 home：不要拼出相对路径 / 错误路径，原样交回给绝对路径校验
        assert_eq!(expand_tilde("~/x", None), "~/x");
        assert_eq!(expand_tilde("~", None), "~");
        assert_eq!(expand_tilde("~\\", None), "~\\");
        assert_eq!(expand_tilde("C:\\work", Some(win)), "C:\\work");
    }

    #[test]
    fn path_validation() {
        assert_eq!(valid_path("  ").unwrap(), None);
        let tmp = std::env::temp_dir();
        let got = valid_path(&tmp.to_string_lossy()).unwrap();
        assert!(got.is_some());
        assert!(valid_path("relative/dir").is_err());
        assert!(valid_path("/definitely/not/here/xyz").is_err());
        if let Some(home) = crate::settings::home_dir() {
            let home = home.to_string_lossy().to_string();
            assert_eq!(
                valid_path("~/").unwrap().as_deref(),
                valid_path(&home).unwrap().as_deref()
            );
        }
    }
}
