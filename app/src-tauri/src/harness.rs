//! Harness 适配器：把不同模型 / 运行时归一成统一的 harness 标识。
//! 目前数据仍来自 Hermes 本地只读会话库；DeepSeek、Codex（OpenAI）与本地模型
//! 各自通过一个适配器识别模型名，前端据此显示统一标签，后续接外部 harness
//! 数据源时复用同一 trait。
use crate::model::LiveSession;
use crate::settings::{self, HarnessCfg};

pub struct HarnessInfo {
    pub id: &'static str,
    pub label: &'static str,
    pub provider: &'static str,
}

pub trait HarnessAdapter: Send + Sync {
    fn id(&self) -> &'static str;
    fn label(&self) -> &'static str;
    fn provider(&self) -> &'static str;
    fn matches(&self, model: &str) -> bool;
}

struct LocalAdapter;
impl HarnessAdapter for LocalAdapter {
    fn id(&self) -> &'static str {
        "local"
    }
    fn label(&self) -> &'static str {
        "本地模型"
    }
    fn provider(&self) -> &'static str {
        "本地推理"
    }
    fn matches(&self, model: &str) -> bool {
        let m = model.to_lowercase();
        m.contains("magnitude-local")
            || m.contains("lmstudio")
            || m.contains("ollama")
            || m.contains(".gguf")
            || m.starts_with("qwen")
            || m.contains("/qwen")
    }
}

struct DeepSeekAdapter;
impl HarnessAdapter for DeepSeekAdapter {
    fn id(&self) -> &'static str {
        "deepseek"
    }
    fn label(&self) -> &'static str {
        "DeepSeek"
    }
    fn provider(&self) -> &'static str {
        "DeepSeek"
    }
    fn matches(&self, model: &str) -> bool {
        model.to_lowercase().contains("deepseek")
    }
}

struct CodexAdapter;
impl HarnessAdapter for CodexAdapter {
    fn id(&self) -> &'static str {
        "codex"
    }
    fn label(&self) -> &'static str {
        "Codex / OpenAI"
    }
    fn provider(&self) -> &'static str {
        "OpenAI"
    }
    fn matches(&self, model: &str) -> bool {
        let m = model.to_lowercase();
        m.contains("codex")
            || m.contains("openai")
            || m.contains("gpt-")
            || m.starts_with("gpt")
            || m.starts_with("o1")
            || m.starts_with("o3")
            || m.starts_with("o4")
    }
}

struct HermesAdapter;
impl HarnessAdapter for HermesAdapter {
    fn id(&self) -> &'static str {
        "hermes"
    }
    fn label(&self) -> &'static str {
        "Hermes"
    }
    fn provider(&self) -> &'static str {
        "Hermes"
    }
    fn matches(&self, _model: &str) -> bool {
        true
    }
}

/// 顺序敏感：本地模型（Qwen 等）优先，其次 DeepSeek、Codex，最后 Hermes 兜底。
pub fn adapters() -> Vec<Box<dyn HarnessAdapter>> {
    vec![
        Box::new(LocalAdapter),
        Box::new(DeepSeekAdapter),
        Box::new(CodexAdapter),
        Box::new(HermesAdapter),
    ]
}

/// 是否本地模型（设置页统计与适配器共用同一口径）。
pub fn is_local_model(model: &str) -> bool {
    LocalAdapter.matches(model)
}

/// 是否 Codex / OpenAI 模型。
pub fn is_codex_model(model: &str) -> bool {
    CodexAdapter.matches(model)
}

/// 默认配置下的分类（等价于 Codex / DeepSeek / 本地模型全开）。
pub fn classify(model: &str) -> HarnessInfo {
    classify_with(model, &HarnessCfg::default())
}

/// 按设置里的 Harness 开关与关键词分类：
/// 本地模型 → DeepSeek（关键词可配）→ Codex/OpenAI → Hermes 兜底；
/// 某适配器被关掉时跳过它（该模型退回 Hermes 通用标签）。
pub fn classify_with(model: &str, cfg: &HarnessCfg) -> HarnessInfo {
    let list = adapters();
    let kws = settings::keywords(cfg);
    for a in list {
        let enabled = match a.id() {
            "local" => cfg.local_enabled,
            "deepseek" => cfg.deepseek_enabled,
            "codex" => cfg.codex_enabled,
            _ => true,
        };
        if !enabled {
            continue;
        }
        let hit = if a.id() == "deepseek" {
            let m = model.to_lowercase();
            kws.iter().any(|k| m.contains(k))
        } else {
            a.matches(model)
        };
        if hit {
            return HarnessInfo {
                id: a.id(),
                label: a.label(),
                provider: a.provider(),
            };
        }
    }
    HarnessInfo {
        id: "hermes",
        label: "Hermes",
        provider: "Hermes",
    }
}

/// 读取当前保存的设置并给活动会话补 harness 字段。
pub fn tag_session(s: LiveSession) -> LiveSession {
    tag_session_with(s, &settings::load().harness)
}

/// 用显式配置打标签（测试 / 批量调用时避免重复读配置）。
pub fn tag_session_with(mut s: LiveSession, cfg: &HarnessCfg) -> LiveSession {
    let info = classify_with(&s.model, cfg);
    s.harness = info.id.to_string();
    s.harness_label = info.label.to_string();
    s.provider = info.provider.to_string();
    s
}

impl LiveSession {
    /// 构造后补 harness 字段（远程接口构造 LiveSession 时复用）。
    pub fn with_harness(self) -> Self {
        tag_session(self)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classify_known_harnesses() {
        let d = classify("deepseek-flash");
        assert_eq!((d.id, d.label), ("deepseek", "DeepSeek"));
        let c = classify("gpt-5.2-codex");
        assert_eq!((c.id, c.provider), ("codex", "OpenAI"));
        let c2 = classify("openai/GPT-5");
        assert_eq!(c2.id, "codex");
        let l = classify("magnitude-local/hf:unsloth/Qwen4-35B-A3B-GGUF/UD-Q8_K_XL");
        assert_eq!((l.id, l.label), ("local", "本地模型"));
        let l2 = classify("qwen4:35b-a3b");
        assert_eq!(l2.id, "local");
        let h = classify("some-unknown-model");
        assert_eq!((h.id, h.label), ("hermes", "Hermes"));
        let e = classify("");
        assert_eq!(e.id, "hermes");
    }

    #[test]
    fn adapters_order_prefers_local_before_generic() {
        let ids: Vec<&str> = adapters().iter().map(|a| a.id()).collect();
        assert_eq!(ids, vec!["local", "deepseek", "codex", "hermes"]);
    }

    #[test]
    fn tag_session_fills_fields() {
        let s = LiveSession {
            profile: "p".into(),
            session_id: "s".into(),
            title: "t".into(),
            source: "local".into(),
            model: "deepseek-flash".into(),
            state: "running".into(),
            detail: "d".into(),
            started_at: 0,
            activity_at: 0,
            task_id: None,
            harness: String::new(),
            harness_label: String::new(),
            provider: String::new(),
        };
        let t = tag_session(s);
        assert_eq!(t.harness, "deepseek");
        assert_eq!(t.harness_label, "DeepSeek");
        assert_eq!(t.provider, "DeepSeek");
    }
}
