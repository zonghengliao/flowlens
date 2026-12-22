//! 开机自启（macOS 登录项）：写入 ~/Library/LaunchAgents/com.flowlens.app.plist，
//! 用 `/usr/bin/open -g -a <FlowLens.app>` 在登录时静默启动（不抢焦点）。
//! 只操作本应用自己的 plist；不改其它登录项。e2e 用 `FLOWLENS_AUTOSTART_DIR` 指到临时目录，
//! 此时不调用 launchctl，不碰真实系统登录项。
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Command;

const LABEL: &str = "com.flowlens.app";
const PLIST_NAME: &str = "com.flowlens.app.plist";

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

fn status_at(path: &Path, supported: bool, note: String) -> AutostartStatus {
    let enabled = supported && !path.as_os_str().is_empty() && path.exists();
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
        return status_at(&p, true, "测试目录：走查不会碰真实登录项".to_string());
    }
    if !cfg!(target_os = "macos") {
        return status_at(
            Path::new(""),
            false,
            "开机自启当前仅支持 macOS 登录项".to_string(),
        );
    }
    status_at(
        &plist_path(),
        true,
        "登录后静默启动 FlowLens（不弹主窗抢焦点）".to_string(),
    )
}

fn apply_launchctl(load: bool, path: &Path) {
    let flag = if load { "load" } else { "unload" };
    let _ = Command::new("launchctl")
        .arg(flag)
        .arg("-w")
        .arg(path)
        .status();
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
            apply_launchctl(true, path);
        }
    } else {
        if apply && path.exists() {
            apply_launchctl(false, path);
        }
        if path.exists() {
            std::fs::remove_file(path).map_err(|e| format!("移除登录项失败：{e}"))?;
        }
    }
    Ok(status_at(path, true, String::new()))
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
    st.note = if enabled {
        "已写入登录项：下次登录静默启动；如当前未立即加载，重新登录后生效".to_string()
    } else {
        "已关闭开机自启并移除登录项".to_string()
    };
    Ok(st)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plist_contains_target_and_escapes_xml() {
        let xml = plist_xml(
            "/usr/bin/open",
            &["-g".into(), "-a".into(), "/Applications/A & B.app".into()],
        );
        assert!(xml.contains("<key>RunAtLoad</key><true/>"));
        assert!(xml.contains("<string>/usr/bin/open</string>"));
        assert!(xml.contains("/Applications/A &amp; B.app"));
        assert!(xml.contains("<string>com.flowlens.app</string>"));
    }

    #[test]
    fn write_status_and_remove_in_temp_dir() {
        let dir = std::env::temp_dir().join(format!("flowlens-autostart-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let path = dir.join(PLIST_NAME);
        let before = status_at(&path, true, String::new());
        assert!(!before.enabled);
        let st = set_with(&path, true, "/Applications/FlowLens.app", &[], false).unwrap();
        assert!(st.enabled);
        assert!(path.exists());
        let after = status_at(&path, true, String::new());
        assert!(after.enabled);
        let off = set_with(&path, false, "/Applications/FlowLens.app", &[], false).unwrap();
        assert!(!off.enabled);
        assert!(!path.exists());
        let unsupported = status_at(Path::new(""), false, "no".into());
        assert!(!unsupported.supported && !unsupported.enabled);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
