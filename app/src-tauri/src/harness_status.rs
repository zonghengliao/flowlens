//! Harness 适配器状态探测：给设置页用（只读，不改任何数据）。
//!
//! - Codex：看会话目录是否存在、有多少 JSONL rollout、最近活跃时间；
//! - DeepSeek / 本地模型 / Hermes：统计本机 Hermes 各 profile 的 state.db
//!   里模型名命中的会话数与最近活跃时间。

use crate::codex;
use crate::harness;
use crate::hermes::{hermes_home, open_ro};
use crate::settings::{self, HarnessCfg};
use serde::Serialize;
use std::time::{SystemTime, UNIX_EPOCH};

fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AdapterStatus {
    pub id: String,
    pub label: String,
    pub provider: String,
    pub enabled: bool,
    pub ok: bool,
    /// 一句状态：例如「已启用 · 检出 14 个会话文件 · 最近活跃 3 天前」
    pub detail: String,
    /// 数据源位置（只读）
    pub path: String,
    pub count: i64,
    pub last_at: i64,
    pub last_rel: String,
    /// 识别规则说明
    pub rules: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct HarnessStatus {
    pub adapters: Vec<AdapterStatus>,
    pub generated_at: i64,
    pub profiles_scanned: i64,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct HarnessView {
    pub cfg: HarnessCfg,
    pub status: HarnessStatus,
}

struct HermesStats {
    profiles: i64,
    total: i64,
    deepseek: i64,
    local: i64,
    last_deepseek: i64,
    last_local: i64,
    last_any: i64,
}

fn scan_hermes_stats(cfg: &HarnessCfg) -> HermesStats {
    let kws = settings::keywords(cfg);
    let mut st = HermesStats {
        profiles: 0,
        total: 0,
        deepseek: 0,
        local: 0,
        last_deepseek: 0,
        last_local: 0,
        last_any: 0,
    };
    let pdir = hermes_home().join("profiles");
    let Ok(rd) = std::fs::read_dir(&pdir) else {
        return st;
    };
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        let db = e.path().join("state.db");
        if name.starts_with('.') || !db.exists() {
            continue;
        }
        let Ok(con) = open_ro(&db) else { continue };
        st.profiles += 1;
        // last_activity_at 在老库里可能没有：降级到 started_at
        let sql = "SELECT coalesce(model,''), coalesce(cast(last_activity_at as integer), \
                   coalesce(cast(started_at as integer),0)) FROM sessions";
        let rows: Vec<(String, i64)> = con
            .prepare(sql)
            .and_then(|mut s| {
                s.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))
                    .map(|it| it.flatten().collect())
            })
            .unwrap_or_else(|_| {
                con.prepare("SELECT coalesce(model,''), coalesce(cast(started_at as integer),0) FROM sessions")
                    .and_then(|mut s| {
                        s.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))
                            .map(|it| it.flatten().collect())
                    })
                    .unwrap_or_default()
            });
        for (model, ts) in rows {
            st.total += 1;
            if ts > st.last_any {
                st.last_any = ts;
            }
            let m = model.to_lowercase();
            if kws.iter().any(|k| m.contains(k)) {
                st.deepseek += 1;
                if ts > st.last_deepseek {
                    st.last_deepseek = ts;
                }
            }
            if harness::is_local_model(&model) {
                st.local += 1;
                if ts > st.last_local {
                    st.last_local = ts;
                }
            }
        }
    }
    st
}

