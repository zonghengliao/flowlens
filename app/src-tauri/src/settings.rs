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
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard};

/// 进程内串行化 settings.json 的读改写：多窗口同时保存连接 / Harness / 通知时，
/// 避免基于旧快照写回而丢字段，也避免共用固定 .tmp 造成 rename 冲突。
static SETTINGS_WRITE_LOCK: Mutex<()> = Mutex::new(());

fn write_guard() -> MutexGuard<'static, ()> {
    SETTINGS_WRITE_LOCK
        .lock()
        .unwrap_or_else(|e| e.into_inner())
}

/// 同目录唯一临时文件名（rename 原子替换）；跨进程并发也不会抢同一个 .tmp。
fn unique_tmp_path(p: &std::path::Path) -> PathBuf {
    static SEQ: AtomicU64 = AtomicU64::new(0);
    let n = SEQ.fetch_add(1, Ordering::Relaxed);
    let name = p
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "settings.json".to_string());
    let dir = p.parent().unwrap_or_else(|| std::path::Path::new("."));
    dir.join(format!(".{name}.{}.{n}.tmp", std::process::id()))
}

const KC_SERVICE: &str = "dev.laoliu.flowlens.remote";
#[cfg(target_os = "macos")]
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

/// 按平台顺序解析用户主目录（纯函数，便于单测）：
/// - Windows：优先 `USERPROFILE`，没有（或空白）再用 `HOME`；
/// - Unix（macOS / Linux）：优先 `HOME`，没有（或空白）再用 `USERPROFILE`。
///
/// `windows` 由调用方注入（生产传 `cfg!(target_os = "windows")`），这样同一个函数可以在任何平台上
/// 单测两种顺序；两个输入值也由调用方注入（生产读进程 env，测试传假值）。
pub(crate) fn home_from_values(
    windows: bool,
    userprofile: Option<&str>,
    home: Option<&str>,
) -> Option<PathBuf> {
    let (first, second) = if windows {
        (userprofile, home)
    } else {
        (home, userprofile)
    };
    [first, second]
        .into_iter()
        .flatten()
        .map(str::trim)
        .find(|s| !s.is_empty())
        .map(PathBuf::from)
}

/// 用注入的环境读取器解析主目录（测试传假 map，不改进程 env）。
pub(crate) fn home_with(env: EnvLookup) -> Option<PathBuf> {
    let userprofile = env("USERPROFILE");
    let home = env("HOME");
    home_from_values(
        cfg!(target_os = "windows"),
        userprofile.as_deref(),
        home.as_deref(),
    )
}

/// 当前进程主目录：Windows 优先 USERPROFILE、Unix 优先 HOME；两者都缺失时返回 None。
/// 所有需要 `~` / `~/xxx` / `%USERPROFILE%` 的数据路径都走这里，避免 Windows 上只找 HOME。
pub fn home_dir() -> Option<PathBuf> {
    home_with(&env_lookup)
}

