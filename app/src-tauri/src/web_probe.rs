//! 真实 WKWebView 的 CSP 逐页核查探针（只在本机手动测试时启用）。
//!
//! 开关：环境变量 `FLOWLENS_WEB_PROBE=<报告文件路径>`。未设置时本模块完全休眠：不建窗口、
//! 不写文件，`web_probe_report` 直接返回错误。设置后：setup 里建一个隐藏窗口 `win-probe`
//! （label 命中 capabilities 的 `win-*`，加载同一份前端产物、吃同一份 tauri.conf.json 的 CSP），
//! 用初始化脚本在页面脚本之前注入 `web_probe.js`，按序点过各页面 / 页签并采集违规与报错，
//! 写一份 JSON 报告到 `FLOWLENS_WEB_PROBE`，脚本收尾（done=true）后退出进程。
//!
//! 为什么能拿到违规事件：初始化脚本由 WKUserScript 注入，不受页面 CSP 限制；页面自己的
//! 脚本（= 真实产物）照常受 `script-src 'self'` 约束，违规会进 securitypolicyviolation 监听。
//!
//! 第十六批起另有 `web_probe_shot`（macOS）：让原生 WKWebView 自己 `takeSnapshot` 出 PNG，
//! 落到 `<报告>.shots/<name>.png`，做真实原生窗口的逐页视觉走查；同样只在设置开关时可用。

use std::ffi::OsString;
use std::path::PathBuf;

const PROBE_JS: &str = include_str!("web_probe.js");

/// 从环境变量值判定探针开关：未设置 / 空串 / 纯空白 → None，其余按报告文件路径。
pub fn probe_target_from(v: Option<OsString>) -> Option<PathBuf> {
    let s = v?;
    let text = s.to_string_lossy();
    let trimmed = text.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(PathBuf::from(trimmed))
    }
}

pub fn probe_target() -> Option<PathBuf> {
    probe_target_from(std::env::var_os("FLOWLENS_WEB_PROBE"))
}

/// 截图文件名白名单：只允许 `[a-z0-9_-]`，1..=64 字符；其它一律拒绝（防路径穿越）。
pub fn shot_file_name(name: &str) -> Option<String> {
    if name.is_empty() || name.len() > 64 {
        return None;
    }
    if !name
        .bytes()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-')
    {
        return None;
    }
    Some(format!("{name}.png"))
}

/// 截图目录：报告文件旁边 `<report>.shots/`。
pub fn shot_dir_from(report: &std::path::Path) -> PathBuf {
    let mut name = report
        .file_name()
        .map(|n| n.to_os_string())
        .unwrap_or_default();
    name.push(".shots");
    report.with_file_name(name)
}

/// 探针脚本回传一份报告；`done=true` 时写完报告后退出进程。
#[tauri::command]
pub fn web_probe_report(payload: String, app: tauri::AppHandle) -> Result<(), String> {
    let path =
        probe_target().ok_or_else(|| "FLOWLENS_WEB_PROBE 未设置：web_probe 未启用".to_string())?;
    std::fs::write(&path, payload.as_bytes()).map_err(|e| format!("写探针报告失败：{e}"))?;
    let done = serde_json::from_str::<serde_json::Value>(&payload)
        .ok()
        .and_then(|v| v.get("done").and_then(|d| d.as_bool()))
        .unwrap_or(false);
    if done {
        let handle = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(200));
            handle.exit(0);
        });
    }
    Ok(())
}

/// 让原生 WKWebView 截一张图存 PNG（只在探针开关打开时可用）。
/// 名字必须过白名单；完成或失败都要等回调（最多 8 秒），所以 JS 里可以按序 await。
#[tauri::command]
pub async fn web_probe_shot(name: String, app: tauri::AppHandle) -> Result<String, String> {
    let report =
        probe_target().ok_or_else(|| "FLOWLENS_WEB_PROBE 未设置：web_probe 未启用".to_string())?;
    let file = shot_file_name(&name).ok_or_else(|| format!("非法截图名：{name}"))?;
    let dir = shot_dir_from(&report);
    std::fs::create_dir_all(&dir).map_err(|e| format!("建截图目录失败：{e}"))?;
    let path = dir.join(&file);
    #[cfg(target_os = "macos")]
    {
        native::snapshot(&app, path.clone())?;
        Ok(path.to_string_lossy().to_string())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, path);
        Err("web_probe_shot 仅支持 macOS 原生 WKWebView".to_string())
    }
}

