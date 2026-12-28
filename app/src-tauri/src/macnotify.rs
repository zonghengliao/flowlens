//! 系统通知（FlowLens-51）：macOS 走 UNUserNotificationCenter（可点击 → 聚焦主窗并定位任务），
//! 未授权 / 非 .app 打包运行（bridge、probe、单元测试）时由调用方回退到 osascript。
//!
//! 只做三件事：启动时注册 delegate 并申请授权（系统弹一次「允许通知」）；发通知；点击回调里
//! 取 userInfo.id → `show_main_window` + emit `fl:locate`。不联网、不写业务数据。
//! 只记一条本地日志（`notify.log`）方便排查授权结果，不含通知正文。

#[cfg(target_os = "macos")]
use std::sync::atomic::AtomicU64;
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(target_os = "macos")]
use std::sync::OnceLock;

static AUTH: AtomicBool = AtomicBool::new(false);
#[cfg(target_os = "macos")]
static SEQ: AtomicU64 = AtomicU64::new(0);
#[cfg(target_os = "macos")]
static APP: OnceLock<tauri::AppHandle> = OnceLock::new();

/// 授权结果只在本进程里有效：测试进程不打包，AUTH 恒 false，`send` 直接返回 false（回退 osascript）。
pub fn authorized() -> bool {
    AUTH.load(Ordering::SeqCst)
}

#[cfg(target_os = "macos")]
fn now_ms() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

#[cfg(target_os = "macos")]
fn clip(s: &str, n: usize) -> String {
    let flat: String = s
        .chars()
        .map(|c| {
            if c == '\n' || c == '\r' || c == '\t' {
                ' '
            } else {
                c
            }
        })
        .collect();
    let t = flat.trim();
    if t.chars().count() <= n {
        t.to_string()
    } else {
        let mut out: String = t.chars().take(n.saturating_sub(1)).collect();
        out.push('…');
        out
    }
}

#[cfg(target_os = "macos")]
mod imp {
    use super::*;
    use block2::RcBlock;
    use objc2::msg_send;
    use objc2::runtime::{AnyClass, AnyObject, ClassBuilder, Sel};
    use objc2::sel;
    use objc2_foundation::NSString;
    use tauri::Emitter;

    /// 解 delegate 指针：只增不减（进程生命周期内一直有效，系统持有引用）。
    static DELEGATE: OnceLock<usize> = OnceLock::new();

    fn is_bundled() -> bool {
        std::env::current_exe()
            .map(|p| p.to_string_lossy().contains(".app/Contents/MacOS/"))
            .unwrap_or(false)
    }

    fn log_line(msg: &str) {
        let dir = match crate::audit::path().parent() {
            Some(p) => p.to_path_buf(),
            None => return,
        };
        let _ = std::fs::create_dir_all(&dir);
        let line = format!("{} {}\n", now_ms(), msg);
        use std::io::Write;
        if let Ok(mut f) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(dir.join("notify.log"))
        {
            let _ = f.write_all(line.as_bytes());
        }
    }

    /// 点击通知：把主窗拉回前台，把任务 id 发给前端定位。
    fn focus_and_emit(id: &str) {
        if let Some(app) = APP.get() {
            crate::show_main_window(app);
            if !id.is_empty() {
                let _ = app.emit("fl:locate", id.to_string());
                log_line(&format!("click id={id}"));
            } else {
                log_line("click id=(empty)");
            }
        }
    }

