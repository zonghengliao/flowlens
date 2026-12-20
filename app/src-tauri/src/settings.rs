//! 本地 / 远程 Hermes 连接设置。
//!
//! 存在本机用户配置文件里（不随仓库走、不进 localStorage、不写日志）：
//! - macOS:   ~/Library/Application Support/dev.laoliu.flowlens/settings.json
//! - Linux:   $XDG_CONFIG_HOME/flowlens/settings.json（默认 ~/.config/flowlens）
//! - Windows: %APPDATA%\FlowLens\settings.json
//! - 环境变量 FLOWLENS_SETTINGS 可整体覆盖（测试用）
//!
//! macOS 上远程令牌默认存系统 Keychain（service `dev.laoliu.flowlens.remote`，account `remote-token`），
//! settings.json 只留模式与地址；旧配置里的明文令牌会在首次加载时自动迁移进 Keychain。
//! FLOWLENS_NO_KEYCHAIN=1 可关闭（单元测试 / 无 Keychain 环境）。

use serde::{Deserialize, Serialize};
use std::path::PathBuf;

const KC_SERVICE: &str = "dev.laoliu.flowlens.remote";
const KC_ACCOUNT: &str = "remote-token";

fn kc_service() -> String {
    std::env::var("FLOWLENS_KEYCHAIN_SERVICE")
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| KC_SERVICE.to_string())
}

fn keychain_enabled() -> bool {
    cfg!(target_os = "macos") && std::env::var("FLOWLENS_NO_KEYCHAIN").ok().as_deref() != Some("1")
}

#[cfg(target_os = "macos")]
fn keychain_get() -> Option<String> {
    let out = std::process::Command::new("/usr/bin/security")
        .args([
            "find-generic-password",
            "-s",
            &kc_service(),
            "-a",
            KC_ACCOUNT,
            "-w",
        ])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let v = String::from_utf8_lossy(&out.stdout)
        .trim_end_matches(['\r', '\n'])
        .to_string();
    if v.is_empty() {
        None
    } else {
        Some(v)
    }
}

#[cfg(not(target_os = "macos"))]
fn keychain_get() -> Option<String> {
    None
}

#[cfg(target_os = "macos")]
fn keychain_set(token: &str) -> Result<(), String> {
    let out = std::process::Command::new("/usr/bin/security")
        .args([
            "add-generic-password",
            "-U",
            "-a",
            KC_ACCOUNT,
            "-s",
            &kc_service(),
            "-w",
            token,
        ])
        .output()
        .map_err(|e| format!("调用 Keychain 失败：{e}"))?;
    if out.status.success() {
        Ok(())
    } else {
        let msg = String::from_utf8_lossy(&out.stderr).trim().to_string();
        Err(format!("写入 macOS Keychain 失败：{msg}"))
    }
}

#[cfg(not(target_os = "macos"))]
fn keychain_set(_token: &str) -> Result<(), String> {
    Ok(())
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct RemoteCfg {
    /// 例：http://192.168.1.10:59894（不带尾部斜杠）
    pub url: String,
    /// Dashboard session token（Bearer）；只存在本机配置文件
    pub token: String,
}

/// Harness 适配器接入配置（只读监控：不涉及任何凭据，只选数据源与识别规则）。
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(default, rename_all = "camelCase")]
pub struct HarnessCfg {
    /// Codex：扫描 Codex CLI / 桌面端的会话记录目录（只读）
    pub codex_enabled: bool,
    /// 空 = 默认 ~/.codex/sessions
    pub codex_dir: String,
    /// DeepSeek：Hermes 会话库里模型名命中关键词的会话
    pub deepseek_enabled: bool,
    /// 逗号 / 空格分隔，小写比较；默认 "deepseek"
    pub deepseek_keywords: String,
    /// 本地模型（lmstudio / ollama / magnitude-local 等）
    pub local_enabled: bool,
}

impl Default for HarnessCfg {
    fn default() -> Self {
        HarnessCfg {
            codex_enabled: true,
            codex_dir: String::new(),
            deepseek_enabled: true,
            deepseek_keywords: "deepseek".to_string(),
            local_enabled: true,
        }
    }
}

/// 拆 DeepSeek 关键词（小写、去空）。
pub fn keywords(cfg: &HarnessCfg) -> Vec<String> {
    cfg.deepseek_keywords
        .split(|c: char| c == ',' || c == '，' || c == ';' || c == '；' || c.is_whitespace())
        .map(|x| x.trim().to_lowercase())
        .filter(|x| !x.is_empty())
        .collect()
}

