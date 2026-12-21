//! 自然语言建卡：把用户的一句话交给本机 Hermes Agent（`hermes -z … -t kanban`），
//! 由 Agent 理解后用它的 kanban 工具创建任务；结果再跑 `hermes kanban show --json`
//! 核实任务真的存在，而不是只相信 Agent 自称成功。
//!
//! 和表单模式的 `task_create` 共用 `hermes_bin()`；参数全部 argv 传入、不经 shell。
//! 模型由用户在对话框里选（`-m <model> --provider <provider>`），默认模型来自本机 Hermes 配置。

use crate::task_create::{hermes_bin, valid_board, CreatedTask};
use serde::Serialize;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// Agent 可能要先加载本地模型（实测 47s+），给足 240 秒。
pub const AGENT_TIMEOUT: Duration = Duration::from_secs(240);
pub const INSTRUCTION_MAX: usize = 2000;
const SHOW_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AgentCreated {
    pub id: String,
    pub title: String,
    pub status: String,
    pub assignee: Option<String>,
    pub project_id: Option<String>,
    pub model: String,
    pub provider: String,
    pub elapsed_ms: u64,
    pub total_tokens: Option<u64>,
    pub cost_usd: Option<f64>,
    pub summary: String,
}

/// 拼给 Agent 的提示词：给出看板、可选负责人、可选项目与默认项目，要求只建一张卡并回 CREATED 行。
pub fn build_prompt(
    board: &str,
    instruction: &str,
    assignees: &[String],
    projects: &[(String, String, String)],
    default_assignee: Option<&str>,
    default_project: Option<&str>,
) -> String {
    let mut p = String::new();
    p.push_str("你是 FlowLens 的任务录入助手。把用户下面的一句话指令转成 kanban 任务卡，并用 kanban 工具创建它。\n\n");
    p.push_str(&format!("看板：{board}\n"));
    if assignees.is_empty() {
        p.push_str("可选负责人：（未知，用户没提就不传 assignee）\n");
    } else {
        p.push_str(&format!(
            "可选负责人（只能从里面选）：{}\n",
            assignees.join(", ")
        ));
    }
    if projects.is_empty() {
        p.push_str("可选项目：（无）\n");
    } else {
        p.push_str("可选项目（id / 标识 / 名称）：\n");
        for (id, slug, name) in projects {
            p.push_str(&format!("- {id} / {slug} / {name}\n"));
        }
    }
    match default_assignee.map(str::trim).filter(|s| !s.is_empty()) {
        Some(a) => p.push_str(&format!(
            "默认负责人（用户指令里没点名负责人时用它）：{a}\n"
        )),
        None => p.push_str("默认负责人：不指派\n"),
    }
    match default_project.map(str::trim).filter(|s| !s.is_empty()) {
        Some(d) => p.push_str(&format!("默认项目 id（用户指令里没点名项目时传它）：{d}\n")),
        None => p.push_str("默认项目：不关联项目\n"),
    }
    p.push_str(
        "规则：\n\
1. 只允许新建这一张任务卡（调用 kanban 的创建任务工具，board 传上述看板名）；不要修改、完成、删除、取消或评论任何已有任务。\n\
2. 标题简洁（不超过 60 字）；用户给了背景 / 验收标准就写进说明（body），没有就不写。\n\
3. 负责人：用户指令里点名了负责人（或某个角色）就用点名的那个，必须来自上面的可选负责人；\n\
   指令里没点名就用「默认负责人」；默认负责人是「不指派」，或者指令明确说不要指派 / 不指定负责人，就不传 assignee，不要自己编。\n\
4. 项目：用户指令里点名了某个项目就用那个项目的 id（必须来自上面的可选项目）；\n\
   指令里没点名就用「默认项目」id；默认项目是「不关联项目」，或者指令明确说「不关联 / 不挂项目」，就不传项目。\n\
5. 用户指令信息不足（完全没说做什么）就不要建卡。\n\
6. 成功后最后只输出一行：CREATED <任务id> | <标题>\n\
7. 失败或需要补充信息时只输出一行：FAILED <原因 / 需要补充什么>\n\n\
用户指令：\n\"\"\"\n",
    );
    p.push_str(instruction.trim());
    p.push_str("\n\"\"\"\n");
    p
}

