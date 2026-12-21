//! 告警外发 webhook（飞书 / 钉钉 / 通用 JSON）。
//!
//! 安全口径：
//! - 只允许 `http://` 或 `https://` 的 webhook 地址；
//! - webhook 地址里通常带机器人 token（属凭据）：**任何错误信息 / 日志里都不出现地址**
//!   （失败原因统一收敛成中文短句，业务错误文案再经 [`redact`] 抹掉地址与 token）；
//! - 请求超时 5 秒；只用已有依赖 `reqwest`（blocking），不发任何其它请求；
//! - 本模块只做「按给定配置发一条」，是否启用、静默时段、最小间隔由调用方（lib.rs 命令层 / 前端）决定。
//!
//! 飞书 / 钉钉的机器人接口在 token 无效等情况下仍返回 HTTP 200，只在响应体里给业务错误码，
//! 所以 2xx 之后还要看 [`business_error`]，否则「发送测试」会假绿。

use crate::settings::NotifyCfg;
use serde_json::{json, Value};
use std::time::Duration;

/// 单次外发超时（连接 + 读响应总计不超过这个值）。
pub const TIMEOUT_SECS: u64 = 5;

/// 请求体形状：
/// - `feishu`（含 `lark`）→ `{"msg_type":"text","content":{"text":"{title}\n{text}"}}`
/// - `dingtalk`（含 `ding`）→ `{"msgtype":"text","text":{"content":"{title}\n{text}"}}`
/// - 其它 / `generic` → `{"title":..,"text":..}`
pub fn payload(kind: &str, title: &str, text: &str) -> Value {
    let kind = kind.trim().to_ascii_lowercase();
    let joined = format!("{title}\n{text}");
    match kind.as_str() {
        "feishu" | "lark" => json!({
            "msg_type": "text",
            "content": { "text": joined }
        }),
        "dingtalk" | "ding" => json!({
            "msgtype": "text",
            "text": { "content": joined }
        }),
        _ => json!({ "title": title, "text": text }),
    }
}

/// 校验 webhook 地址：非空、以 `http://` 或 `https://` 开头、不含空白 / 控制字符、主机名非空。
pub fn validate_url(url: &str) -> Result<(), String> {
    let u = url.trim();
    if u.is_empty() {
        return Err("webhook 地址不能为空".to_string());
    }
    let rest = if let Some(r) = u.strip_prefix("http://") {
        r
    } else if let Some(r) = u.strip_prefix("https://") {
        r
    } else {
        return Err("webhook 地址必须以 http:// 或 https:// 开头".to_string());
    };
    if u.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("webhook 地址包含空白或非法字符".to_string());
    }
    // 主机名（去掉路径 / 查询串 / 片段）不能为空：拒绝 `http://`、`http:///x`
    let host = rest
        .split(['/', '?', '#'])
        .next()
        .unwrap_or("")
        .rsplit_once('@')
        .map(|(_, h)| h)
        .unwrap_or_else(|| rest.split(['/', '?', '#']).next().unwrap_or(""));
    if host.is_empty() || host.starts_with(':') {
        return Err("webhook 地址缺少主机名".to_string());
    }
    Ok(())
}