/// 规整 Harness 配置：去空白、关键词小写去重（最多 12 个）、目录长度保护。
pub fn normalize_harness(cfg: HarnessCfg) -> Result<HarnessCfg, String> {
    let mut kws: Vec<String> = Vec::new();
    for k in keywords(&cfg) {
        if k.chars().count() > 40 {
            return Err("DeepSeek 关键词太长（每个不超过 40 字符）".to_string());
        }
        if !kws.contains(&k) {
            kws.push(k);
        }
        if kws.len() >= 12 {
            break;
        }
    }
    if cfg.deepseek_enabled && kws.is_empty() {
        return Err("DeepSeek 已启用时至少要保留一个模型关键词（默认 deepseek）".to_string());
    }
    let dir = cfg.codex_dir.trim().to_string();
    if dir.chars().count() > 400 {
        return Err("Codex 会话目录路径太长".to_string());
    }
    if !dir.is_empty() && !(dir.starts_with('/') || dir.starts_with("~/")) {
        return Err("Codex 会话目录要填绝对路径，例如 ~/.codex/sessions".to_string());
    }
    Ok(HarnessCfg {
        codex_enabled: cfg.codex_enabled,
        codex_dir: dir,
        deepseek_enabled: cfg.deepseek_enabled,
        deepseek_keywords: kws.join(", "),
        local_enabled: cfg.local_enabled,
    })
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(default)]
pub struct Settings {
    /// "local" | "remote"
    pub mode: String,
    pub remote: RemoteCfg,
    /// Harness 接入（Codex / DeepSeek / 本地模型）
    pub harness: HarnessCfg,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            mode: "local".to_string(),
            remote: RemoteCfg::default(),
            harness: HarnessCfg::default(),
        }
    }
}

/// 返回给前端的视图：永不包含 token 明文，只给 hasToken。
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SettingsView {
    pub mode: String,
    pub url: String,
    pub has_token: bool,
    pub config_path: String,
}

impl Settings {
    pub fn view(&self) -> SettingsView {
        SettingsView {
            mode: self.mode.clone(),
            url: self.remote.url.clone(),
            has_token: !self.remote.token.trim().is_empty(),
            config_path: settings_path().display().to_string(),
        }
    }
}

pub fn config_dir() -> PathBuf {
    if let Ok(v) = std::env::var("FLOWLENS_CONFIG_DIR") {
        let v = v.trim();
        if !v.is_empty() {
            return PathBuf::from(v);
        }
    }
    #[cfg(target_os = "macos")]
    {
        let home = std::env::var("HOME").unwrap_or_else(|_| "/".into());
        PathBuf::from(home)
            .join("Library")
            .join("Application Support")
            .join("dev.laoliu.flowlens")
    }
    #[cfg(target_os = "windows")]
    {
        let base = std::env::var("APPDATA").unwrap_or_else(|_| ".".into());
        PathBuf::from(base).join("FlowLens")
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let home = std::env::var("HOME").unwrap_or_else(|_| "/".into());
        let base = std::env::var("XDG_CONFIG_HOME").unwrap_or_else(|_| format!("{home}/.config"));
        PathBuf::from(base).join("flowlens")
    }
}

pub fn settings_path() -> PathBuf {
    if let Ok(v) = std::env::var("FLOWLENS_SETTINGS") {
        let v = v.trim();
        if !v.is_empty() {
            return PathBuf::from(v);
        }
    }
    config_dir().join("settings.json")
}

pub fn load() -> Settings {
    let p = settings_path();
    let Ok(raw) = std::fs::read_to_string(&p) else {
        return Settings::default();
    };
    let mut s: Settings = serde_json::from_str(&raw).unwrap_or_default();
    s.mode = normalize_mode(&s.mode);
    s.remote.url = s.remote.url.trim().trim_end_matches('/').to_string();
    s.remote.token = s.remote.token.trim().to_string();
    if keychain_enabled() {
        if let Some(k) = keychain_get() {
            s.remote.token = k;
        } else if !s.remote.token.is_empty() && keychain_set(&s.remote.token).is_ok() {
            // 旧版本把令牌明文放在 settings.json：迁进 Keychain 后立即清掉文件里的明文。
            let _ = write(&s);
        }
    }
    s
}

fn normalize_mode(m: &str) -> String {
    match m.trim().to_ascii_lowercase().as_str() {
        "remote" => "remote".to_string(),
        _ => "local".to_string(),
    }
}

/// 校验并保存。`token`:
/// - Some(非空) → 用新令牌
/// - Some("") / None → 沿用已存令牌（用户只改地址时不强制重填）
pub fn save(mode: &str, url: &str, token: Option<&str>) -> Result<Settings, String> {
    let mode = normalize_mode(mode);
    let url = url.trim().trim_end_matches('/').to_string();
    if mode == "remote" {
        if url.is_empty() {
            return Err("远程模式必须填写地址，例如 http://192.168.1.10:59894".to_string());
        }
        if !(url.starts_with("http://") || url.starts_with("https://")) {
            return Err("远程地址必须以 http:// 或 https:// 开头".to_string());
        }
    }
    let prev = load();
    let token = match token.map(|t| t.trim()) {
        Some(t) if !t.is_empty() => t.to_string(),
        _ => prev.remote.token.clone(),
    };
    let s = Settings {
        mode,
        remote: RemoteCfg { url, token },
        harness: prev.harness,
    };
    if keychain_enabled() && !s.remote.token.is_empty() {
        keychain_set(&s.remote.token)?;
    }
    write(&s)?;
    Ok(s)
}

