//! 本地 / 远程 Hermes 连接设置。
//!
//! 存在本机用户配置文件里（不随仓库走、不进 localStorage、不写日志）：
//! - macOS:   ~/Library/Application Support/dev.laoliu.flowlens/settings.json
//! - Linux:   $XDG_CONFIG_HOME/flowlens/settings.json（默认 ~/.config/flowlens）
//! - Windows: %APPDATA%\FlowLens\settings.json
//! - 环境变量 FLOWLENS_SETTINGS 可整体覆盖（测试用）

use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct RemoteCfg {
    /// 例：http://192.168.1.10:59894（不带尾部斜杠）
    pub url: String,
    /// Dashboard session token（Bearer）；只存在本机配置文件
    pub token: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(default)]
pub struct Settings {
    /// "local" | "remote"
    pub mode: String,
    pub remote: RemoteCfg,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            mode: "local".to_string(),
            remote: RemoteCfg::default(),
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
    };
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
    let body = serde_json::to_string_pretty(s).map_err(|e| e.to_string())?;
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
        let _ = std::fs::remove_dir_all(&dir);
    }
}