/// 把文案里的 webhook 地址 / 其中的 token 片段抹成 `***`（错误信息绝不外泄地址）。
///
/// 抹的范围：完整地址、主机名（含 / 不含端口）、各段路径、查询串与每个参数值。
/// 片段太短（< 6 字符）不抹，否则会把正常中文 / 数字误伤成 `***`。
pub fn redact(msg: &str, url: &str) -> String {
    let u = url.trim();
    if u.is_empty() {
        return msg.to_string();
    }
    let mut frags: Vec<String> = vec![u.to_string()];
    // 去掉协议头后的剩余部分：`{host}/{path}?{query}`
    let rest = u.split_once("://").map(|(_, r)| r).unwrap_or(u);
    let (host_port, tail) = match rest.find(['/', '?', '#']) {
        Some(i) => (&rest[..i], &rest[i..]),
        None => (rest, ""),
    };
    frags.push(host_port.to_string());
    if let Some((h, _)) = host_port.rsplit_once(':') {
        frags.push(h.to_string());
    }
    // 路径各段（飞书 / 钉钉的机器人 token 就在路径里）
    let path = tail.split(['?', '#']).next().unwrap_or("");
    for seg in path.split('/') {
        if !seg.is_empty() {
            frags.push(seg.to_string());
        }
    }
    // 查询串与每个参数值（`access_token=xxx` / `token=xxx`）
    if let Some((_, q)) = u.split_once('?') {
        let q = q.split('#').next().unwrap_or(q);
        frags.push(q.to_string());
        for pair in q.split('&') {
            if let Some((_, v)) = pair.split_once('=') {
                frags.push(v.to_string());
            }
        }
    }
    // 长的先抹（先抹完整地址，再抹片段）
    frags.sort_by_key(|f| std::cmp::Reverse(f.chars().count()));
    let mut out = msg.to_string();
    for f in frags {
        if f.chars().count() >= 6 && out.contains(&f) {
            out = out.replace(&f, "***");
        }
    }
    out
}

/// 飞书 / 钉钉在 HTTP 200 里返回的业务错误。通用 webhook 不解析（返回值形状由用户自定）。
pub fn business_error(kind: &str, body: &str) -> Option<String> {
    let v: Value = serde_json::from_str(body).ok()?;
    let kind = kind.trim().to_ascii_lowercase();
    let (code, msg) = match kind.as_str() {
        "feishu" | "lark" => {
            let code = v
                .get("code")
                .and_then(Value::as_i64)
                .or_else(|| v.get("StatusCode").and_then(Value::as_i64))?;
            let msg = v
                .get("msg")
                .and_then(Value::as_str)
                .or_else(|| v.get("StatusMessage").and_then(Value::as_str))
                .unwrap_or("");
            (code, msg)
        }
        "dingtalk" | "ding" => {
            let code = v.get("errcode").and_then(Value::as_i64)?;
            let msg = v.get("errmsg").and_then(Value::as_str).unwrap_or("");
            (code, msg)
        }
        _ => return None,
    };
    if code == 0 {
        return None;
    }
    let m: String = msg.trim().chars().take(80).collect();
    if m.is_empty() {
        Some(format!("webhook 返回业务错误码 {code}"))
    } else {
        Some(format!("webhook 返回业务错误码 {code}：{m}"))
    }
}