#[cfg(target_os = "macos")]
mod native {
    use super::*;
    use block2::RcBlock;
    use objc2::msg_send;
    use objc2::runtime::{AnyClass, AnyObject};
    use tauri::Manager;

    /// 类链里出现 WKWebView 即认定：wry 用的是 WKWebView 子类（WryWebView0.58.x），类名不含 WKWebView。
    unsafe fn is_wkwebview(view: *mut AnyObject) -> bool {
        let obj = &*view;
        let mut cls: &AnyClass = obj.class();
        loop {
            if cls.name().to_string_lossy().contains("WKWebView") {
                return true;
            }
            match cls.superclass() {
                Some(parent) => cls = parent,
                None => return false,
            }
        }
    }

    unsafe fn find_webview(view: *mut AnyObject, depth: usize) -> Option<*mut AnyObject> {
        if view.is_null() || depth > 12 {
            return None;
        }
        if is_wkwebview(view) {
            return Some(view);
        }
        let subs: *mut AnyObject = msg_send![view, subviews];
        if subs.is_null() {
            return None;
        }
        let n: usize = msg_send![subs, count];
        for i in 0..n {
            let child: *mut AnyObject = msg_send![subs, objectAtIndex: i];
            if let Some(found) = find_webview(child, depth + 1) {
                return Some(found);
            }
        }
        None
    }

    unsafe fn save_png(image: *mut AnyObject, path: &std::path::Path) -> Result<(), String> {
        let tiff: *mut AnyObject = msg_send![image, TIFFRepresentation];
        if tiff.is_null() {
            return Err("NSImage 无 TIFF 数据（截图可能是空图）".into());
        }
        let rep_cls = AnyClass::get(c"NSBitmapImageRep")
            .ok_or_else(|| "系统缺 NSBitmapImageRep".to_string())?;
        let rep: *mut AnyObject = msg_send![rep_cls, imageRepWithData: tiff];
        if rep.is_null() {
            return Err("NSImage 转位图失败".into());
        }
        let dict_cls =
            AnyClass::get(c"NSDictionary").ok_or_else(|| "系统缺 NSDictionary".to_string())?;
        let empty: *mut AnyObject = msg_send![dict_cls, dictionary];
        // NSBitmapImageFileTypePNG = 4
        let png: *mut AnyObject =
            msg_send![rep, representationUsingType: 4usize, properties: empty];
        if png.is_null() {
            return Err("PNG 编码失败".into());
        }
        let len: usize = msg_send![png, length];
        let bytes: *const u8 = msg_send![png, bytes];
        if bytes.is_null() || len == 0 {
            return Err("PNG 数据为空".into());
        }
        let data = std::slice::from_raw_parts(bytes, len);
        std::fs::write(path, data).map_err(|e| format!("写截图失败：{e}"))?;
        Ok(())
    }

