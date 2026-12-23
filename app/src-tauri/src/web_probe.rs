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
    use super::probe_target_from;
    use std::ffi::OsString;
    use std::path::PathBuf;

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
    fn probe_js_ships_with_collector_and_inline_check() {
        let js = super::PROBE_JS;
        assert!(js.contains("securitypolicyviolation"));
        assert!(js.contains("web_probe_report"));
        assert!(js.contains("inlineProbe"));
        assert!(!js.contains("fetch("), "探针不联网，只走 invoke 回传报告");
    }
}
