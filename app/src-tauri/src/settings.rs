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
//!
//! 落点解析（配置目录 / settings.json 路径 / Keychain 开关与服务名）都是纯函数，环境变量由调用方
//! 传入的读取器提供：生产传 [`env_lookup`]（现读进程 env，行为与旧版逐次解析一致），测试传假 map
//! 或直接构造 [`Store`]。测试不改进程全局 env —— `cargo test` 默认多线程并行，改 env 会与其他
//! 读 env 的测试（如 `live::list_live`、`harness::tag_session` 都会 `settings::load()`）互相踩。

use serde::{Deserialize, Serialize};
use std::path::PathBuf;

const KC_SERVICE: &str = "dev.laoliu.flowlens.remote";
const KC_ACCOUNT: &str = "remote-token";

/// 环境变量读取器：生产用 [`env_lookup`]，测试注入假 map。
pub(crate) type EnvLookup<'a> = &'a dyn Fn(&str) -> Option<String>;

/// 读进程环境变量。
pub(crate) fn env_lookup(key: &str) -> Option<String> {
    std::env::var(key).ok()
}

/// 去空白后非空才算设置了（路径类环境变量的统一口径）。
pub(crate) fn non_empty(v: Option<String>) -> Option<String> {
    v.map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

fn kc_service_from(env: EnvLookup) -> String {
    non_empty(env("FLOWLENS_KEYCHAIN_SERVICE")).unwrap_or_else(|| KC_SERVICE.to_string())
}

fn keychain_enabled_from(env: EnvLookup) -> bool {
    cfg!(target_os = "macos") && env("FLOWLENS_NO_KEYCHAIN").as_deref() != Some("1")
}

#[cfg(target_os = "macos")]
fn keychain_get(service: &str) -> Option<String> {
    let out = std::process::Command::new("/usr/bin/security")
        .args([
            "find-generic-password",
            "-s",
            service,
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
fn keychain_get(_service: &str) -> Option<String> {
    None
}

#[cfg(target_os = "macos")]
fn keychain_set(service: &str, token: &str) -> Result<(), String> {
    let out = std::process::Command::new("/usr/bin/security")
        .args([
            "add-generic-password",
            "-U",
            "-a",
            KC_ACCOUNT,
            "-s",
            service,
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
fn keychain_set(_service: &str, _token: &str) -> Result<(), String> {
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

/// 解析配置目录：FLOWLENS_CONFIG_DIR 优先，空白视为未设置；否则按平台默认。
pub(crate) fn config_dir_with(env: EnvLookup) -> PathBuf {
    if let Some(v) = non_empty(env("FLOWLENS_CONFIG_DIR")) {
        return PathBuf::from(v);
    }
    #[cfg(target_os = "macos")]
    {
        let home = env("HOME").unwrap_or_else(|| "/".into());
        PathBuf::from(home)
            .join("Library")
            .join("Application Support")
            .join("dev.laoliu.flowlens")
    }
    #[cfg(target_os = "windows")]
    {
        let base = env("APPDATA").unwrap_or_else(|| ".".into());
        PathBuf::from(base).join("FlowLens")
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let home = env("HOME").unwrap_or_else(|| "/".into());
        let base = env("XDG_CONFIG_HOME").unwrap_or_else(|| format!("{home}/.config"));
        PathBuf::from(base).join("flowlens")
    }
}

pub fn config_dir() -> PathBuf {
    config_dir_with(&env_lookup)
}

/// 解析 settings.json 路径：FLOWLENS_SETTINGS 覆盖整条路径（空白视为未设置），否则配置目录下 settings.json。
pub(crate) fn settings_path_with(env: EnvLookup) -> PathBuf {
    if let Some(v) = non_empty(env("FLOWLENS_SETTINGS")) {
        return PathBuf::from(v);
    }
    config_dir_with(env).join("settings.json")
}

pub fn settings_path() -> PathBuf {
    settings_path_with(&env_lookup)
}

/// 一次设置读写的落点：settings.json 路径 + Keychain 策略（开关 / service 名）。
///
/// 生产每次调用都从环境变量现解析（与旧版逐次读 env 的行为一致）；测试直接构造，不改进程 env。
struct Store {
    path: PathBuf,
    keychain: bool,
    kc_service: String,
}

impl Store {
    fn from_env() -> Self {
        let env: EnvLookup = &env_lookup;
        Store {
            path: settings_path_with(env),
            keychain: keychain_enabled_from(env),
            kc_service: kc_service_from(env),
        }
    }

    /// 测试用：指定落点、Keychain 开关与 service 名（测试用独立 service，避免污染线上条目）。
    #[cfg(test)]
    fn for_test(path: &std::path::Path, keychain: bool, kc_service: &str) -> Self {
        Store {
            path: path.to_path_buf(),
            keychain,
            kc_service: kc_service.to_string(),
        }
    }

    fn load(&self) -> Settings {
        let Ok(raw) = std::fs::read_to_string(&self.path) else {
            return Settings::default();
        };
        let mut s: Settings = serde_json::from_str(&raw).unwrap_or_default();
        s.mode = normalize_mode(&s.mode);
        s.remote.url = s.remote.url.trim().trim_end_matches('/').to_string();
        s.remote.token = s.remote.token.trim().to_string();
        if self.keychain {
            if let Some(k) = keychain_get(&self.kc_service) {
                s.remote.token = k;
            } else if !s.remote.token.is_empty()
                && keychain_set(&self.kc_service, &s.remote.token).is_ok()
            {
                // 旧版本把令牌明文放在 settings.json：迁进 Keychain 后立即清掉文件里的明文。
                let _ = self.write(&s);
            }
        }
        s
    }

    fn save(&self, mode: &str, url: &str, token: Option<&str>) -> Result<Settings, String> {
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
        let prev = self.load();
        let token = match token.map(|t| t.trim()) {
            Some(t) if !t.is_empty() => t.to_string(),
            _ => prev.remote.token.clone(),
        };
        let s = Settings {
            mode,
            remote: RemoteCfg { url, token },
            harness: prev.harness,
        };
        if self.keychain && !s.remote.token.is_empty() {
            keychain_set(&self.kc_service, &s.remote.token)?;
        }
        self.write(&s)?;
        Ok(s)
    }

    fn save_harness(&self, cfg: HarnessCfg) -> Result<Settings, String> {
        let mut s = self.load();
        s.harness = normalize_harness(cfg)?;
        self.write(&s)?;
        Ok(s)
    }

    fn write(&self, s: &Settings) -> Result<(), String> {
        use std::io::Write;
        let p = &self.path;
        if let Some(dir) = p.parent() {
            std::fs::create_dir_all(dir).map_err(|e| format!("创建配置目录失败：{e}"))?;
        }
        let tmp = p.with_extension("json.tmp");
        let mut persisted = s.clone();
        if self.keychain {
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
        std::fs::rename(&tmp, p).map_err(|e| format!("保存配置失败：{e}"))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(p, std::fs::Permissions::from_mode(0o600));
        }
        Ok(())
    }
}

fn normalize_mode(m: &str) -> String {
    match m.trim().to_ascii_lowercase().as_str() {
        "remote" => "remote".to_string(),
        _ => "local".to_string(),
    }
}

/// 读取设置：文件不存在 / 解析失败返回默认值；macOS 启用 Keychain 时令牌以 Keychain 为准。
pub fn load() -> Settings {
    Store::from_env().load()
}

/// 校验并保存。`token`:
/// - Some(非空) → 用新令牌
/// - Some("") / None → 沿用已存令牌（用户只改地址时不强制重填）
pub fn save(mode: &str, url: &str, token: Option<&str>) -> Result<Settings, String> {
    Store::from_env().save(mode, url, token)
}

/// 保存 Harness 接入配置（不动连接设置）。
pub fn save_harness(cfg: HarnessCfg) -> Result<Settings, String> {
    Store::from_env().save_harness(cfg)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    /// 测试用临时目录：按进程 + 递增序号区分，互不踩（不改进程环境变量）。
    fn tmp_dir(tag: &str) -> PathBuf {
        static SEQ: AtomicU64 = AtomicU64::new(0);
        let n = SEQ.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "fl_settings_test_{}_{}_{}",
            std::process::id(),
            tag,
            n
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// 假环境变量表（只读 map，不改进程 env）。
    fn fake_env(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        let pairs: Vec<(String, String)> = pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        move |k: &str| {
            pairs
                .iter()
                .find(|(name, _)| name == k)
                .map(|(_, v)| v.clone())
        }
    }

    #[test]
    fn roundtrip_and_token_keep() {
        // 显式注入落点并关闭 Keychain：不改进程 env、不碰真 Keychain，
        // 并行跑其他读 settings::load() 的测试（live / harness）时互不干扰。
        let dir = tmp_dir("roundtrip");
        let st = Store::for_test(&dir.join("settings.json"), false, "");
        let s = st
            .save("remote", "http://127.0.0.1:59894/", Some("tok-abc"))
            .unwrap();
        assert_eq!(s.remote.url, "http://127.0.0.1:59894");
        let l = st.load();
        assert_eq!(l.mode, "remote");
        assert_eq!(l.remote.token, "tok-abc");
        // 改地址不重填令牌 → 沿用
        let s2 = st
            .save("remote", "http://127.0.0.1:60000", Some(""))
            .unwrap();
        assert_eq!(s2.remote.token, "tok-abc");
        // 非法地址
        assert!(st.save("remote", "ftp://x", Some("t")).is_err());
        // 切回本地
        let s3 = st.save("local", "", None).unwrap();
        assert_eq!(s3.mode, "local");
        assert_eq!(st.load().mode, "local");
        let v = st.load().view();
        assert!(v.has_token);
        // Harness 配置：规整关键词、不动连接设置、非法输入报错
        let s4 = st
            .save_harness(HarnessCfg {
                codex_dir: " ~/.codex/sessions ".into(),
                deepseek_keywords: "DeepSeek，foo  deepseek".into(),
                ..HarnessCfg::default()
            })
            .unwrap();
        assert_eq!(s4.harness.codex_dir, "~/.codex/sessions");
        assert_eq!(s4.harness.deepseek_keywords, "deepseek, foo");
        assert_eq!(st.load().mode, "local");
        assert_eq!(st.load().remote.token, "tok-abc");
        assert!(st
            .save_harness(HarnessCfg {
                deepseek_enabled: true,
                deepseek_keywords: " , ".into(),
                ..HarnessCfg::default()
            })
            .is_err());
        assert!(st
            .save_harness(HarnessCfg {
                codex_dir: "relative/dir".into(),
                ..HarnessCfg::default()
            })
            .is_err());
        // 再保存连接设置不会冲掉 Harness 配置
        let s5 = st.save("local", "", None).unwrap();
        assert_eq!(s5.harness.deepseek_keywords, "deepseek, foo");

        let _ = std::fs::remove_dir_all(&dir);
    }

    /// 落点解析纯函数：优先级 / 空白忽略 / 默认回退 —— 用假 env map，不改进程全局 env。
    #[test]
    fn path_and_keychain_resolution_from_env_map() {
        // FLOWLENS_SETTINGS 覆盖整条路径，优先级高于 FLOWLENS_CONFIG_DIR
        let e = fake_env(&[
            ("FLOWLENS_SETTINGS", "/tmp/x/custom.json"),
            ("FLOWLENS_CONFIG_DIR", "/tmp/x/cfg"),
        ]);
        assert_eq!(settings_path_with(&e), PathBuf::from("/tmp/x/custom.json"));

        // 只给配置目录（首尾空白也要去掉）→ 落成目录下 settings.json
        let e = fake_env(&[("FLOWLENS_CONFIG_DIR", " /tmp/x/cfg ")]);
        assert_eq!(config_dir_with(&e), PathBuf::from("/tmp/x/cfg"));
        assert_eq!(
            settings_path_with(&e),
            PathBuf::from("/tmp/x/cfg/settings.json")
        );

        // 空白 / 空串按未设置处理：FLOWLENS_SETTINGS 空白 → 回退 FLOWLENS_CONFIG_DIR
        let e = fake_env(&[
            ("FLOWLENS_SETTINGS", "   "),
            ("FLOWLENS_CONFIG_DIR", "/tmp/x/cfg"),
        ]);
        assert_eq!(
            settings_path_with(&e),
            PathBuf::from("/tmp/x/cfg/settings.json")
        );

        // 都没设 → 平台默认目录，不落在 /tmp/x 下
        let e = fake_env(&[]);
        assert!(settings_path_with(&e).ends_with("settings.json"));
        assert!(!settings_path_with(&e).starts_with("/tmp/x"));

        // Keychain：service 名空白回退默认；FLOWLENS_NO_KEYCHAIN=1 关闭（非 macOS 恒关）
        let e = fake_env(&[
            ("FLOWLENS_KEYCHAIN_SERVICE", "  "),
            ("FLOWLENS_NO_KEYCHAIN", "0"),
        ]);
        assert_eq!(kc_service_from(&e), KC_SERVICE);
        assert_eq!(keychain_enabled_from(&e), cfg!(target_os = "macos"));
        let e = fake_env(&[
            ("FLOWLENS_KEYCHAIN_SERVICE", " x.test.svc "),
            ("FLOWLENS_NO_KEYCHAIN", "1"),
        ]);
        assert_eq!(kc_service_from(&e), "x.test.svc");
        assert!(!keychain_enabled_from(&e));
    }

    /// 真 Keychain 路径（macOS）：令牌落独立 service、settings.json 不留明文。
    /// 不改进程 env；以本轮唯一 service 名隔离，与其他测试 / 多次运行互不踩。
    #[cfg(target_os = "macos")]
    #[test]
    fn keychain_stores_token_without_plaintext() {
        let dir = tmp_dir("keychain");
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let svc = format!(
            "dev.laoliu.flowlens.remote.test.{}.{}",
            std::process::id(),
            nanos
        );
        let st = Store::for_test(&dir.join("settings.json"), true, &svc);
        let saved = match st.save("remote", "http://127.0.0.1:59895", Some("tok-kc")) {
            Ok(s) => s,
            Err(e) if e.contains("Keychain") => {
                // Keychain 不可用（SSH 会话 / 锁屏 / 无登录钥匙串）：环境问题，不当代码失败，
                // 但仍打出来以便排查。
                eprintln!("跳过真 Keychain 断言（Keychain 不可用）：{e}");
                let _ = std::fs::remove_dir_all(&dir);
                return;
            }
            Err(e) => panic!("保存设置失败：{e}"),
        };
        assert_eq!(saved.remote.token, "tok-kc");
        let raw = std::fs::read_to_string(dir.join("settings.json")).unwrap();
        assert!(!raw.contains("tok-kc"), "settings.json 不应含令牌明文");
        assert_eq!(st.load().remote.token, "tok-kc");
        let _ = std::process::Command::new("/usr/bin/security")
            .args(["delete-generic-password", "-s", &svc, "-a", KC_ACCOUNT])
            .output();
        let _ = std::fs::remove_dir_all(&dir);
    }
}
