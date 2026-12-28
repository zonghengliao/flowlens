//! 可用模型清单 —— 给「自然语言建卡」的模型下拉框用。
//!
//! 来源就是本机 Hermes 自己的配置：`~/.hermes/config.yaml`（全局）+ 当前 profile 的
//! `config.yaml`（覆盖全局）。解析出：
//! - `model.default` / `model.provider`：Hermes 默认模型（排在最前，标「Hermes 默认」）；
//! - `providers.<name>.models`：自建 / 本地 provider（如 Magnitude 本地 Qwen4），
//!   走 CLI 时需要 `--provider custom:<name>`；本地地址标「本地」。
//! DeepSeek 官方除默认模型外，附带两个已验证可用的型号（chat / reasoner）。
//! 本地 provider 会尝试 GET `<base_url>/models` 取展示名（1.5 秒超时），拿不到就退回模型 id。

use serde::Serialize;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::PathBuf;
use std::time::Duration;

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ModelChoice {
    pub id: String,
    pub label: String,
    pub provider: String,
    pub is_default: bool,
    pub local: bool,
}

struct ProvCfg {
    key: String,
    display: String,
    base_url: Option<String>,
    models: Vec<String>,
}

fn is_local_url(u: &str) -> bool {
    let l = u.to_ascii_lowercase();
    l.contains("127.0.0.1")
        || l.contains("localhost")
        || l.contains("0.0.0.0")
        || l.contains("[::1]")
}

/// 合并多份配置文本，产出模型清单（纯函数，便于测试；`names` 是 模型id → 展示名）。
pub fn collect(yamls: &[&str], names: &HashMap<String, String>) -> Vec<ModelChoice> {
    let mut def_model: Option<String> = None;
    let mut def_provider = String::from("deepseek");
    let mut provs: BTreeMap<String, ProvCfg> = BTreeMap::new();

    for y in yamls {
        let Ok(v) = serde_yaml::from_str::<serde_yaml::Value>(y) else {
            continue;
        };
        if let Some(m) = v.get("model") {
            if let Some(d) = m.get("default").and_then(|x| x.as_str()) {
                if !d.trim().is_empty() {
                    def_model = Some(d.trim().to_string());
                }
            }
            if let Some(p) = m.get("provider").and_then(|x| x.as_str()) {
                if !p.trim().is_empty() {
                    def_provider = p.trim().to_string();
                }
            }
        }
        if let Some(ps) = v.get("providers").and_then(|x| x.as_mapping()) {
            for (k, cfg) in ps {
                let Some(key) = k.as_str() else { continue };
                let e = provs.entry(key.to_string()).or_insert(ProvCfg {
                    key: key.to_string(),
                    display: key.to_string(),
                    base_url: None,
                    models: Vec::new(),
                });
                if let Some(n) = cfg.get("name").and_then(|x| x.as_str()) {
                    e.display = n.to_string();
                }
                if let Some(b) = cfg.get("base_url").and_then(|x| x.as_str()) {
                    e.base_url = Some(b.to_string());
                }
                if let Some(ms) = cfg.get("models").and_then(|x| x.as_mapping()) {
                    for (mk, _) in ms {
                        if let Some(mid) = mk.as_str() {
                            if !e.models.iter().any(|x| x == mid) {
                                e.models.push(mid.to_string());
                            }
                        }
                    }
                }
            }
        }
    }

    let mut out: Vec<ModelChoice> = Vec::new();
    let mut seen: HashSet<(String, String)> = HashSet::new();

    // 1) Hermes 默认模型
    if let Some(dm) = def_model {
        let prov_key = def_provider
            .strip_prefix("custom:")
            .unwrap_or(&def_provider)
            .to_string();
        let local = provs
            .get(&prov_key)
            .and_then(|p| p.base_url.as_deref())
            .map(is_local_url)
            .unwrap_or(false);
        let shown = names
            .get(&dm)
            .cloned()
            .unwrap_or_else(|| dm.rsplit('/').next().unwrap_or(&dm).to_string());
        seen.insert((def_provider.clone(), dm.clone()));
        out.push(ModelChoice {
            label: format!("{shown} · Hermes 默认"),
            id: dm,
            provider: def_provider.clone(),
            is_default: true,
            local,
        });
    }

    // 2) DeepSeek 官方补充型号（2026-12-20 实测可用）
    if def_provider == "deepseek" || provs.contains_key("deepseek") {
        for (id, label) in [
            ("deepseek-flash", "deepseek-flash · DeepSeek"),
            ("deepseek-chat", "deepseek-chat · DeepSeek"),
            ("deepseek-reasoner", "deepseek-reasoner · DeepSeek"),
        ] {
            if seen.insert(("deepseek".to_string(), id.to_string())) {
                out.push(ModelChoice {
                    id: id.to_string(),
                    label: label.to_string(),
                    provider: "deepseek".to_string(),
                    is_default: false,
                    local: false,
                });
            }
        }
    }

    // 3) 配置里声明了 models 的自建 / 本地 provider
    for p in provs.values() {
        if p.models.is_empty() {
            continue;
        }
        let provider_id = format!("custom:{}", p.key);
        let local = p.base_url.as_deref().map(is_local_url).unwrap_or(false);
        for mid in &p.models {
            if !seen.insert((provider_id.clone(), mid.clone())) {
                continue;
            }
            let shown = names
                .get(mid)
                .cloned()
                .unwrap_or_else(|| mid.rsplit('/').next().unwrap_or(mid).to_string());
            let label = if local {
                format!("{shown} · 本地 {}", p.display)
            } else {
                format!("{shown} · {}", p.display)
            };
            out.push(ModelChoice {
                id: mid.clone(),
                label,
                provider: provider_id.clone(),
                is_default: false,
                local,
            });
        }
    }
    out
}

