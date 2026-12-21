//! 主窗口几何记忆（位置 / 尺寸 / 是否最大化）。
//!
//! 存到本机配置目录的 `window.json`（与 `settings.json` 同目录，不随仓库走）：
//! - macOS:   ~/Library/Application Support/dev.laoliu.flowlens/window.json
//! - 环境变量 `FLOWLENS_WINDOW_FILE` 可整体覆盖（测试用）
//!
//! 恢复时会校验尺寸下限与「位置是否还落在某块屏幕里」——换了显示器 / 拔了外接屏
//! 不会把窗口丢到看不见的地方（位置无效就不恢复位置，交给系统居中）。

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// 尺寸下限（与 tauri.conf.json 的 minWidth / minHeight 保持一致）
pub const MIN_W: f64 = 1200.0;
pub const MIN_H: f64 = 720.0;
/// 尺寸上限：防止坏数据把窗口撑爆
pub const MAX_W: f64 = 10000.0;
pub const MAX_H: f64 = 10000.0;

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct WindowGeom {
    /// 窗口外框左上角（物理像素）
    pub x: Option<i32>,
    pub y: Option<i32>,
    /// 内容区尺寸（逻辑像素）
    pub w: Option<f64>,
    pub h: Option<f64>,
    pub maximized: bool,
}

/// 解析几何文件路径：FLOWLENS_WINDOW_FILE 覆盖（空白视为未设置），否则配置目录下 window.json。
/// 环境变量由调用方传读取器：生产传进程 env，测试传假 map（不改进程全局 env）。
fn geom_path_from(env: crate::settings::EnvLookup) -> PathBuf {
    if let Some(v) = crate::settings::non_empty(env("FLOWLENS_WINDOW_FILE")) {
        return PathBuf::from(v);
    }
    crate::settings::config_dir_with(env).join("window.json")
}

pub fn geom_path() -> PathBuf {
    let env: crate::settings::EnvLookup = &crate::settings::env_lookup;
    geom_path_from(env)
}

pub fn load() -> Option<WindowGeom> {
    load_at(&geom_path())
}

fn load_at(p: &Path) -> Option<WindowGeom> {
    let body = std::fs::read_to_string(p).ok()?;
    let g: WindowGeom = serde_json::from_str(&body).ok()?;
    if let Some(w) = g.w {
        if !(w.is_finite() && w > 0.0) {
            return None;
        }
    }
    if let Some(h) = g.h {
        if !(h.is_finite() && h > 0.0) {
            return None;
        }
    }
    Some(g)
}

pub fn save(g: &WindowGeom) -> Result<(), String> {
    save_at(&geom_path(), g)
}

fn save_at(p: &Path, g: &WindowGeom) -> Result<(), String> {
    if let Some(dir) = p.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let body = serde_json::to_string_pretty(g).map_err(|e| e.to_string())?;
    let tmp = p.with_extension("json.tmp");
    std::fs::write(&tmp, body).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, p).map_err(|e| e.to_string())
}

/// 校验后的可恢复尺寸：太小的丢掉，太大的夹回上限。
pub fn sane_size(g: &WindowGeom) -> (Option<f64>, Option<f64>) {
    let w = g.w.filter(|v| *v >= MIN_W).map(|v| v.min(MAX_W));
    let h = g.h.filter(|v| *v >= MIN_H).map(|v| v.min(MAX_H));
    (w, h)
}

/// 保存的位置是否仍能看到（与某块屏幕的交叠宽 ≥ 80 且高 ≥ 40 物理像素）。
/// monitors: [(x, y, width, height)]（物理像素）。
pub fn position_visible(x: i32, y: i32, w: f64, h: f64, monitors: &[(i32, i32, i32, i32)]) -> bool {
    if monitors.is_empty() {
        return true; // 拿不到屏幕信息时不拦
    }
    let (x1, y1) = (x as f64, y as f64);
    let (x2, y2) = (x1 + w, y1 + h);
    for &(mx, my, mw, mh) in monitors {
        let ox = x2.min(mx as f64 + mw as f64) - x1.max(mx as f64);
        let oy = y2.min(my as f64 + mh as f64) - y1.max(my as f64);
        if ox >= 80.0 && oy >= 40.0 {
            return true;
        }
    }
    false
}