    fn delegate_class() -> Option<&'static AnyClass> {
        if let Some(c) = AnyClass::get(c"FLNotifyDelegate") {
            return Some(c);
        }
        let mut b = ClassBuilder::new(c"FLNotifyDelegate", objc2::class!(NSObject))?;
        extern "C-unwind" fn did_receive(
            _this: *mut AnyObject,
            _cmd: Sel,
            _center: *mut AnyObject,
            response: *mut AnyObject,
            _handler: *mut AnyObject,
        ) {
            if response.is_null() {
                return;
            }
            unsafe {
                let note: *mut AnyObject = msg_send![response, notification];
                if note.is_null() {
                    return;
                }
                let req: *mut AnyObject = msg_send![note, request];
                if req.is_null() {
                    return;
                }
                let content: *mut AnyObject = msg_send![req, content];
                if content.is_null() {
                    return;
                }
                let info: *mut AnyObject = msg_send![content, userInfo];
                if info.is_null() {
                    return;
                }
                let key = NSString::from_str("id");
                let val: *mut AnyObject = msg_send![info, objectForKey: &*key];
                if val.is_null() {
                    return;
                }
                let s: &NSString = &*(val as *const NSString);
                focus_and_emit(&s.to_string());
            }
        }
        unsafe {
            b.add_method(
                sel!(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:),
                did_receive
                    as extern "C-unwind" fn(
                        *mut AnyObject,
                        Sel,
                        *mut AnyObject,
                        *mut AnyObject,
                        *mut AnyObject,
                    ),
            );
        }
        Some(b.register())
    }

    /// 启动时调一次（Tauri setup，主线程）：设 delegate + 申请授权。非 .app 打包运行直接跳过。
    pub fn init(app: &tauri::AppHandle) {
        let _ = APP.set(app.clone());
        if !is_bundled() {
            log_line("init skipped: not bundled");
            return;
        }
        unsafe {
            let Some(center_cls) = AnyClass::get(c"UNUserNotificationCenter") else {
                log_line("init failed: no UNUserNotificationCenter");
                return;
            };
            let center: *mut AnyObject = msg_send![center_cls, currentNotificationCenter];
            if center.is_null() {
                log_line("init failed: center nil");
                return;
            }
            let Some(dcls) = delegate_class() else {
                log_line("init failed: delegate class");
                return;
            };
            let d: *mut AnyObject = msg_send![dcls, new];
            if d.is_null() {
                log_line("init failed: delegate alloc");
                return;
            }
            let _ = DELEGATE.set(d as usize);
            let _: () = msg_send![center, setDelegate: d];
            // Alert(4) | Sound(2) | Badge(1) = 7
            let blk: RcBlock<dyn Fn(objc2::runtime::Bool)> =
                RcBlock::new(|granted: objc2::runtime::Bool| {
                    let g = granted.as_bool();
                    AUTH.store(g, Ordering::SeqCst);
                    log_line(&format!("authorization granted={g}"));
                });
            let _: () = msg_send![center, requestAuthorizationWithOptions: 7usize, completionHandler: &*blk];
            log_line("init ok: delegate set, authorization requested");
        }
    }

    /// 发一条原生通知。已授权返回 true（调用方不再走 osascript）；否则 false。
    pub fn send(title: &str, body: &str, id: Option<&str>) -> bool {
        if !AUTH.load(Ordering::SeqCst) {
            return false;
        }
        let t = clip(title, 80);
        let b = clip(body, 240);
        if t.is_empty() && b.is_empty() {
            return false;
        }
        unsafe {
            let Some(center_cls) = AnyClass::get(c"UNUserNotificationCenter") else {
                return false;
            };
            let center: *mut AnyObject = msg_send![center_cls, currentNotificationCenter];
            if center.is_null() {
                return false;
            }
            let Some(content_cls) = AnyClass::get(c"UNMutableNotificationContent") else {
                return false;
            };
            let content: *mut AnyObject = msg_send![content_cls, new];
            if content.is_null() {
                return false;
            }
            let ns_t = NSString::from_str(&t);
            let ns_b = NSString::from_str(&b);
            let _: () = msg_send![content, setTitle: &*ns_t];
            let _: () = msg_send![content, setBody: &*ns_b];
            if let Some(id) = id.filter(|s| !s.is_empty()) {
                if let Some(dict_cls) = AnyClass::get(c"NSDictionary") {
                    let k = NSString::from_str("id");
                    let v = NSString::from_str(id);
                    let dict: *mut AnyObject =
                        msg_send![dict_cls, dictionaryWithObject: &*v, forKey: &*k];
                    if !dict.is_null() {
                        let _: () = msg_send![content, setUserInfo: dict];
                    }
                }
            }
            let Some(req_cls) = AnyClass::get(c"UNNotificationRequest") else {
                return false;
            };
            let n = SEQ.fetch_add(1, Ordering::SeqCst);
            let ident = NSString::from_str(&format!("flowlens-{}-{}", now_ms(), n));
            let req: *mut AnyObject = msg_send![
                req_cls,
                requestWithIdentifier: &*ident,
                content: content,
                trigger: std::ptr::null_mut::<AnyObject>()
            ];
            if req.is_null() {
                return false;
            }
            let _: () = msg_send![center, addNotificationRequest: req];
            let _ = (t, b);
            true
        }
    }
}

/// 非 macOS：没有 UNUserNotificationCenter（也不能点击定位任务），`send` 返回 false，
/// 由 lib.rs 的 `spawn_notify` 走各自平台的安全回退（Linux notify-send / Windows PowerShell NotifyIcon）。
#[cfg(not(target_os = "macos"))]
mod imp {
    pub fn init(_app: &tauri::AppHandle) {}
    pub fn send(_title: &str, _body: &str, _id: Option<&str>) -> bool {
        false
    }
}

pub use imp::{init, send};

#[cfg(test)]
mod tests {
    #[test]
    fn send_without_authorization_falls_back() {
        // 测试进程不打包运行，AUTH 恒 false：send 必须返回 false（调用方回退 osascript），不碰系统通知中心。
        assert!(!super::authorized());
        assert!(!super::send("标题", "正文", Some("t_1")));
        assert!(!super::send("", "", None));
    }
}
