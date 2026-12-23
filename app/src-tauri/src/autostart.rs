//! 开机自启（macOS 登录项）：写入 ~/Library/LaunchAgents/dev.laoliu.flowlens.plist，
//! 用 `/usr/bin/open -g -a <FlowLens.app>` 在登录时静默启动（不抢焦点）。
//! 只操作本应用自己的 plist；不改其它登录项。e2e 用 `FLOWLENS_AUTOSTART_DIR` 指到临时目录，
//! 此时不调用 launchctl，不碰真实系统登录项。
//! 状态口径：enabled = plist 存在 + Label 与本应用一致 + 启动目标存在 +（真实环境）launchctl 已加载。
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Command;

const LABEL: &str = "dev.laoliu.flowlens";
const PLIST_NAME: &str = "dev.laoliu.flowlens.plist";
/// 旧版 label（与 bundle id 不一致）留下的登录项，开启/关闭时一并清理。
const LEGACY_PLIST_NAME: &str = "com.flowlens.app.plist";
const LEGACY_LABEL: &str = "com.flowlens.app";

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AutostartStatus {
    pub supported: bool,
    pub enabled: bool,
    pub path: String,
    pub note: String,
}

fn test_dir() -> Option<PathBuf> {
    std::env::var("FLOWLENS_AUTOSTART_DIR")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
}

fn home_dir() -> PathBuf {
    std::env::var("HOME").map(PathBuf::from).unwrap_or_default()
}

fn plist_path() -> PathBuf {
    if let Some(d) = test_dir() {
        return d.join(PLIST_NAME);
    }
    if cfg!(target_os = "macos") {
        home_dir()
            .join("Library")
            .join("LaunchAgents")
            .join(PLIST_NAME)
    } else {
        PathBuf::new()
    }
}

fn legacy_plist_path(path: &Path) -> Option<PathBuf> {
    let dir = path.parent()?;
    if dir.as_os_str().is_empty() {
        return None;
    }
    let p = dir.join(LEGACY_PLIST_NAME);
    if p != path {
        Some(p)
    } else {
        None
    }
}

fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

fn plist_xml(program: &str, args: &[String]) -> String {
    let mut items = vec![format!("<string>{}</string>", xml_escape(program))];
    for a in args {
        items.push(format!("<string>{}</string>", xml_escape(a)));
    }
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n\
<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n\
<plist version=\"1.0\">\n<dict>\n  \
<key>Label</key><string>{}</string>\n  \
<key>ProgramArguments</key>\n  <array>\n    {}\n  </array>\n  \
<key>RunAtLoad</key><true/>\n  \
<key>KeepAlive</key><false/>\n  \
<key>ProcessType</key><string>Interactive</string>\n  \
<key>LimitLoadToSessionType</key><string>Aqua</string>\n\
</dict>\n</plist>\n",
        xml_escape(LABEL),
        items.join("\n    ")
    )
}

/// 启动目标：已打包为 .app 时用 `open -g -a <bundle>`（静默，不抢焦点）；否则直接运行当前可执行文件。
fn launch_target() -> Result<(String, Vec<String>), String> {
    let exe = std::env::current_exe().map_err(|e| format!("取当前程序路径失败：{e}"))?;
    let mut cur: &Path = &exe;
    while let Some(p) = cur.parent() {
        if p.extension().map(|e| e == "app").unwrap_or(false) {
            return Ok((
                "/usr/bin/open".to_string(),
                vec![
                    "-g".to_string(),
                    "-a".to_string(),
                    p.to_string_lossy().to_string(),
                ],
            ));
        }
        cur = p;
    }
    Ok((exe.to_string_lossy().to_string(), Vec::new()))
}

/// 从 plist 文本里取某个 key 后面的首个 <string> 值（只用于校验自己写出的固定格式）。
fn plist_string_after(xml: &str, key: &str) -> Option<String> {
    let k = format!("<key>{key}</key>");
    let at = xml.find(&k)?;
    let rest = &xml[at + k.len()..];
    let start = rest.find("<string>")? + "<string>".len();
    let end = rest[start..].find("</string>")? + start;
    Some(rest[start..end].to_string())
}

/// 校验 plist：Label 必须是当前 label（旧版 label 判无效并提示迁移），启动目标必须存在。
fn validate_plist(path: &Path) -> Result<(), String> {
    let xml = std::fs::read_to_string(path).map_err(|e| format!("读取登录项失败：{e}"))?;
    let label = plist_string_after(&xml, "Label").unwrap_or_default();
    if label == LEGACY_LABEL {
        return Err(format!(
            "检测到旧版登录项 {LEGACY_PLIST_NAME}（label 与 bundle id 不一致），请关闭后重新开启以迁移"
        ));
    }
    if label != LABEL {
        return Err(format!("登录项 Label 异常（{label}），请关闭后重新开启"));
    }
    if !xml.contains("<key>RunAtLoad</key><true/>") {
        return Err("登录项未设置 RunAtLoad，不会开机自启".to_string());
    }
    let program = plist_string_after(&xml, "ProgramArguments")
        .ok_or_else(|| "登录项缺少启动目标".to_string())?;
    if !Path::new(&program).exists() {
        return Err(format!(
            "登录项目标已不存在：{program}（请重新开启以更新路径）"
        ));
    }
    Ok(())
}