/// 保存 Harness 接入配置（不动连接设置）。
pub fn save_harness(cfg: HarnessCfg) -> Result<Settings, String> {
    let mut s = load();
    s.harness = normalize_harness(cfg)?;
    write(&s)?;
    Ok(s)
}

fn write(s: &Settings) -> Result<(), String> {
    use std::io::Write;
    let p = settings_path();
    if let Some(dir) = p.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("创建配置目录失败：{e}"))?;
    }
    let tmp = p.with_extension("json.tmp");
    let mut persisted = s.clone();
    if keychain_enabled() {
        persisted.remote.token.clear();
    }
    let body = serde_json::to_string_pretty(&persisted).map_err(|e| e.to_string())?;
    {
        let mut f = std::fs::File::create(&tmp).map_err(|e| format!("写配置失败：{e}"))?;
        f.write_all(body.as_bytes())
            .map_err(|e| format!("写配置失败：{e}"))?;
        f.sync_all().ok();
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600));
    }
    std::fs::rename(&tmp, &p).map_err(|e| format!("保存配置失败：{e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_and_token_keep() {
        let dir = std::env::temp_dir().join(format!("fl_settings_test_{}", std::process::id()));
        std::env::set_var("FLOWLENS_CONFIG_DIR", &dir);
        std::env::remove_var("FLOWLENS_SETTINGS");
        std::env::set_var("FLOWLENS_NO_KEYCHAIN", "1");
        let s = save("remote", "http://127.0.0.1:59894/", Some("tok-abc")).unwrap();
        assert_eq!(s.remote.url, "http://127.0.0.1:59894");
        let l = load();
        assert_eq!(l.mode, "remote");
        assert_eq!(l.remote.token, "tok-abc");
        // 改地址不重填令牌 → 沿用
        let s2 = save("remote", "http://127.0.0.1:60000", Some("")).unwrap();
        assert_eq!(s2.remote.token, "tok-abc");
        // 非法地址
        assert!(save("remote", "ftp://x", Some("t")).is_err());
        // 切回本地
        let s3 = save("local", "", None).unwrap();
        assert_eq!(s3.mode, "local");
        assert_eq!(load().mode, "local");
        let v = load().view();
        assert!(v.has_token);
        // Harness 配置：规整关键词、不动连接设置、非法输入报错
        let s4 = save_harness(HarnessCfg {
            codex_dir: " ~/.codex/sessions ".into(),
            deepseek_keywords: "DeepSeek，foo  deepseek".into(),
            ..HarnessCfg::default()
        })
        .unwrap();
        assert_eq!(s4.harness.codex_dir, "~/.codex/sessions");
        assert_eq!(s4.harness.deepseek_keywords, "deepseek, foo");
        assert_eq!(load().mode, "local");
        assert_eq!(load().remote.token, "tok-abc");
        assert!(save_harness(HarnessCfg {
            deepseek_enabled: true,
            deepseek_keywords: " , ".into(),
            ..HarnessCfg::default()
        })
        .is_err());
        assert!(save_harness(HarnessCfg {
            codex_dir: "relative/dir".into(),
            ..HarnessCfg::default()
        })
        .is_err());
        // 再保存连接设置不会冲掉 Harness 配置
        let s5 = save("local", "", None).unwrap();
        assert_eq!(s5.harness.deepseek_keywords, "deepseek, foo");

        #[cfg(target_os = "macos")]
        {
            // 真 Keychain 路径：用独立 service 名，验证令牌落 Keychain、settings.json 不留明文。
            let svc = format!("dev.laoliu.flowlens.remote.test.{}", std::process::id());
            std::env::set_var("FLOWLENS_KEYCHAIN_SERVICE", &svc);
            std::env::remove_var("FLOWLENS_NO_KEYCHAIN");
            let s4 = save("remote", "http://127.0.0.1:59895", Some("tok-kc")).unwrap();
            assert_eq!(s4.remote.token, "tok-kc");
            let raw = std::fs::read_to_string(dir.join("settings.json")).unwrap();
            assert!(!raw.contains("tok-kc"), "settings.json 不应含令牌明文");
            assert_eq!(load().remote.token, "tok-kc");
            let _ = std::process::Command::new("/usr/bin/security")
                .args(["delete-generic-password", "-s", &svc, "-a", KC_ACCOUNT])
                .output();
            std::env::remove_var("FLOWLENS_KEYCHAIN_SERVICE");
            std::env::set_var("FLOWLENS_NO_KEYCHAIN", "1");
        }

        let _ = std::fs::remove_dir_all(&dir);
        std::env::remove_var("FLOWLENS_NO_KEYCHAIN");
    }
}