/// `hermes -z <prompt> -t kanban --ignore-rules -m <model> --provider <provider> --usage-file <path>`
pub fn build_args(
    model: &str,
    provider: &str,
    prompt: &str,
    usage_file: &str,
) -> Result<Vec<String>, String> {
    let model = model.trim();
    let provider = provider.trim();
    if model.is_empty() || provider.is_empty() {
        return Err("请先选择模型".to_string());
    }
    for (what, v) in [("模型", model), ("provider", provider)] {
        if v.starts_with('-') || v.chars().any(|c| c.is_whitespace() || c.is_control()) {
            return Err(format!("{what} 名称不合法"));
        }
    }
    Ok(vec![
        "-z".to_string(),
        prompt.to_string(),
        "-t".to_string(),
        "kanban".to_string(),
        "--ignore-rules".to_string(),
        "-m".to_string(),
        model.to_string(),
        "--provider".to_string(),
        provider.to_string(),
        "--usage-file".to_string(),
        usage_file.to_string(),
    ])
}

/// 从 Agent 的回复里抠出任务 id（`t_` + 至少 6 位十六进制，前面不能紧挨字母数字）。
pub fn extract_task_id(out: &str) -> Option<String> {
    let b = out.as_bytes();
    let mut i = 0usize;
    while i + 8 <= b.len() {
        if b[i] == b't'
            && b[i + 1] == b'_'
            && (i == 0 || !(b[i - 1].is_ascii_alphanumeric() || b[i - 1] == b'_'))
        {
            let mut j = i + 2;
            while j < b.len() && b[j].is_ascii_hexdigit() {
                j += 1;
            }
            if j - (i + 2) >= 6 {
                return Some(out[i..j].to_string());
            }
        }
        i += 1;
    }
    None
}

fn usage_path() -> PathBuf {
    let t = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    std::env::temp_dir().join(format!(
        "flowlens-agent-usage-{}-{t}.json",
        std::process::id()
    ))
}

/// 等子进程结束，超时就杀掉；返回 (是否成功, stdout, stderr, 是否超时)。
/// （`ai_brief` 的周报问答复用同一套等待 / 超时逻辑，所以是 `pub(crate)`。）
pub(crate) fn wait_child(
    mut child: std::process::Child,
    timeout: Duration,
) -> Result<(bool, String, String, bool), String> {
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {
                if start.elapsed() > timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Ok((false, String::new(), String::new(), true));
                }
                std::thread::sleep(Duration::from_millis(40));
            }
            Err(e) => return Err(format!("等待子进程失败：{e}")),
        }
    }
    let out = child
        .wait_with_output()
        .map_err(|e| format!("读取子进程输出失败：{e}"))?;
    Ok((
        out.status.success(),
        String::from_utf8_lossy(&out.stdout).to_string(),
        String::from_utf8_lossy(&out.stderr).to_string(),
        false,
    ))
}

fn first_json_object(s: &str) -> Option<&str> {
    let a = s.find('{')?;
    let b = s.rfind('}')?;
    if b >= a {
        Some(&s[a..=b])
    } else {
        None
    }
}

/// 跑 `hermes kanban --board <board> show --json <id>` 核实任务存在，取真实字段。
fn verify_task(board: &str, id: &str) -> Result<CreatedTask, String> {
    let bin = hermes_bin();
    let child = Command::new(&bin)
        .args(["kanban", "--board", board, "show", "--json", id])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("无法启动 Hermes 核实任务：{e}"))?;
    let (ok, stdout, stderr, timed) = wait_child(child, SHOW_TIMEOUT)?;
    if timed {
        return Err("核实任务超时".to_string());
    }
    if !ok {
        return Err(format!(
            "Agent 声称建了 {id}，但 Hermes 查不到这张卡：{}",
            stderr.trim().chars().take(200).collect::<String>()
        ));
    }
    let j = first_json_object(&stdout).ok_or_else(|| "核实任务：返回不是 JSON".to_string())?;
    let v: serde_json::Value =
        serde_json::from_str(j).map_err(|e| format!("核实任务：JSON 解析失败：{e}"))?;
    let t = v.get("task").unwrap_or(&v);
    Ok(CreatedTask {
        id: t
            .get("id")
            .and_then(|x| x.as_str())
            .unwrap_or(id)
            .to_string(),
        title: t
            .get("title")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string(),
        status: t
            .get("status")
            .and_then(|x| x.as_str())
            .unwrap_or("ready")
            .to_string(),
        assignee: t.get("assignee").and_then(|x| x.as_str()).map(String::from),
        project_id: t
            .get("project_id")
            .and_then(|x| x.as_str())
            .map(String::from),
    })
}