/// launchctl 是否已加载本登录项（只查询，不改动）。
fn launchctl_loaded() -> bool {
    let uid = current_uid();
    if uid.is_empty() {
        return false;
    }
    Command::new("launchctl")
        .args(["print", &format!("gui/{uid}/{LABEL}")])
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

/// `check_loaded` 只在真实环境为 true：测试目录不调用 launchctl，直接以文件校验结果为准。
fn status_at(
    path: &Path,
    supported: bool,
    mut note: String,
    check_loaded: bool,
) -> AutostartStatus {
    let mut enabled = false;
    if supported && !path.as_os_str().is_empty() {
        if path.exists() {
            match validate_plist(path) {
                Ok(()) => {
                    enabled = true;
                    if check_loaded && !launchctl_loaded() {
                        enabled = false;
                        note = "登录项文件有效，但 launchctl 未加载（不会生效）；可关闭后重新开启"
                            .to_string();
                    }
                }
                Err(e) => note = e,
            }
        }
        if let Some(legacy) = legacy_plist_path(path) {
            if legacy.exists() && !path.exists() {
                note = format!(
                    "发现旧版登录项 {LEGACY_PLIST_NAME}（label 与 bundle id 不一致），可开启后自动迁移"
                );
            }
        }
    }
    AutostartStatus {
        supported,
        enabled,
        path: if supported {
            path.to_string_lossy().to_string()
        } else {
            String::new()
        },
        note,
    }
}

pub fn status() -> AutostartStatus {
    if test_dir().is_some() {
        let p = plist_path();
        return status_at(
            &p,
            true,
            "测试目录：走查不会碰真实登录项".to_string(),
            false,
        );
    }
    if !cfg!(target_os = "macos") {
        return status_at(
            Path::new(""),
            false,
            "开机自启当前仅支持 macOS 登录项".to_string(),
            false,
        );
    }
    status_at(
        &plist_path(),
        true,
        "登录后静默启动 FlowLens（不弹主窗抢焦点）".to_string(),
        true,
    )
}

fn current_uid() -> String {
    Command::new("id")
        .arg("-u")
        .output()
        .ok()
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .map(|s| s.trim().to_string())
        .unwrap_or_default()
}

/// 用现代 launchctl 子命令加载/卸载，并校验退出码。
/// 注意：旧式 `launchctl load` 即使加载失败也可能返回 0（只往 stderr 打一行），不能只看退出码。
fn apply_launchctl(load: bool, path: &Path) -> Result<(), String> {
    let uid = current_uid();
    if uid.is_empty() {
        return Err("无法获取当前用户 uid".to_string());
    }
    let domain = format!("gui/{uid}");
    let mut cmd = Command::new("launchctl");
    if load {
        cmd.arg("bootstrap").arg(&domain).arg(path);
    } else {
        cmd.arg("bootout").arg(format!("{domain}/{LABEL}"));
    }
    let out = cmd
        .output()
        .map_err(|e| format!("无法调用 launchctl：{e}"))?;
    if out.status.success() {
        if load {
            // 保留 RunAtLoad 语义；避免之前被 disable 过的 label 仍然不启动
            let _ = Command::new("launchctl")
                .args(["enable", &format!("{domain}/{LABEL}")])
                .output();
        }
        return Ok(());
    }
    let detail = String::from_utf8_lossy(&out.stderr);
    let detail = detail.trim();
    let detail = if detail.len() > 200 {
        &detail[..200]
    } else {
        detail
    };
    let action = if load { "bootstrap" } else { "bootout" };
    Err(format!(
        "launchctl {action} 失败（退出码 {:?}）：{detail}",
        out.status.code()
    ))
}

fn remove_legacy(path: &Path, apply: bool) {
    if let Some(legacy) = legacy_plist_path(path) {
        if legacy.exists() {
            if apply {
                let _ = apply_launchctl(false, &legacy);
            }
            let _ = std::fs::remove_file(&legacy);
        }
    }
}

fn write_plist(dir: &Path, program: &str, args: &[String]) -> Result<PathBuf, String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("创建目录失败：{e}"))?;
    let path = dir.join(PLIST_NAME);
    std::fs::write(&path, plist_xml(program, args)).map_err(|e| format!("写入登录项失败：{e}"))?;
    Ok(path)
}

fn set_with(
    path: &Path,
    enabled: bool,
    program: &str,
    args: &[String],
    apply: bool,
) -> Result<AutostartStatus, String> {
    if enabled {
        let dir = path.parent().unwrap_or_else(|| Path::new("."));
        write_plist(dir, program, args)?;
        if apply {
            if let Err(e) = apply_launchctl(true, path) {
                let _ = std::fs::remove_file(path);
                return Err(e);
            }
            remove_legacy(path, true);
        } else if let Some(legacy) = legacy_plist_path(path) {
            if legacy.exists() {
                let _ = std::fs::remove_file(&legacy);
            }
        }
    } else {
        if apply && path.exists() && launchctl_loaded() {
            apply_launchctl(false, path).map_err(|e| format!("卸载登录项失败：{e}"))?;
        }
        if path.exists() {
            std::fs::remove_file(path).map_err(|e| format!("移除登录项失败：{e}"))?;
        }
        remove_legacy(path, apply);
    }
    Ok(status_at(path, true, String::new(), false))
}