    /// 从探针窗口的 NSWindow 里找 WKWebView，让它 takeSnapshot，等完成回调后返回。
    pub fn snapshot(app: &tauri::AppHandle, path: PathBuf) -> Result<(), String> {
        let window = app
            .get_webview_window("win-probe")
            .ok_or_else(|| "没有 win-probe 窗口".to_string())?;
        let ns_window = window
            .ns_window()
            .map_err(|e| format!("取原生窗口句柄失败：{e}"))? as usize;
        if ns_window == 0 {
            return Err("原生窗口句柄为空".into());
        }
        let (tx, rx) = std::sync::mpsc::channel::<Result<(), String>>();
        let tx = std::sync::Mutex::new(tx);
        app.run_on_main_thread(move || unsafe {
            let ns_window = ns_window as *mut AnyObject;
            let content: *mut AnyObject = msg_send![ns_window, contentView];
            let Some(wv) = find_webview(content, 0) else {
                let _ = tx
                    .lock()
                    .map(|t| t.send(Err("窗口里找不到 WKWebView".into())));
                return;
            };
            let cfg: *mut AnyObject = match AnyClass::get(c"WKSnapshotConfiguration") {
                Some(c) => {
                    let o: *mut AnyObject = msg_send![c, alloc];
                    msg_send![o, init]
                }
                None => std::ptr::null_mut(),
            };
            let blk = RcBlock::new(move |image: *mut AnyObject, _err: *mut AnyObject| {
                let res = if image.is_null() {
                    Err("takeSnapshot 返回空图".to_string())
                } else {
                    save_png(image, &path)
                };
                if let Ok(t) = tx.lock() {
                    let _ = t.send(res);
                }
            });
            let _: () = msg_send![wv, takeSnapshotWithConfiguration: cfg, completionHandler: &*blk];
        })
        .map_err(|e| format!("排主线程任务失败：{e}"))?;
        match rx.recv_timeout(std::time::Duration::from_millis(8000)) {
            Ok(r) => r,
            Err(_) => Err("等 WKWebView 截图回调超时（8s）".into()),
        }
    }
}

/// 开了 FLOWLENS_WEB_PROBE 时建隐藏的探针窗口（同一份前端产物 + 同一份 CSP）。
pub fn spawn_probe_window(app: &tauri::App) -> Result<(), String> {
    if probe_target().is_none() {
        return Ok(());
    }
    tauri::WebviewWindowBuilder::new(
        app,
        "win-probe",
        tauri::WebviewUrl::App("index.html".into()),
    )
    .title("FlowLens Web Probe")
    .inner_size(1280.0, 900.0)
    .visible(false)
    .initialization_script(PROBE_JS)
    .build()
    .map(|_| ())
    .map_err(|e| format!("建探针窗口失败：{e}"))
}

#[cfg(test)]
mod tests {
    use super::{probe_target_from, shot_dir_from, shot_file_name};
    use std::ffi::OsString;
    use std::path::{Path, PathBuf};

    #[test]
    fn probe_target_only_when_env_non_empty() {
        assert_eq!(probe_target_from(None), None);
        assert_eq!(probe_target_from(Some(OsString::from(""))), None);
        assert_eq!(probe_target_from(Some(OsString::from("   "))), None);
        assert_eq!(
            probe_target_from(Some(OsString::from(" /tmp/probe.json "))),
            Some(PathBuf::from("/tmp/probe.json"))
        );
    }

    #[test]
    fn shot_name_whitelist_rejects_traversal() {
        assert_eq!(
            shot_file_name("insights-health"),
            Some("insights-health.png".into())
        );
        assert_eq!(shot_file_name("a_b1"), Some("a_b1.png".into()));
        assert_eq!(shot_file_name(""), None);
        assert_eq!(shot_file_name("../x"), None);
        assert_eq!(shot_file_name("a/b"), None);
        assert_eq!(shot_file_name("A.png"), None);
        assert_eq!(shot_file_name("x y"), None);
        assert_eq!(shot_file_name(&"a".repeat(65)), None);
        assert_eq!(
            shot_file_name(&"a".repeat(64)),
            Some(format!("{}.png", "a".repeat(64)))
        );
    }

    #[test]
    fn shot_dir_sits_next_to_report() {
        assert_eq!(
            shot_dir_from(Path::new("/tmp/wkprobe/report.json")),
            PathBuf::from("/tmp/wkprobe/report.json.shots")
        );
    }

    #[test]
    fn probe_js_ships_with_collector_inline_check_and_shots() {
        let js: &str = super::PROBE_JS;
        assert!(js.contains("securitypolicyviolation"));
        assert!(js.contains("web_probe_report"));
        assert!(js.contains("inlineProbe"));
        assert!(
            js.contains("web_probe_shot"),
            "逐页截图调用必须在探针脚本里"
        );
        assert!(!js.contains("fetch("), "探针不联网，只走 invoke 回传报告");
    }
}