fn read_usage(path: &std::path::Path) -> (Option<u64>, Option<f64>) {
    let Ok(s) = std::fs::read_to_string(path) else {
        return (None, None);
    };
    let Ok(v) = serde_json::from_str::<serde_json::Value>(&s) else {
        return (None, None);
    };
    (
        v.get("total_tokens").and_then(|x| x.as_u64()),
        v.get("estimated_cost_usd").and_then(|x| x.as_f64()),
    )
}

/// 自然语言建卡主流程（阻塞，调用方放到后台线程）。
#[allow(clippy::too_many_arguments)]
fn run_inner(
    board: &str,
    instruction: &str,
    model: &str,
    provider: &str,
    assignees: &[String],
    projects: &[(String, String, String)],
    default_assignee: Option<&str>,
    default_project: Option<&str>,
) -> Result<AgentCreated, String> {
    if !valid_board(board) {
        return Err("看板名称不合法".to_string());
    }
    let instruction = instruction.trim();
    if instruction.is_empty() {
        return Err("指令不能为空".to_string());
    }
    if instruction.chars().count() > INSTRUCTION_MAX {
        return Err(format!("指令太长（最多 {INSTRUCTION_MAX} 字）"));
    }
    let prompt = build_prompt(
        board,
        instruction,
        assignees,
        projects,
        default_assignee,
        default_project,
    );
    let usage_file = usage_path();
    let args = build_args(model, provider, &prompt, &usage_file.to_string_lossy())?;
    let bin = hermes_bin();
    let start = Instant::now();
    let mut cmd = Command::new(&bin);
    cmd.args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(h) = std::env::var_os("HOME") {
        cmd.current_dir(h);
    }
    let child = cmd
        .spawn()
        .map_err(|e| format!("无法启动 Hermes Agent（{}）：{e}", bin.display()))?;
    let (ok, stdout, stderr, timed) = wait_child(child, AGENT_TIMEOUT)?;
    let elapsed_ms = start.elapsed().as_millis() as u64;
    let (tokens, cost) = read_usage(&usage_file);
    let _ = std::fs::remove_file(&usage_file);
    if timed {
        return Err(format!(
            "Hermes Agent 超时（{} 秒未返回）；本地模型首次调用较慢，可换更快的模型重试",
            AGENT_TIMEOUT.as_secs()
        ));
    }
    if !ok {
        let detail = if stderr.trim().is_empty() {
            stdout.trim()
        } else {
            stderr.trim()
        };
        return Err(format!(
            "Hermes Agent 执行失败：{}",
            detail.chars().take(400).collect::<String>()
        ));
    }
    let summary = stdout.trim().chars().take(300).collect::<String>();
    let id = match extract_task_id(&stdout) {
        Some(id) => id,
        None => {
            let line = stdout
                .lines()
                .rev()
                .find(|l| !l.trim().is_empty())
                .unwrap_or("")
                .trim();
            let why = if line.to_ascii_uppercase().starts_with("FAILED") {
                line.trim_start_matches(|c: char| c.is_ascii_alphabetic())
                    .trim_start_matches(|c: char| c == ':' || c == '：')
                    .trim()
                    .to_string()
            } else {
                line.chars().take(300).collect::<String>()
            };
            return Err(format!(
                "Hermes Agent 没有创建任务：{}",
                if why.is_empty() {
                    "（无回复）".to_string()
                } else {
                    why
                }
            ));
        }
    };
    let t = verify_task(board, &id)?;
    Ok(AgentCreated {
        id: t.id,
        title: t.title,
        status: t.status,
        assignee: t.assignee,
        project_id: t.project_id,
        model: model.trim().to_string(),
        provider: provider.trim().to_string(),
        elapsed_ms,
        total_tokens: tokens,
        cost_usd: cost,
        summary,
    })
}