/// 本机要读的配置文件（全局 → 当前 profile，后者覆盖前者）。
///
/// 根目录统一取 [`crate::hermes::hermes_home`]：显式 `FLOWLENS_HOME` 优先，否则平台主目录
/// （Windows USERPROFILE / Unix HOME）下的 `.hermes`。这样 Windows 安装不再因为缺少 HOME 而得到空模型列表。
pub fn config_paths() -> Vec<PathBuf> {
    let root = crate::hermes::hermes_home();
    let profile = std::env::var("FLOWLENS_HERMES_PROFILE")
        .ok()
        .filter(|s| !s.trim().is_empty());
    config_paths_in(&root, profile.as_deref())
}

/// 纯路径解析（便于测试）：root 为 `.hermes` / `FLOWLENS_HOME` 根目录。
fn config_paths_in(root: &std::path::Path, profile_override: Option<&str>) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let global = root.join("config.yaml");
    if global.is_file() {
        out.push(global);
    }
    let profile = profile_override
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| {
            std::fs::read_to_string(root.join("active_profile"))
                .ok()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        });
    if let Some(p) = profile {
        let f = root.join("profiles").join(p).join("config.yaml");
        if f.is_file() {
            out.push(f);
        }
    }
    out
}

/// 取本地 provider 的模型展示名：GET `<base_url>/models`（1.5 秒超时，失败就空表）。
fn fetch_names(base_url: &str) -> HashMap<String, String> {
    let mut out = HashMap::new();
    let url = format!("{}/models", base_url.trim_end_matches('/'));
    let Ok(client) = reqwest::blocking::Client::builder()
        .timeout(Duration::from_millis(1500))
        .build()
    else {
        return out;
    };
    let Ok(resp) = client.get(&url).send() else {
        return out;
    };
    let Ok(v) = resp.json::<serde_json::Value>() else {
        return out;
    };
    let arr = v
        .get("data")
        .and_then(|x| x.as_array())
        .cloned()
        .or_else(|| v.get("models").and_then(|x| x.as_array()).cloned())
        .unwrap_or_default();
    for it in arr {
        let id = it
            .get("id")
            .or_else(|| it.get("model"))
            .and_then(|x| x.as_str())
            .unwrap_or("");
        let name = it.get("name").and_then(|x| x.as_str()).unwrap_or("");
        if !id.is_empty() && !name.is_empty() && name != id {
            out.insert(id.to_string(), name.to_string());
        }
    }
    out
}

fn provider_base_urls(yamls: &[String]) -> HashMap<String, String> {
    let mut out = HashMap::new();
    for y in yamls {
        let Ok(v) = serde_yaml::from_str::<serde_yaml::Value>(y) else {
            continue;
        };
        if let Some(ps) = v.get("providers").and_then(|x| x.as_mapping()) {
            for (k, cfg) in ps {
                if let (Some(key), Some(b)) =
                    (k.as_str(), cfg.get("base_url").and_then(|x| x.as_str()))
                {
                    if is_local_url(b) {
                        out.insert(key.to_string(), b.to_string());
                    }
                }
            }
        }
    }
    out
}

/// 读本机配置，列出可选模型（默认模型排第一）。
pub fn list_models() -> Vec<ModelChoice> {
    let paths = config_paths();
    let yamls: Vec<String> = paths
        .iter()
        .filter_map(|p| std::fs::read_to_string(p).ok())
        .collect();
    let mut names: HashMap<String, String> = HashMap::new();
    for b in provider_base_urls(&yamls).values() {
        names.extend(fetch_names(b));
    }
    let refs: Vec<&str> = yamls.iter().map(String::as_str).collect();
    collect(&refs, &names)
}