/// 是否为可接受的本机绝对路径写法（纯函数，便于跨平台单测）：
/// `/abs`、`~/x`、`~\x`、Windows 盘符绝对路径（`C:\x` / `C:/x`）与 UNC（`\\server\share`）。
pub(crate) fn is_absolute_user_path(p: &str) -> bool {
    if p.starts_with('/') || p.starts_with("~/") || p.starts_with("~\\") || p.starts_with("\\\\") {
        return true;
    }
    let b = p.as_bytes();
    b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && (b[2] == b'\\' || b[2] == b'/')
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

/// 清掉 Keychain 里的远程令牌（origin 变更后旧令牌不得再被配对到新地址）。
/// 条目本来就不存在视为成功；删除后仍能读到旧值才算失败。
#[cfg(target_os = "macos")]
fn keychain_clear(service: &str) -> Result<(), String> {
    let _ = std::process::Command::new("/usr/bin/security")
        .args(["delete-generic-password", "-s", service, "-a", KC_ACCOUNT])
        .output();
    if keychain_get(service).is_some() {
        return Err("清理 macOS Keychain 中的旧远程令牌失败".to_string());
    }
    Ok(())
}

#[cfg(not(target_os = "macos"))]
fn keychain_clear(_service: &str) -> Result<(), String> {
    Ok(())
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct RemoteCfg {
    /// 例：http://192.168.1.10:59894（不带尾部斜杠）
    pub url: String,
    /// Dashboard session token（Bearer）；只存在本机配置文件
    pub token: String,
    /// 复评 P2-3：用户显式确认「允许明文 http 连接」——只对本机回环以外的 http 地址才需要勾
    #[serde(default)]
    pub allow_insecure: bool,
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
    if !dir.is_empty() && !is_absolute_user_path(&dir) {
        return Err(
            "Codex 会话目录要填绝对路径，例如 ~/.codex/sessions 或 C:\\Users\\you\\.codex\\sessions"
                .to_string(),
        );
    }
    Ok(HarnessCfg {
        codex_enabled: cfg.codex_enabled,
        codex_dir: dir,
        deepseek_enabled: cfg.deepseek_enabled,
        deepseek_keywords: kws.join(", "),
        local_enabled: cfg.local_enabled,
    })
}

/// 告警外发 webhook 配置（飞书 / 钉钉 / 通用 JSON）。
///
/// 地址里通常带机器人 token（属凭据），所以只落在本机 settings.json（600 权限），
/// 不进 localStorage、不进日志、不出现在任何错误信息里。
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(default, rename_all = "camelCase")]
pub struct NotifyCfg {
    pub enabled: bool,
    /// webhook 地址（http:// 或 https://）
    pub url: String,
    /// "feishu" | "dingtalk" | "generic"
    pub kind: String,
    /// 静默时段起止（"HH:MM"，留空 = 不静默；由前端按本机时间判断）
    pub quiet_start: String,
    pub quiet_end: String,
    /// 同一告警键的最小外发间隔（秒），0 = 不限制
    pub min_interval_sec: i64,
}

impl Default for NotifyCfg {
    fn default() -> Self {
        NotifyCfg {
            enabled: false,
            url: String::new(),
            kind: "feishu".to_string(),
            quiet_start: String::new(),
            quiet_end: String::new(),
            min_interval_sec: 300,
        }
    }
}

/// 规整 "HH:MM"：留空允许（返回空串），"9:5" 补零成 "09:05"，其余报错。
pub fn normalize_hhmm(s: &str) -> Result<String, String> {
    let t = s.trim();
    if t.is_empty() {
        return Ok(String::new());
    }
    let bad = || "静默时间格式应为 HH:MM（例如 22:00）".to_string();
    let (h, m) = t.split_once(':').ok_or_else(bad)?;
    let h: u32 = h.trim().parse().map_err(|_| bad())?;
    let m: u32 = m.trim().parse().map_err(|_| bad())?;
    if h > 23 || m > 59 {
        return Err(bad());
    }
    Ok(format!("{h:02}:{m:02}"))
}

/// 规整通知配置：渠道白名单化、时间补零校验、间隔不为负；启用时必须填合法地址。
pub fn normalize_notify(cfg: NotifyCfg) -> Result<NotifyCfg, String> {
    let kind = match cfg.kind.trim().to_ascii_lowercase().as_str() {
        "" | "feishu" | "lark" => "feishu".to_string(),
        "dingtalk" | "ding" => "dingtalk".to_string(),
        _ => "generic".to_string(),
    };
    let url = cfg.url.trim().to_string();
    if cfg.enabled && url.is_empty() {
        return Err("启用通知前请先填写 webhook 地址".to_string());
    }
    if !url.is_empty() {
        crate::notify::validate_url(&url)?;
    }
    Ok(NotifyCfg {
        enabled: cfg.enabled,
        url,
        kind,
        quiet_start: normalize_hhmm(&cfg.quiet_start)?,
        quiet_end: normalize_hhmm(&cfg.quiet_end)?,
        min_interval_sec: cfg.min_interval_sec.max(0),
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
    /// 告警外发 webhook（老 settings 文件没有这个字段 → 取默认值）
    pub notify: NotifyCfg,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            mode: "local".to_string(),
            remote: RemoteCfg::default(),
            harness: HarnessCfg::default(),
            notify: NotifyCfg::default(),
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
    /// 用户是否已显式确认「允许明文 http」（复评 P2-3）
    pub allow_insecure: bool,
    pub config_path: String,
}

impl Settings {
    pub fn view(&self) -> SettingsView {
        SettingsView {
            mode: self.mode.clone(),
            url: self.remote.url.clone(),
            has_token: !self.remote.token.trim().is_empty(),
            allow_insecure: self.remote.allow_insecure,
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
        let home = home_with(env).unwrap_or_else(|| PathBuf::from("/"));
        home.join("Library")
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
        let home = home_with(env).unwrap_or_else(|| PathBuf::from("/"));
        let base = env("XDG_CONFIG_HOME").unwrap_or_else(|| format!("{}/.config", home.display()));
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
        // 读也拿同一把锁：可与 save 的读改写串行，避免读到正在迁移 Keychain 的中间态。
        let _guard = write_guard();
        self.load_unlocked()
    }

    /// 调用方必须已持有 `SETTINGS_WRITE_LOCK`（save* 与 load 都走这里，避免重入死锁）。
    fn load_unlocked(&self) -> Settings {
        let Ok(raw) = std::fs::read_to_string(&self.path) else {
            return Settings::default();
        };
        let mut s: Settings = serde_json::from_str(&raw).unwrap_or_default();
        s.mode = normalize_mode(&s.mode);
        s.remote.url = s.remote.url.trim().trim_end_matches('/').to_string();
        s.remote.token = s.remote.token.trim().to_string();
        s.notify.url = s.notify.url.trim().to_string();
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

    fn save(
        &self,
        mode: &str,
        url: &str,
        token: Option<&str>,
        allow_insecure: bool,
    ) -> Result<Settings, String> {
        let mode = normalize_mode(mode);
        let url = url.trim().trim_end_matches('/').to_string();
        if mode == "remote" {
            if url.is_empty() {
                return Err("远程模式必须填写地址，例如 http://192.168.1.10:59894".to_string());
            }
            if !(url.starts_with("http://") || url.starts_with("https://")) {
                return Err("远程地址必须以 http:// 或 https:// 开头".to_string());
            }
            if crate::remote::url_origin(&url).is_empty() {
                return Err(
                    "远程地址格式不合法，请填写完整地址（如 https://host:port）".to_string()
                );
            }
            crate::remote::check_insecure_ack(&url, allow_insecure)?;
        }
        let _guard = write_guard();
        let prev = self.load_unlocked();
        // 令牌按 origin（scheme + host + port）绑定：留空时仅同 origin 才沿用旧令牌；
        // 本地模式不发远程请求，保留已存令牌。
        let token = match token.map(|t| t.trim()) {
            Some(t) if !t.is_empty() => t.to_string(),
            _ if mode != "remote" => prev.remote.token.clone(),
            _ if crate::remote::same_origin(&url, &prev.remote.url) => prev.remote.token.clone(),
            _ => String::new(),
        };
        let s = Settings {
            mode,
            remote: RemoteCfg {
                url,
                token,
                allow_insecure,
            },
            harness: prev.harness,
            notify: prev.notify,
        };
        if self.keychain {
            if !s.remote.token.is_empty() {
                keychain_set(&self.kc_service, &s.remote.token)?;
            } else {
                // origin 变更后不沿用旧令牌：同时清掉 Keychain 旧条目，避免下次 load 又把旧令牌配给新地址。
                keychain_clear(&self.kc_service)?;
            }
        }
        self.write(&s)?;
        Ok(s)
    }

    fn save_harness(&self, cfg: HarnessCfg) -> Result<Settings, String> {
        let cfg = normalize_harness(cfg)?;
        let _guard = write_guard();
        let mut s = self.load_unlocked();
        s.harness = cfg;
        self.write(&s)?;
        Ok(s)
    }

    /// 保存通知配置：只动 notify 字段，其余（连接 / Harness / Keychain 令牌）原样保留。
    fn save_notify(&self, cfg: NotifyCfg) -> Result<Settings, String> {
        let cfg = normalize_notify(cfg)?;
        let _guard = write_guard();
        let mut s = self.load_unlocked();
        s.notify = cfg;
        self.write(&s)?;
        Ok(s)
    }

    /// 写盘（调用方必须已持有 `SETTINGS_WRITE_LOCK`）。
    fn write(&self, s: &Settings) -> Result<(), String> {
        use std::io::Write;
        let p = &self.path;
        if let Some(dir) = p.parent() {
            std::fs::create_dir_all(dir).map_err(|e| format!("创建配置目录失败：{e}"))?;
        }
        let tmp = unique_tmp_path(p);
        let mut persisted = s.clone();
        if self.keychain {
            persisted.remote.token.clear();
        }
        let body = serde_json::to_string_pretty(&persisted).map_err(|e| e.to_string())?;
        let res: Result<(), String> = (|| {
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
            Ok(())
        })();
        if res.is_err() {
            let _ = std::fs::remove_file(&tmp);
        }
        res?;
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
/// - Some("") / None → 仅当 URL origin（scheme + host + port）未变时沿用已存令牌；
///   换了服务器 / 端口 / 协议则清空，绝不把旧 Bearer 发给新 origin
pub fn save(
    mode: &str,
    url: &str,
    token: Option<&str>,
    allow_insecure: bool,
) -> Result<Settings, String> {
    Store::from_env().save(mode, url, token, allow_insecure)
}

/// 保存 Harness 接入配置（不动连接设置）。
pub fn save_harness(cfg: HarnessCfg) -> Result<Settings, String> {
    Store::from_env().save_harness(cfg)
}

/// 保存通知配置（不动连接 / Harness 设置；写回 settings.json 并保持 600 权限）。
pub fn save_notify(cfg: NotifyCfg) -> Result<Settings, String> {
    Store::from_env().save_notify(cfg)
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
            .save("remote", "http://127.0.0.1:59894/", Some("tok-abc"), false)
            .unwrap();
        assert_eq!(s.remote.url, "http://127.0.0.1:59894");
        let l = st.load();
        assert_eq!(l.mode, "remote");
        assert_eq!(l.remote.token, "tok-abc");
        // 同一 origin 下改路径不重填令牌 → 沿用（端口/主机/scheme 变更不得沿用，见单独测试）
        let s2 = st
            .save("remote", "http://127.0.0.1:59894/api", Some(""), false)
            .unwrap();
        assert_eq!(s2.remote.token, "tok-abc");
        // 非法地址
        assert!(st.save("remote", "ftp://x", Some("t"), false).is_err());
        // 切回本地
        let s3 = st.save("local", "", None, false).unwrap();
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
        let s5 = st.save("local", "", None, false).unwrap();
        assert_eq!(s5.harness.deepseek_keywords, "deepseek, foo");

        let _ = std::fs::remove_dir_all(&dir);
    }

    /// 令牌按 origin 绑定：同 origin 改路径沿用；端口 / 主机 / scheme 变化清空；
    /// 显式输入新令牌优先；本地模式保留令牌但清空远程地址，再次远程需重填。
    #[test]
    fn token_reuse_is_origin_bound() {
        let dir = tmp_dir("token_origin");
        let st = Store::for_test(&dir.join("settings.json"), false, "");
        st.save("remote", "http://127.0.0.1:59894/api", Some("tok-a"), false)
            .unwrap();

        // 同 origin 改路径（查询串 / 子路径）→ 沿用
        let same = st
            .save("remote", "http://127.0.0.1:59894/v2?x=1", Some(""), false)
            .unwrap();
        assert_eq!(same.remote.token, "tok-a");

        // 默认端口与主机大小写归一后同 origin → 沿用
        st.save("remote", "https://Example.COM/api", Some("tok-b"), false)
            .unwrap();
        let same2 = st
            .save("remote", "https://example.com:443/other", None, false)
            .unwrap();
        assert_eq!(same2.remote.token, "tok-b");

        // 端口变 → 清空
        let port = st
            .save("remote", "https://example.com:8443/other", None, false)
            .unwrap();
        assert_eq!(port.remote.token, "");
        assert!(!st.load().view().has_token);

        // 主机变 → 清空
        st.save(
            "remote",
            "https://example.com:8443/other",
            Some("tok-c"),
            false,
        )
        .unwrap();
        let host = st
            .save(
                "remote",
                "https://other.example.com:8443/other",
                Some(""),
                false,
            )
            .unwrap();
        assert_eq!(host.remote.token, "");

        // scheme 变（http/https）→ 清空，且明文内网需显式确认
        st.save(
            "remote",
            "https://other.example.com:8443/other",
            Some("tok-d"),
            false,
        )
        .unwrap();
        let scheme = st
            .save(
                "remote",
                "http://other.example.com:8443/other",
                Some(""),
                true,
            )
            .unwrap();
        assert_eq!(scheme.remote.token, "");

        // 显式输入新令牌 → 用新的，即使 origin 变了
        let fresh = st
            .save(
                "remote",
                "http://other.example.com:8443/other",
                Some("tok-new"),
                true,
            )
            .unwrap();
        assert_eq!(fresh.remote.token, "tok-new");

        // 切回本地：保留令牌（不发远程请求），但远程地址已清空；再次远程需重填
        let local = st.save("local", "", None, false).unwrap();
        assert_eq!(local.remote.token, "tok-new");
        let remote_again = st
            .save("remote", "http://other.example.com:8443/other", None, true)
            .unwrap();
        assert_eq!(remote_again.remote.token, "");

        // 非法地址不落盘
        assert!(st.save("remote", "http://", Some("t"), false).is_err());
        assert!(st.save("remote", "not a url", Some("t"), false).is_err());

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

    /// 跨平台 home 解析顺序（纯函数注入两个环境值，不受运行平台影响）：
    /// Windows 优先 USERPROFILE 再 HOME；Unix 优先 HOME 再 USERPROFILE；空白按未设置处理。
    #[test]
    fn home_resolution_order_windows_and_unix() {
        // Windows：两边都有 → USERPROFILE
        assert_eq!(
            home_from_values(true, Some("  C:\\Users\\me  "), Some("D:\\unix-home")),
            Some(PathBuf::from("C:\\Users\\me"))
        );
        // Windows：USERPROFILE 空白 / 缺失 → 回退 HOME
        assert_eq!(
            home_from_values(true, Some("   "), Some("D:\\unix-home")),
            Some(PathBuf::from("D:\\unix-home"))
        );
        assert_eq!(
            home_from_values(true, None, Some("D:\\unix-home")),
            Some(PathBuf::from("D:\\unix-home"))
        );

        // Unix：两边都有 → HOME
        assert_eq!(
            home_from_values(false, Some("C:\\Users\\me"), Some("  /home/me  ")),
            Some(PathBuf::from("/home/me"))
        );
        // Unix：HOME 空白 / 缺失 → 回退 USERPROFILE
        assert_eq!(
            home_from_values(false, Some("C:\\Users\\me"), Some("\t")),
            Some(PathBuf::from("C:\\Users\\me"))
        );
        assert_eq!(
            home_from_values(false, Some("C:\\Users\\me"), None),
            Some(PathBuf::from("C:\\Users\\me"))
        );

        // 两个都没有 / 全空白 → None
        assert_eq!(home_from_values(true, Some(" "), Some("\t")), None);
        assert_eq!(home_from_values(false, None, None), None);
    }

    /// 注入环境读取器的 home 解析：按当前编译平台选顺序，且不改进程 env。
    #[test]
    fn home_with_uses_platform_order() {
        let e = fake_env(&[("HOME", " /home/me "), ("USERPROFILE", " C:\\Users\\me ")]);
        let expect = if cfg!(target_os = "windows") {
            PathBuf::from("C:\\Users\\me")
        } else {
            PathBuf::from("/home/me")
        };
        assert_eq!(home_with(&e), Some(expect));

        // 只有 USERPROFILE（典型 Windows 安装 / Git Bash 未设置 HOME）也能解析
        let e = fake_env(&[("USERPROFILE", "C:\\Users\\only")]);
        assert_eq!(home_with(&e), Some(PathBuf::from("C:\\Users\\only")));

        // 空串 / 空白 / 都没设 → None
        let e = fake_env(&[("HOME", "  "), ("USERPROFILE", "")]);
        assert_eq!(home_with(&e), None);
        let e = fake_env(&[]);
        assert_eq!(home_with(&e), None);
    }

    /// Codex 会话目录校验：除 Unix 绝对路径 / `~/` 外，也要接受 Windows 盘符、UNC 与 `~\`。
    #[test]
    fn codex_dir_accepts_cross_platform_absolute_paths() {
        let ok = |dir: &str| {
            normalize_harness(HarnessCfg {
                codex_dir: dir.into(),
                ..HarnessCfg::default()
            })
            .is_ok()
        };
        for good in [
            "/Users/me/.codex/sessions",
            "~/.codex/sessions",
            "~\\.codex\\sessions",
            "C:\\Users\\me\\.codex\\sessions",
            "D:/codex/sessions",
            "\\\\server\\share\\codex\\sessions",
        ] {
            assert!(ok(good), "应接受：{good}");
        }
        for bad in ["relative/dir", "./codex", "C:relative", "foo", "~user/x"] {
            assert!(!ok(bad), "应拒绝：{bad}");
        }
        assert!(is_absolute_user_path("C:\\x"));
        assert!(!is_absolute_user_path("C:"));
        assert!(!is_absolute_user_path("1:\\x"));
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
        let saved = match st.save("remote", "http://127.0.0.1:59895", Some("tok-kc"), false) {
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

        // 换 origin 且未输入新令牌：旧 Keychain 条目也必须清掉，load 不能把旧令牌配给新地址
        let changed = st
            .save("remote", "http://127.0.0.1:59996", None, false)
            .unwrap();
        assert_eq!(changed.remote.token, "");
        assert_eq!(st.load().remote.token, "");

        let _ = std::process::Command::new("/usr/bin/security")
            .args(["delete-generic-password", "-s", &svc, "-a", KC_ACCOUNT])
            .output();
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// 通知配置：默认值 + camelCase 落盘 + 老 settings 文件（没有 notify 字段）照旧可读。
    #[test]
    fn notify_defaults_and_old_settings_file() {
        let d = NotifyCfg::default();
        assert!(!d.enabled);
        assert_eq!(d.url, "");
        assert_eq!(d.kind, "feishu");
        assert_eq!(d.quiet_start, "");
        assert_eq!(d.quiet_end, "");
        assert_eq!(d.min_interval_sec, 300);

        // 老 settings.json：只有 mode/remote/harness，没有 notify → 取默认值，其余字段不受影响
        let dir = tmp_dir("notify_old");
        let p = dir.join("settings.json");
        std::fs::write(
            &p,
            r#"{"mode":"local","remote":{"url":"","token":""},"harness":{"codexDir":"~/.codex/sessions"}}"#,
        )
        .unwrap();
        let st = Store::for_test(&p, false, "");
        let s = st.load();
        assert_eq!(s.notify, NotifyCfg::default());
        assert_eq!(s.harness.codex_dir, "~/.codex/sessions");

        // 只有部分 notify 字段的 settings.json：缺的字段按默认补齐
        std::fs::write(&p, r#"{"mode":"local","notify":{"enabled":true}}"#).unwrap();
        let s = st.load();
        assert!(s.notify.enabled);
        assert_eq!(s.notify.kind, "feishu");
        assert_eq!(s.notify.min_interval_sec, 300);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// 通知配置落盘：camelCase 键名、保持 600 权限、不冲掉连接 / Harness 配置、非法输入报错。
    #[test]
    fn notify_save_roundtrip_and_keeps_others() {
        let dir = tmp_dir("notify_save");
        let p = dir.join("settings.json");
        let st = Store::for_test(&p, false, "");
        st.save("remote", "http://127.0.0.1:59894", Some("tok-abc"), false)
            .unwrap();
        st.save_harness(HarnessCfg {
            deepseek_keywords: " deepseek ".into(),
            ..HarnessCfg::default()
        })
        .unwrap();

        let saved = st
            .save_notify(NotifyCfg {
                enabled: true,
                url: "  http://127.0.0.1:9/hook?s=secret  ".into(),
                kind: " DingTalk ".into(),
                quiet_start: "9:5".into(),
                quiet_end: " 23:30 ".into(),
                min_interval_sec: -5,
            })
            .unwrap();
        assert_eq!(saved.notify.url, "http://127.0.0.1:9/hook?s=secret");
        assert_eq!(saved.notify.kind, "dingtalk");
        assert_eq!(saved.notify.quiet_start, "09:05");
        assert_eq!(saved.notify.quiet_end, "23:30");
        assert_eq!(saved.notify.min_interval_sec, 0);
        // 连接 / Harness 配置原样保留
        assert_eq!(saved.mode, "remote");
        assert_eq!(saved.remote.url, "http://127.0.0.1:59894");
        assert_eq!(saved.remote.token, "tok-abc");
        assert_eq!(saved.harness.deepseek_keywords, "deepseek");

        // 落盘 JSON 用 camelCase 键名，重新读取一致
        let raw = std::fs::read_to_string(&p).unwrap();
        assert!(
            raw.contains("\"minIntervalSec\""),
            "应写 camelCase 键：{raw}"
        );
        assert!(raw.contains("\"quietStart\""));
        assert!(raw.contains("\"kind\": \"dingtalk\""));
        let re = st.load().notify;
        assert!(re.enabled);
        assert_eq!(re.url, "http://127.0.0.1:9/hook?s=secret");
        assert_eq!(re.min_interval_sec, 0);

        // 权限保持 600
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&p).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600, "settings.json 应保持 600，实际 {mode:o}");
        }

        // 改连接设置不会冲掉通知配置
        let s2 = st.save("local", "", None, false).unwrap();
        assert_eq!(s2.notify.url, "http://127.0.0.1:9/hook?s=secret");
        assert!(st.load().notify.enabled);

        // 非法输入：启用但没地址 / 非 http(s) 地址 / 时间格式不对
        assert!(st
            .save_notify(NotifyCfg {
                enabled: true,
                ..NotifyCfg::default()
            })
            .is_err());
        assert!(st
            .save_notify(NotifyCfg {
                enabled: true,
                url: "ftp://x/y".into(),
                ..NotifyCfg::default()
            })
            .is_err());
        assert!(st
            .save_notify(NotifyCfg {
                quiet_start: "25:00".into(),
                ..NotifyCfg::default()
            })
            .is_err());
        // 校验失败不落盘：文件里仍是上一次合法配置
        assert_eq!(
            st.load().notify.url,
            "http://127.0.0.1:9/hook?s=secret".to_string()
        );

        // 未启用时允许清空地址
        let cleared = st
            .save_notify(NotifyCfg {
                enabled: false,
                url: "  ".into(),
                kind: "unknown-x".into(),
                ..NotifyCfg::default()
            })
            .unwrap();
        assert_eq!(cleared.notify.url, "");
        assert_eq!(cleared.notify.kind, "generic");
        assert_eq!(cleared.notify.min_interval_sec, 300);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// 前端契约：notify_get/notify_set 的 JSON 是 camelCase 六字段，能原样往返（多余字段忽略）。
    #[test]
    fn notify_accepts_frontend_json_shape() {
        let js = r#"{"enabled":true,"url":"https://open.feishu.cn/open-apis/bot/v2/hook/abc","kind":"feishu","quietStart":"22:00","quietEnd":"08:00","minIntervalSec":600,"extra":1}"#;
        let cfg: NotifyCfg = serde_json::from_str(js).unwrap();
        assert!(cfg.enabled);
        assert_eq!(cfg.kind, "feishu");
        assert_eq!(cfg.quiet_start, "22:00");
        assert_eq!(cfg.quiet_end, "08:00");
        assert_eq!(cfg.min_interval_sec, 600);
        let out = serde_json::to_value(&cfg).unwrap();
        assert_eq!(
            out,
            serde_json::json!({
                "enabled": true,
                "url": "https://open.feishu.cn/open-apis/bot/v2/hook/abc",
                "kind": "feishu",
                "quietStart": "22:00",
                "quietEnd": "08:00",
                "minIntervalSec": 600
            })
        );
        // 前端传空对象（旧缓存 / 只改开关）→ 其余字段取默认值
        let cfg: NotifyCfg = serde_json::from_str("{}").unwrap();
        assert_eq!(cfg, NotifyCfg::default());
    }

    /// "HH:MM" 规整：留空 / 补零 / 越界与乱七八糟格式报错。
    #[test]
    fn hhmm_normalize() {
        assert_eq!(normalize_hhmm("").unwrap(), "");
        assert_eq!(normalize_hhmm("  ").unwrap(), "");
        assert_eq!(normalize_hhmm("9:5").unwrap(), "09:05");
        assert_eq!(normalize_hhmm(" 22:00 ").unwrap(), "22:00");
        assert_eq!(normalize_hhmm("00:00").unwrap(), "00:00");
        assert_eq!(normalize_hhmm("23:59").unwrap(), "23:59");
        assert!(normalize_hhmm("24:00").is_err());
        assert!(normalize_hhmm("22:60").is_err());
        assert!(normalize_hhmm("2200").is_err());
        assert!(normalize_hhmm("ab:cd").is_err());
        assert!(normalize_hhmm("-1:00").is_err());
    }

    /* 复评 P2-3：明文 http 只放行本机回环；内网 http 要显式确认风险且确认状态落盘。 */
    #[test]
    fn remote_plain_http_requires_explicit_ack_and_persists() {
        let dir = tmp_dir("insecure");
        let st = Store::for_test(&dir.join("settings.json"), false, "");

        // 内网明文 http 没确认 → 拒绝，给出可操作提示，且不写坏已有配置
        let err = st
            .save("remote", "http://192.168.1.10:59894", Some("tok"), false)
            .unwrap_err();
        assert!(
            err.contains("明文 http") && err.contains("192.168.1.10"),
            "{err}"
        );
        assert_eq!(st.load().mode, "local");

        // 确认后保存成功，allow_insecure 落盘并从 view 透出
        let ok = st
            .save("remote", "http://192.168.1.10:59894", Some("tok"), true)
            .unwrap();
        assert!(ok.remote.allow_insecure);
        let l = st.load();
        assert_eq!(l.mode, "remote");
        assert!(l.remote.allow_insecure);
        assert!(l.view().allow_insecure);

        // 本机回环 / https 不需要确认，也不该把旧确认粘着不放
        let ok2 = st
            .save("remote", "http://127.0.0.1:59894", Some("tok"), false)
            .unwrap();
        assert!(!ok2.remote.allow_insecure);
        let ok3 = st
            .save("remote", "https://flowlens.example.com", Some("tok"), false)
            .unwrap();
        assert!(!ok3.remote.allow_insecure);
    }

    #[test]
    fn concurrent_settings_saves_keep_other_sections_and_no_tmp_leftovers() {
        let dir = tmp_dir("concurrent");
        let path = dir.join("settings.json");
        let st = std::sync::Arc::new(Store::for_test(&path, false, ""));
        st.save("remote", "http://127.0.0.1:59894", Some("tok"), false)
            .unwrap();
        let mut handles = Vec::new();
        for i in 0..16 {
            let st = st.clone();
            handles.push(std::thread::spawn(move || {
                if i % 2 == 0 {
                    st.save_harness(HarnessCfg {
                        codex_dir: format!("/tmp/h{i}"),
                        ..HarnessCfg::default()
                    })
                    .unwrap();
                } else {
                    st.save_notify(NotifyCfg {
                        enabled: false,
                        url: format!("http://127.0.0.1:9/hook/{i}"),
                        ..NotifyCfg::default()
                    })
                    .unwrap();
                }
            }));
        }
        for h in handles {
            h.join().unwrap();
        }
        let s = st.load();
        // 并发读改写若丢更新：后写的 Harness 快照会把 notify 冲回默认，反之亦然
        assert_eq!(s.mode, "remote");
        assert_eq!(s.remote.url, "http://127.0.0.1:59894");
        assert!(
            !s.harness.codex_dir.is_empty(),
            "并发保存后 Harness 配置不应丢失"
        );
        assert!(!s.notify.url.is_empty(), "并发保存后通知配置不应丢失");
        let raw = std::fs::read_to_string(&path).unwrap();
        let parsed: Settings = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed.mode, "remote");
        let leftovers: Vec<String> = std::fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().to_string())
            .filter(|n| n.ends_with(".tmp"))
            .collect();
        assert!(leftovers.is_empty(), "不应残留临时文件：{leftovers:?}");
    }
}