pub fn set(enabled: bool) -> Result<AutostartStatus, String> {
    if test_dir().is_some() {
        let (program, args) = launch_target()?;
        let p = plist_path();
        let mut st = set_with(&p, enabled, &program, &args, false)?;
        st.note = "测试目录：走查不会碰真实登录项".to_string();
        return Ok(st);
    }
    if !cfg!(target_os = "macos") {
        return Err("开机自启当前仅支持 macOS".to_string());
    }
    let (program, args) = launch_target()?;
    let p = plist_path();
    let mut st = set_with(&p, enabled, &program, &args, true)?;
    st.enabled = status().enabled;
    st.note = if enabled {
        "已写入并加载登录项：下次登录静默启动".to_string()
    } else {
        "已关闭开机自启并移除登录项".to_string()
    };
    Ok(st)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(tag: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("flowlens-autostart-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn plist_contains_target_and_escapes_xml() {
        let xml = plist_xml(
            "/usr/bin/open",
            &["-g".into(), "-a".into(), "/Applications/A & B.app".into()],
        );
        assert!(xml.contains("<key>RunAtLoad</key><true/>"));
        assert!(xml.contains("<string>/usr/bin/open</string>"));
        assert!(xml.contains("/Applications/A &amp; B.app"));
        assert!(xml.contains("<string>dev.laoliu.flowlens</string>"));
    }

    #[test]
    fn write_status_and_remove_in_temp_dir() {
        let dir = tmp("basic");
        let path = dir.join(PLIST_NAME);
        // 启动目标必须真实存在（跨平台：不写死 /usr/bin/open，Windows 上不存在）
        let target = dir.join("FlowLens");
        std::fs::write(&target, "").unwrap();
        let program = target.to_string_lossy().to_string();
        let before = status_at(&path, true, String::new(), false);
        assert!(!before.enabled);
        let st = set_with(
            &path,
            true,
            &program,
            &[
                "-g".into(),
                "-a".into(),
                "/Applications/FlowLens.app".into(),
            ],
            false,
        )
        .unwrap();
        assert!(st.enabled);
        assert!(path.exists());
        let after = status_at(&path, true, String::new(), false);
        assert!(after.enabled);
        let off = set_with(&path, false, &program, &[], false).unwrap();
        assert!(!off.enabled);
        assert!(!path.exists());
        let unsupported = status_at(Path::new(""), false, "no".into(), false);
        assert!(!unsupported.supported && !unsupported.enabled);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn invalid_plist_is_not_reported_enabled() {
        let dir = tmp("bad");
        let path = dir.join(PLIST_NAME);
        // 1) 内容损坏
        std::fs::write(&path, "not a plist").unwrap();
        let st = status_at(&path, true, String::new(), false);
        assert!(!st.enabled, "损坏的 plist 不能报已启用");
        assert!(
            st.note.contains("Label") || st.note.contains("读取"),
            "{}",
            st.note
        );
        // 2) 合法 XML 但目标不存在
        std::fs::write(&path, plist_xml("/definitely/missing/FlowLens.app", &[])).unwrap();
        let st2 = status_at(&path, true, String::new(), false);
        assert!(!st2.enabled, "目标不存在的 plist 不能报已启用");
        assert!(st2.note.contains("目标已不存在"), "{}", st2.note);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn legacy_plist_is_migrated_on_enable_and_removed_on_disable() {
        let dir = tmp("legacy");
        let path = dir.join(PLIST_NAME);
        let legacy = dir.join(LEGACY_PLIST_NAME);
        let target = dir.join("FlowLens");
        std::fs::write(&target, "").unwrap();
        let program = target.to_string_lossy().to_string();
        let old_xml = plist_xml(&program, &[]).replace(LABEL, LEGACY_LABEL);
        std::fs::write(&legacy, old_xml).unwrap();
        let st = status_at(&path, true, String::new(), false);
        assert!(!st.enabled);
        assert!(st.note.contains(LEGACY_PLIST_NAME), "{}", st.note);
        let on = set_with(&path, true, &program, &[], false).unwrap();
        assert!(on.enabled);
        assert!(!legacy.exists(), "启用后应清理旧版登录项");
        std::fs::write(&legacy, "x").unwrap();
        let off = set_with(&path, false, &program, &[], false).unwrap();
        assert!(!off.enabled);
        assert!(!path.exists() && !legacy.exists(), "关闭后两份都应移除");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn launchctl_load_failure_is_propagated() {
        if test_dir().is_some() || !cfg!(target_os = "macos") {
            return;
        }
        let dir = tmp("lc");
        let bad = dir.join("does-not-exist.plist");
        let r = apply_launchctl(true, &bad);
        assert!(r.is_err(), "launchctl 失败必须返回错误：{r:?}");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