#[cfg(test)]
mod tests {
    use super::*;

    const GLOBAL: &str = r#"
model:
  default: deepseek-flash
  provider: deepseek
providers:
  deepseek:
    request_timeout_seconds: 600
  magnitude:
    name: Magnitude
    base_url: http://127.0.0.1:10100/inference/v1/proxies/hermes
    models:
      magnitude-local/hf:lmstudio-community/Qwen4-35B-A3B-GGUF/Qwen4-35B-A3B-Q8_0-00001-of-00002.gguf:
        context_length: 1048576
"#;

    #[test]
    fn config_paths_follow_root_and_profile_override() {
        let dir = std::env::temp_dir().join(format!(
            "fl_models_test_{}_{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let p1 = dir.join("profiles").join("p1");
        std::fs::create_dir_all(&p1).unwrap();
        std::fs::write(dir.join("config.yaml"), "model: {default: g}\n").unwrap();
        std::fs::write(dir.join("active_profile"), " p1 \n").unwrap();
        std::fs::write(p1.join("config.yaml"), "model: {default: over}\n").unwrap();

        // 全局 + active_profile 指到的 profile
        assert_eq!(
            config_paths_in(&dir, None),
            vec![dir.join("config.yaml"), p1.join("config.yaml")]
        );
        // 显式 profile 覆盖 active_profile；profile 配置不存在时只留全局
        assert_eq!(
            config_paths_in(&dir, Some("nope")),
            vec![dir.join("config.yaml")]
        );
        assert_eq!(
            config_paths_in(&dir, Some("p1")),
            vec![dir.join("config.yaml"), p1.join("config.yaml")]
        );
        // 空根目录 → 空列表
        assert!(config_paths_in(&dir.join("missing"), None).is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn default_deepseek_and_local_custom_listed() {
        let mut names = HashMap::new();
        let mid = "magnitude-local/hf:lmstudio-community/Qwen4-35B-A3B-GGUF/Qwen4-35B-A3B-Q8_0-00001-of-00002.gguf";
        names.insert(mid.to_string(), "Qwen4 35B A3B".to_string());
        let r = collect(&[GLOBAL], &names);
        assert_eq!(r[0].id, "deepseek-flash");
        assert!(r[0].is_default);
        assert_eq!(r[0].provider, "deepseek");
        assert!(!r[0].local);
        // 默认模型不重复出现
        assert_eq!(r.iter().filter(|m| m.id == "deepseek-flash").count(), 1);
        assert!(r
            .iter()
            .any(|m| m.id == "deepseek-chat" && m.provider == "deepseek"));
        assert!(r.iter().any(|m| m.id == "deepseek-reasoner"));
        let local = r.iter().find(|m| m.id == mid).unwrap();
        assert_eq!(local.provider, "custom:magnitude");
        assert!(local.local);
        assert_eq!(local.label, "Qwen4 35B A3B · 本地 Magnitude");
    }

    #[test]
    fn profile_overrides_default_and_no_names_fallback() {
        let prof = r#"
model:
  default: custom-model-x
  provider: custom:magnitude
"#;
        let r = collect(&[GLOBAL, prof], &HashMap::new());
        assert_eq!(r[0].id, "custom-model-x");
        assert_eq!(r[0].provider, "custom:magnitude");
        assert!(r[0].is_default);
        // 没拿到展示名时退回文件名
        let mid = "magnitude-local/hf:lmstudio-community/Qwen4-35B-A3B-GGUF/Qwen4-35B-A3B-Q8_0-00001-of-00002.gguf";
        let local = r.iter().find(|m| m.id == mid).unwrap();
        assert_eq!(
            local.label,
            "Qwen4-35B-A3B-Q8_0-00001-of-00002.gguf · 本地 Magnitude"
        );
    }

    #[test]
    fn bad_yaml_ignored_and_remote_custom_not_local() {
        let y = r#"
model:
  default: foo
  provider: deepseek
providers:
  remote:
    name: Remote
    base_url: https://api.example.com/v1
    models:
      big-model:
        context_length: 128000
"#;
        let r = collect(&["::not yaml:: [", y], &HashMap::new());
        assert_eq!(r[0].id, "foo");
        let m = r.iter().find(|x| x.id == "big-model").unwrap();
        assert_eq!(m.provider, "custom:remote");
        assert!(!m.local);
        assert_eq!(m.label, "big-model · Remote");
    }
}