/// 按给定配置生成适配器状态列表（顺序固定：Codex、DeepSeek、本地模型、Hermes）。
pub fn status(cfg: &HarnessCfg, now: i64) -> HarnessStatus {
    let hs = scan_hermes_stats(cfg);
    let mut adapters = Vec::new();

    // 1) Codex：真实外部数据源（会话文件目录）
    let cdir = codex::sessions_dir(cfg);
    let (c_count, c_last) = codex::dir_stats(&cdir);
    let c_exists = cdir.is_dir();
    let c_rel = codex::rel_ago(c_last, now);
    let c_detail = if !cfg.codex_enabled {
        "未启用 · 不扫描 Codex 会话".to_string()
    } else if !c_exists {
        format!("目录不存在：{}", cdir.display())
    } else if c_count == 0 {
        "目录存在，但还没有会话文件".to_string()
    } else {
        format!("已启用 · 检出 {c_count} 个会话文件 · 最近活跃 {c_rel}")
    };
    adapters.push(AdapterStatus {
        id: "codex".into(),
        label: "Codex / OpenAI".into(),
        provider: "OpenAI".into(),
        enabled: cfg.codex_enabled,
        ok: c_exists,
        detail: c_detail,
        path: cdir.display().to_string(),
        count: c_count,
        last_at: c_last,
        last_rel: c_rel,
        rules: "数据源：Codex CLI / 桌面端会话目录（只读）；进行中 / 报错会话并入「活动会话」。"
            .into(),
    });

    // 2) DeepSeek：Hermes 会话库里模型名命中关键词
    let kws = settings::keywords(cfg);
    let d_rel = codex::rel_ago(hs.last_deepseek, now);
    let d_detail = if !cfg.deepseek_enabled {
        "未启用 · 不识别 DeepSeek 模型".to_string()
    } else if hs.profiles == 0 {
        "未找到本机 Hermes 会话库".to_string()
    } else if hs.deepseek == 0 {
        format!("已启用 · 暂无命中会话（关键词：{}）", kws.join(" / "))
    } else {
        format!("已启用 · 命中 {} 个会话 · 最近活跃 {}", hs.deepseek, d_rel)
    };
    adapters.push(AdapterStatus {
        id: "deepseek".into(),
        label: "DeepSeek".into(),
        provider: "DeepSeek".into(),
        enabled: cfg.deepseek_enabled,
        ok: hs.profiles > 0,
        detail: d_detail,
        path: format!(
            "{}（{} 个 profile 的 state.db）",
            hermes_home().join("profiles").display(),
            hs.profiles
        ),
        count: hs.deepseek,
        last_at: hs.last_deepseek,
        last_rel: d_rel,
        rules: format!(
            "数据源：本机 Hermes 会话库（只读）；模型名包含关键词（当前：{}）。",
            if kws.is_empty() {
                "—".into()
            } else {
                kws.join(" / ")
            }
        ),
    });

    // 3) 本地模型
    let l_rel = codex::rel_ago(hs.last_local, now);
    let l_detail = if !cfg.local_enabled {
        "未启用 · 不识别本地模型".to_string()
    } else if hs.profiles == 0 {
        "未找到本机 Hermes 会话库".to_string()
    } else if hs.local == 0 {
        "已启用 · 暂无命中会话".to_string()
    } else {
        format!("已启用 · 命中 {} 个会话 · 最近活跃 {}", hs.local, l_rel)
    };
    adapters.push(AdapterStatus {
        id: "local".into(),
        label: "本地模型".into(),
        provider: "本地推理".into(),
        enabled: cfg.local_enabled,
        ok: hs.profiles > 0,
        detail: l_detail,
        path: format!(
            "{}（{} 个 profile 的 state.db）",
            hermes_home().join("profiles").display(),
            hs.profiles
        ),
        count: hs.local,
        last_at: hs.last_local,
        last_rel: l_rel,
        rules: "模型名匹配 magnitude-local / lmstudio / ollama / .gguf / qwen*。".into(),
    });

    // 4) Hermes 兜底
    let a_rel = codex::rel_ago(hs.last_any, now);
    adapters.push(AdapterStatus {
        id: "hermes".into(),
        label: "Hermes".into(),
        provider: "Hermes".into(),
        enabled: true,
        ok: hs.profiles > 0,
        detail: format!(
            "兜底标签 · 已扫描 {} 个 profile · 共 {} 个会话 · 最近活跃 {}",
            hs.profiles, hs.total, a_rel
        ),
        path: hermes_home().join("profiles").display().to_string(),
        count: hs.total,
        last_at: hs.last_any,
        last_rel: a_rel,
        rules: "未命中以上适配器的模型统一显示为 Hermes。".into(),
    });

    HarnessStatus {
        adapters,
        generated_at: now,
        profiles_scanned: hs.profiles,
    }
}

/// 当前保存配置 + 探测结果。
pub fn view(cfg: &HarnessCfg) -> HarnessView {
    let now = now_secs();
    HarnessView {
        cfg: cfg.clone(),
        status: status(cfg, now),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_lists_four_adapters_in_order() {
        let cfg = HarnessCfg::default();
        let st = status(&cfg, 1_800_000_000);
        let ids: Vec<&str> = st.adapters.iter().map(|a| a.id.as_str()).collect();
        assert_eq!(ids, vec!["codex", "deepseek", "local", "hermes"]);
        // 关掉 DeepSeek 后它的 enabled 变 false，规则说明保留关键词
        let off = HarnessCfg {
            deepseek_enabled: false,
            ..HarnessCfg::default()
        };
        let st2 = status(&off, 1_800_000_000);
        let ds = st2.adapters.iter().find(|a| a.id == "deepseek").unwrap();
        assert!(!ds.enabled && ds.detail.contains("未启用"));
    }

    #[test]
    fn codex_dir_missing_is_reported_not_panicking() {
        let cfg = HarnessCfg {
            codex_dir: "/definitely/not/here/xyz".into(),
            ..HarnessCfg::default()
        };
        let st = status(&cfg, 1_800_000_000);
        let c = st.adapters.iter().find(|a| a.id == "codex").unwrap();
        assert!(!c.ok);
        assert!(c.detail.contains("目录不存在"));
    }
}