/// 自然语言建卡（含操作审计留痕，FlowLens-50）。
#[allow(clippy::too_many_arguments)]
pub fn run(
    board: &str,
    instruction: &str,
    model: &str,
    provider: &str,
    assignees: &[String],
    projects: &[(String, String, String)],
    default_assignee: Option<&str>,
    default_project: Option<&str>,
) -> Result<AgentCreated, String> {
    let r = run_inner(
        board,
        instruction,
        model,
        provider,
        assignees,
        projects,
        default_assignee,
        default_project,
    );
    let note = match &r {
        Ok(c) => format!("模型 {model} · {}", c.title),
        Err(e) => e.clone(),
    };
    crate::audit::record("agent_create", board, r.is_ok(), &note);
    r
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prompt_contains_context_and_rules() {
        let p = build_prompt(
            "dev",
            "给 manong 建个任务：修登录页，P1",
            &["laoliu".into(), "manong".into()],
            &[("p_1".into(), "cloudpivot".into(), "云枢 CloudPivot".into())],
            Some("manong"),
            Some("p_1"),
        );
        assert!(p.contains("看板：dev"));
        assert!(p.contains("laoliu, manong"));
        assert!(p.contains("- p_1 / cloudpivot / 云枢 CloudPivot"));
        assert!(p.contains("默认负责人（用户指令里没点名负责人时用它）：manong"));
        assert!(p.contains("默认项目 id（用户指令里没点名项目时传它）：p_1"));
        assert!(p.contains("CREATED <任务id>"));
        assert!(p.contains("不要修改、完成、删除"));
        assert!(p.contains("给 manong 建个任务：修登录页，P1"));
        let p2 = build_prompt("dev", "随便", &[], &[], None, None);
        assert!(p2.contains("默认负责人：不指派"));
        assert!(p2.contains("默认项目：不关联项目"));
        assert!(p2.contains("指令里点名了负责人") && p2.contains("指令里没点名就用「默认项目」"));
    }

    #[test]
    fn args_shape_and_validation() {
        let a = build_args("deepseek-chat", "deepseek", "PROMPT", "/tmp/u.json").unwrap();
        assert_eq!(
            a,
            vec![
                "-z",
                "PROMPT",
                "-t",
                "kanban",
                "--ignore-rules",
                "-m",
                "deepseek-chat",
                "--provider",
                "deepseek",
                "--usage-file",
                "/tmp/u.json"
            ]
        );
        let a = build_args("magnitude-local/hf:x/y.gguf", "custom:magnitude", "p", "u").unwrap();
        assert!(a.contains(&"custom:magnitude".to_string()));
        assert!(build_args("", "deepseek", "p", "u").is_err());
        assert!(build_args("-rf", "deepseek", "p", "u").is_err());
        assert!(build_args("x y", "deepseek", "p", "u").is_err());
        assert!(build_args("m", "--provider", "p", "u").is_err());
    }

    #[test]
    fn extract_ids() {
        assert_eq!(
            extract_task_id("CREATED t_e935e9da | 修一下登录页").as_deref(),
            Some("t_e935e9da")
        );
        assert_eq!(
            extract_task_id("好了：任务 t_0123abcd 已创建").as_deref(),
            Some("t_0123abcd")
        );
        assert_eq!(
            extract_task_id("CREATED t_abcdef1 | x").as_deref(),
            Some("t_abcdef1")
        );
        assert_eq!(extract_task_id("FAILED 需要补充：要建什么任务"), None);
        assert_eq!(extract_task_id("任务 t_xxx 占位"), None);
        assert_eq!(extract_task_id("task t_abc"), None);
        assert_eq!(extract_task_id("at_1234567"), None);
    }
}