/// 合并一次窗口事件：最大化时只记 maximized（保留之前普通形态的尺寸位置），
/// 普通形态时更新位置 / 尺寸并把 maximized 置 false。
pub fn merged(old: &WindowGeom, x: i32, y: i32, w: f64, h: f64, maximized: bool) -> WindowGeom {
    if maximized {
        WindowGeom {
            maximized: true,
            ..old.clone()
        }
    } else {
        WindowGeom {
            x: Some(x),
            y: Some(y),
            w: Some(w),
            h: Some(h),
            maximized: false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_with_file_override() {
        // 显式传路径读写：不改进程 env，与并行测试互不干扰。
        let f = std::env::temp_dir().join(format!("fl_win_{}.json", std::process::id()));
        let g = WindowGeom {
            x: Some(120),
            y: Some(80),
            w: Some(1560.0),
            h: Some(940.0),
            maximized: false,
        };
        save_at(&f, &g).unwrap();
        assert_eq!(load_at(&f).unwrap(), g);
        let _ = std::fs::remove_file(&f);
    }

    /// FLOWLENS_WINDOW_FILE 覆盖：用假 env map 验证（不改进程全局 env）。
    #[test]
    fn geom_path_honors_env_override() {
        let e = |k: &str| match k {
            "FLOWLENS_WINDOW_FILE" => Some(" /tmp/x/win.json ".to_string()),
            _ => None,
        };
        assert_eq!(geom_path_from(&e), PathBuf::from("/tmp/x/win.json"));

        // 空白按未设置处理 → 落回配置目录下的 window.json
        let blank = |k: &str| (k == "FLOWLENS_WINDOW_FILE").then(|| "   ".to_string());
        assert!(geom_path_from(&blank).ends_with("window.json"));

        // 未设覆盖且给了 FLOWLENS_CONFIG_DIR → 落在该目录下
        let cfg = |k: &str| (k == "FLOWLENS_CONFIG_DIR").then(|| "/tmp/x/cfg".to_string());
        assert_eq!(
            geom_path_from(&cfg),
            PathBuf::from("/tmp/x/cfg/window.json")
        );
    }

    #[test]
    fn sane_size_drops_tiny_and_caps_huge() {
        let g = WindowGeom {
            w: Some(400.0),
            h: Some(300.0),
            ..Default::default()
        };
        assert_eq!(sane_size(&g), (None, None));
        let g2 = WindowGeom {
            w: Some(99999.0),
            h: Some(900.0),
            ..Default::default()
        };
        assert_eq!(sane_size(&g2), (Some(MAX_W), Some(900.0)));
    }

    #[test]
    fn visibility_against_monitors() {
        let mons = [(0, 0, 1920, 1080)];
        assert!(position_visible(100, 100, 1560.0, 940.0, &mons));
        assert!(!position_visible(-2000, 100, 1560.0, 940.0, &mons));
        assert!(!position_visible(1900, 100, 1560.0, 940.0, &mons)); // 只露 20px，不够
        assert!(position_visible(
            1920,
            0,
            1560.0,
            940.0,
            &[(1920, 0, 1920, 1080)]
        ));
    }

    #[test]
    fn merged_keeps_normal_geometry_when_maximized() {
        let old = WindowGeom {
            x: Some(10),
            y: Some(20),
            w: Some(1500.0),
            h: Some(900.0),
            maximized: false,
        };
        let m = merged(&old, 0, 0, 1920.0, 1080.0, true);
        assert!(m.maximized);
        assert_eq!((m.w, m.h), (Some(1500.0), Some(900.0)));
        let n = merged(&m, 50, 60, 1400.0, 880.0, false);
        assert!(!n.maximized);
        assert_eq!((n.x, n.w), (Some(50), Some(1400.0)));
    }
}
