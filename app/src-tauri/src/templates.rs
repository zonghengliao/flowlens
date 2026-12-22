//! 本机任务模板文件：与 settings.json 同目录的 templates.json，不写看板库、不碰 ~/.hermes。
//! 最多 20 条；同名覆盖；每次保存做校验 + 原子替换，Unix 权限 600。

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

pub const TPL_MAX: usize = 20;

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TaskTemplate {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub assignee: String,
}

fn take(s: &str, max: usize) -> String {
    s.trim().chars().take(max).collect()
}

fn clean(t: &TaskTemplate) -> Result<TaskTemplate, String> {
    let name = take(&t.name, 40);
    if name.is_empty() {
        return Err("模板名不能为空".to_string());
    }
    let title = take(&t.title, 200);
    if title.is_empty() {
        return Err("标题不能为空".to_string());
    }
    Ok(TaskTemplate {
        name,
        title,
        body: take(&t.body, 4000),
        assignee: take(&t.assignee, 40),
    })
}

fn dedupe(list: Vec<TaskTemplate>) -> Vec<TaskTemplate> {
    let mut out: Vec<TaskTemplate> = Vec::new();
    for it in list {
        let ok = clean(&it);
        if let Ok(t) = ok {
            if let Some(i) = out.iter().position(|x| x.name == t.name) {
                out[i] = t;
            } else if out.len() < TPL_MAX {
                out.push(t);
            }
        }
    }
    out
}

/// 解析文件内容：坏 JSON / 非数组当空表，不抛错。
pub fn parse(raw: &str) -> Vec<TaskTemplate> {
    let list: Vec<TaskTemplate> = serde_json::from_str(raw).unwrap_or_default();
    dedupe(list)
}

pub fn path_with(env: impl Fn(&str) -> Option<String>) -> PathBuf {
    if let Some(p) = env("FLOWLENS_TEMPLATES").map(|s| s.trim().to_string()) {
        if !p.is_empty() {
            return PathBuf::from(p);
        }
    }
    crate::settings::settings_path()
        .parent()
        .map(|d| d.join("templates.json"))
        .unwrap_or_else(|| PathBuf::from("templates.json"))
}

pub fn templates_path() -> PathBuf {
    path_with(|k| std::env::var(k).ok())
}

pub fn load_from(path: &Path) -> Vec<TaskTemplate> {
    std::fs::read_to_string(path)
        .map(|s| parse(&s))
        .unwrap_or_default()
}

pub fn save_to(path: &Path, list: Vec<TaskTemplate>) -> Result<Vec<TaskTemplate>, String> {
    let mut out: Vec<TaskTemplate> = Vec::new();
    for it in list {
        let t = clean(&it)?;
        if let Some(i) = out.iter().position(|x| x.name == t.name) {
            out[i] = t;
        } else if out.len() >= TPL_MAX {
            return Err(format!("模板最多 {TPL_MAX} 个，先删掉不用的"));
        } else {
            out.push(t);
        }
    }
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("建配置目录失败：{e}"))?;
    }
    let body = serde_json::to_string_pretty(&out).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, body).map_err(|e| format!("写模板文件失败：{e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600));
    }
    std::fs::rename(&tmp, path).map_err(|e| format!("替换模板文件失败：{e}"))?;
    Ok(out)
}

pub fn load() -> Vec<TaskTemplate> {
    load_from(&templates_path())
}

pub fn save(list: Vec<TaskTemplate>) -> Result<Vec<TaskTemplate>, String> {
    save_to(&templates_path(), list)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!(
            "fl_tpl_test_{}_{}_{}",
            std::process::id(),
            tag,
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d.join("templates.json")
    }

    #[test]
    fn roundtrip_and_dedupe() {
        let p = tmp("rt");
        let out = save_to(
            &p,
            vec![
                TaskTemplate {
                    name: " A ".into(),
                    title: " 标题 ".into(),
                    body: "正文".into(),
                    assignee: "manong".into(),
                },
                TaskTemplate {
                    name: "A".into(),
                    title: "新版".into(),
                    body: "".into(),
                    assignee: "".into(),
                },
                TaskTemplate {
                    name: "B".into(),
                    title: "b".into(),
                    body: "x".repeat(5000),
                    assignee: "".into(),
                },
            ],
        )
        .unwrap();
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].name, "A");
        assert_eq!(out[0].title, "新版");
        assert_eq!(out[1].body.chars().count(), 4000);
        let back = load_from(&p);
        assert_eq!(back, out);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(&p).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
        let _ = std::fs::remove_dir_all(p.parent().unwrap());
    }

    #[test]
    fn rejects_empty_and_overflow() {
        let p = tmp("err");
        assert_eq!(
            save_to(
                &p,
                vec![TaskTemplate {
                    name: " ".into(),
                    title: "t".into(),
                    ..Default::default()
                }]
            )
            .unwrap_err(),
            "模板名不能为空"
        );
        assert_eq!(
            save_to(
                &p,
                vec![TaskTemplate {
                    name: "a".into(),
                    title: " ".into(),
                    ..Default::default()
                }]
            )
            .unwrap_err(),
            "标题不能为空"
        );
        let many: Vec<TaskTemplate> = (0..TPL_MAX + 1)
            .map(|i| TaskTemplate {
                name: format!("T{i}"),
                title: "t".into(),
                ..Default::default()
            })
            .collect();
        assert!(save_to(&p, many).unwrap_err().contains("最多"));
        let _ = std::fs::remove_dir_all(p.parent().unwrap());
    }

    #[test]
    fn missing_or_bad_file_is_empty_and_path_override() {
        let p = tmp("bad");
        assert!(load_from(&p).is_empty());
        std::fs::write(&p, "not json").unwrap();
        assert!(load_from(&p).is_empty());
        let q = path_with(|k| {
            if k == "FLOWLENS_TEMPLATES" {
                Some(" /tmp/x/t.json ".into())
            } else {
                None
            }
        });
        assert_eq!(q, PathBuf::from("/tmp/x/t.json"));
        let _ = std::fs::remove_dir_all(p.parent().unwrap());
    }
}