/// 按配置发一条通知。`cfg.enabled` 不在这里判断（测试通知也要能发启用前的配置）。
///
/// 返回的 `Err` 一定是中文短句，绝不包含 webhook 地址。
fn send_inner(cfg: &NotifyCfg, title: &str, text: &str) -> Result<(), String> {
    let url = cfg.url.trim();
    validate_url(url)?;
    let body = payload(&cfg.kind, title, text);
    let client = reqwest::blocking::Client::builder()
        .connect_timeout(Duration::from_secs(TIMEOUT_SECS))
        .timeout(Duration::from_secs(TIMEOUT_SECS))
        .no_proxy()
        .user_agent(format!("FlowLens/{}", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|_| "初始化 HTTP 客户端失败".to_string())?;
    let resp = client.post(url).json(&body).send().map_err(|e| {
        // reqwest 的错误 Display 会带出 URL，这里按类型统一换成不含地址的中文短句。
        if e.is_timeout() {
            format!("发送通知超时（{} 秒）", TIMEOUT_SECS)
        } else if e.is_connect() {
            "无法连接 webhook 地址（连接失败）".to_string()
        } else {
            "发送通知失败（网络错误）".to_string()
        }
    })?;
    let st = resp.status();
    if !st.is_success() {
        return Err(format!(
            "发送通知失败：webhook 返回 HTTP 状态码 {}",
            st.as_u16()
        ));
    }
    let body = resp.text().unwrap_or_default();
    if let Some(e) = business_error(&cfg.kind, &body) {
        return Err(format!("发送通知失败：{}", redact(&e, url)));
    }
    Ok(())
}

/// 外发通知（含操作审计留痕，FlowLens-50）：只记种类与标题，**不记 webhook 地址**。
pub fn send(cfg: &NotifyCfg, title: &str, text: &str) -> Result<(), String> {
    let r = send_inner(cfg, title, text);
    let note = match &r {
        Ok(()) => title.to_string(),
        Err(e) => e.clone(),
    };
    crate::audit::record("notify_send", &cfg.kind, r.is_ok(), &note);
    r
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    #[test]
    fn payload_shapes_for_three_kinds() {
        // 飞书：msg_type + content.text（标题换行接正文）
        let f = payload("feishu", "FlowLens 告警", "任务 t_1 失败");
        assert_eq!(
            f,
            json!({"msg_type": "text", "content": {"text": "FlowLens 告警\n任务 t_1 失败"}})
        );
        // 钉钉：msgtype + text.content
        let d = payload("dingtalk", "FlowLens 告警", "任务 t_1 失败");
        assert_eq!(
            d,
            json!({"msgtype": "text", "text": {"content": "FlowLens 告警\n任务 t_1 失败"}})
        );
        // 通用 / 未知渠道：title + text 平铺
        let g = payload("generic", "FlowLens 告警", "任务 t_1 失败");
        assert_eq!(
            g,
            json!({"title": "FlowLens 告警", "text": "任务 t_1 失败"})
        );
        assert_eq!(
            payload("whatever", "t", "x"),
            json!({"title": "t", "text": "x"})
        );
        assert_eq!(payload("", "t", "x"), json!({"title": "t", "text": "x"}));
        // 大小写 / 空白不敏感
        assert_eq!(payload(" Feishu ", "t", "x"), payload("feishu", "t", "x"));
        assert_eq!(payload("DINGTALK", "t", "x"), payload("dingtalk", "t", "x"));
        // 飞书与钉钉的键名不同（别写串）
        assert!(f.get("msgtype").is_none());
        assert!(d.get("msg_type").is_none());
    }

    #[test]
    fn validate_url_accepts_http_and_rejects_others() {
        assert!(validate_url("http://127.0.0.1:9/hook").is_ok());
        assert!(validate_url("https://open.feishu.cn/open-apis/bot/v2/hook/abc").is_ok());
        assert!(validate_url("  https://oapi.dingtalk.com/robot/send?access_token=x  ").is_ok());

        assert!(validate_url("").is_err());
        assert!(validate_url("   ").is_err());
        assert!(validate_url("ftp://example.com/x").is_err());
        assert!(validate_url("file:///etc/passwd").is_err());
        assert!(validate_url("file://x").is_err());
        assert!(validate_url("javascript:alert(1)").is_err());
        assert!(validate_url("example.com/hook").is_err());
        assert!(validate_url("http://").is_err());
        assert!(validate_url("https:///path").is_err());
        assert!(validate_url("https://x/a b").is_err());
        assert!(validate_url("https://x/a\nb").is_err());
    }

    #[test]
    fn business_error_only_for_feishu_and_dingtalk() {
        // 成功响应 → None
        assert!(business_error("feishu", r#"{"code":0,"msg":"success"}"#).is_none());
        assert!(
            business_error("feishu", r#"{"StatusCode":0,"StatusMessage":"success"}"#).is_none()
        );
        assert!(business_error("dingtalk", r#"{"errcode":0,"errmsg":"ok"}"#).is_none());
        // 业务错误 → 带错误码的中文提示
        let e = business_error("feishu", r#"{"code":19024,"msg":"Key Words Not Found"}"#).unwrap();
        assert!(
            e.contains("19024") && e.contains("Key Words Not Found"),
            "{e}"
        );
        let e = business_error(
            "dingtalk",
            r#"{"errcode":310000,"errmsg":"words not found"}"#,
        )
        .unwrap();
        assert!(e.contains("310000"), "{e}");
        // 通用 webhook：不解析响应体（用户自定形状），永远 None
        assert!(business_error("generic", r#"{"code":500,"msg":"whatever"}"#).is_none());
        // 非 JSON / 缺字段 → None（不误判成失败）
        assert!(business_error("feishu", "<html>ok</html>").is_none());
        assert!(business_error("feishu", r#"{"ok":true}"#).is_none());
    }

    #[test]
    fn redact_strips_url_query_and_token_segment() {
        let url = "https://oapi.dingtalk.com/robot/send?access_token=SECRET-TOKEN-123";
        let msg = format!("请求 {url} 失败，token=SECRET-TOKEN-123");
        let r = redact(&msg, url);
        assert!(!r.contains("SECRET-TOKEN-123"), "{r}");
        assert!(!r.contains("oapi.dingtalk.com"), "{r}");
        assert!(!r.contains("access_token="), "{r}");
        // 短片段不误伤（< 6 字符）
        assert_eq!(redact("公告：今天放假", "http://x/a"), "公告：今天放假");
        // 空地址原样返回
        assert_eq!(redact("某错误", ""), "某错误");
    }

    /* ---------- 本地桩：只在 127.0.0.1 上起一次性 HTTP 响应，不连外网 ---------- */

    /// 找子串位置（不引入额外依赖）。
    fn find(hay: &[u8], needle: &[u8]) -> Option<usize> {
        hay.windows(needle.len()).position(|w| w == needle)
    }

    /// 起一个一次性 HTTP 桩：读完整请求（头部 + Content-Length 指定正文）再回给定响应。
    /// 返回 (带 token 的 webhook 地址, 线程句柄 → 读到的完整请求文本)。
    fn stub(status_line: &str, resp_body: &str) -> (String, std::thread::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let resp = format!(
            "HTTP/1.1 {status_line}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            resp_body.len(),
            resp_body
        );
        let h = std::thread::spawn(move || {
            let (mut sock, _) = listener.accept().unwrap();
            let _ = sock.set_read_timeout(Some(Duration::from_secs(5)));
            let mut buf: Vec<u8> = Vec::new();
            let mut want: Option<usize> = None;
            let mut tmp = [0u8; 2048];
            loop {
                match sock.read(&mut tmp) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        buf.extend_from_slice(&tmp[..n]);
                        if want.is_none() {
                            if let Some(pos) = find(&buf, b"\r\n\r\n") {
                                let head = String::from_utf8_lossy(&buf[..pos]).to_lowercase();
                                let clen = head
                                    .lines()
                                    .find_map(|l| l.strip_prefix("content-length:"))
                                    .and_then(|v| v.trim().parse::<usize>().ok())
                                    .unwrap_or(0);
                                want = Some(pos + 4 + clen);
                            }
                        }
                        if let Some(w) = want {
                            if buf.len() >= w {
                                break;
                            }
                        }
                    }
                }
            }
            let _ = sock.write_all(resp.as_bytes());
            let _ = sock.flush();
            String::from_utf8_lossy(&buf).to_string()
        });
        (
            format!("http://127.0.0.1:{port}/hook?token=SECRET-TOKEN-123"),
            h,
        )
    }

    fn cfg_for(url: &str, kind: &str) -> NotifyCfg {
        NotifyCfg {
            enabled: true,
            url: url.to_string(),
            kind: kind.to_string(),
            ..NotifyCfg::default()
        }
    }

    #[test]
    fn send_posts_feishu_payload_and_accepts_2xx() {
        let (url, h) = stub("200 OK", r#"{"code":0,"msg":"success"}"#);
        let cfg = cfg_for(&url, "feishu");
        assert_eq!(send(&cfg, "FlowLens 告警", "任务 t_1 失败"), Ok(()));
        let req = h.join().unwrap();
        let (head, body) = req.split_once("\r\n\r\n").expect("请求应含头部与正文");
        assert!(
            head.starts_with("POST /hook?token=SECRET-TOKEN-123 HTTP/1.1"),
            "{head}"
        );
        let v: Value = serde_json::from_str(body).unwrap();
        assert_eq!(v["msg_type"], "text");
        assert_eq!(v["content"]["text"], "FlowLens 告警\n任务 t_1 失败");
    }

    #[test]
    fn send_posts_dingtalk_and_generic_shapes() {
        // 钉钉
        let (url, h) = stub("200 OK", r#"{"errcode":0,"errmsg":"ok"}"#);
        assert_eq!(send(&cfg_for(&url, "dingtalk"), "T", "X"), Ok(()));
        let req = h.join().unwrap();
        let body = &req[req.find("\r\n\r\n").unwrap() + 4..];
        let v: Value = serde_json::from_str(body).unwrap();
        assert_eq!(v["msgtype"], "text");
        assert_eq!(v["text"]["content"], "T\nX");

        // 通用 JSON：任何 2xx 都算成功（不解析响应体）
        let (url, h) = stub("204 No Content", "");
        assert_eq!(send(&cfg_for(&url, "generic"), "T", "X"), Ok(()));
        let req = h.join().unwrap();
        let body = &req[req.find("\r\n\r\n").unwrap() + 4..];
        let v: Value = serde_json::from_str(body).unwrap();
        assert_eq!(v, json!({"title": "T", "text": "X"}));
    }

    #[test]
    fn send_non_2xx_reports_status_code_without_url() {
        let (url, h) = stub("500 Internal Server Error", "boom");
        let err = send(&cfg_for(&url, "feishu"), "T", "X").unwrap_err();
        let _ = h.join();
        assert!(err.contains("HTTP 状态码 500"), "{err}");
        assert!(!err.contains("127.0.0.1"), "错误里不能有地址：{err}");
        assert!(
            !err.contains("SECRET-TOKEN-123"),
            "错误里不能有 token：{err}"
        );
        assert!(!err.contains("http"), "错误里不能有地址：{err}");

        let (url, h) = stub("403 Forbidden", "");
        let err = send(&cfg_for(&url, "generic"), "T", "X").unwrap_err();
        let _ = h.join();
        assert!(err.contains("HTTP 状态码 403"), "{err}");
        assert!(!err.contains("SECRET-TOKEN-123"));
    }

    #[test]
    fn send_200_with_business_error_is_reported_and_redacted() {
        // 飞书 token 无效：HTTP 200 但业务码非 0，必须当失败，且文案不回显地址
        let (url, h) = stub("200 OK", r#"{"code":19024,"msg":"Key Words Not Found"}"#);
        let err = send(&cfg_for(&url, "feishu"), "T", "X").unwrap_err();
        let _ = h.join();
        assert!(err.contains("19024"), "{err}");
        assert!(
            !err.contains("127.0.0.1") && !err.contains("SECRET-TOKEN-123"),
            "{err}"
        );

        // 万一服务端把 webhook 地址原样回显在业务错误里：错误文案仍必须把它抹掉
        let (url, h) = stub(
            "200 OK",
            r#"{"code":9499,"msg":"bad hook http://127.0.0.1/echo?token=SECRET-TOKEN-123"}"#,
        );
        let err = send(&cfg_for(&url, "feishu"), "T", "X").unwrap_err();
        let _ = h.join();
        assert!(err.contains("9499"), "{err}");
        assert!(
            !err.contains("127.0.0.1") && !err.contains("SECRET-TOKEN-123"),
            "回显地址也必须抹掉：{err}"
        );
    }

    #[test]
    fn send_rejects_bad_url_without_touching_network() {
        // 校验不过的地址不应发起任何请求（这里没有桩，若真去连会报连接错而不是校验错）
        for bad in ["", "  ", "ftp://x/y", "file:///etc/passwd"] {
            let err = send(&cfg_for(bad, "feishu"), "T", "X").unwrap_err();
            assert!(
                err.contains("webhook 地址"),
                "应是地址校验错误，实际：{err}"
            );
        }
    }
}
