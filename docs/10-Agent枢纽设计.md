# 10 · Agent 页「Hermes 枢纽 + 外部 Harness 工人」设计

> 状态：设计稿（2026-12-27），未开工。依据 `docs/08` 指挥中心设计（Agent = 架构 / 会话 两页签）与 2026-12-27 本机实测。

## 1. 问题与目标

现状（实测）：

- Agent 页「架构」只画 `~/.hermes/profiles/*` 下的 **25 个 profile**（`app/src/agents.js` `overview()`）：`laoliu` 根 → 开发 / 股票 / 写作 / 独立 四栏，连线只有「根 → 团队面板」。
- 外部 harness 只在两处露头：① 活动会话里 codex 扫描器的 running / error 会话（`codex.rs`）；② 设置 → Harness 的三个开关（Codex 目录 / DeepSeek 关键词 / 本地模型）。
- 本机 codex 实况：`~/.codex/sessions` 近 14 天 **58 个 rollout**，每条 `session_meta` 带 `session_id / timestamp / cwd / model_provider(deepseek|magnitude) / source(exec|vscode) / cli_version`；Hermes 侧**没有**「派给 codex」的记录，也没有派发机制（只能通过 terminal 工具执行 `codex exec`）。

因此缺三样东西：① 外部 harness 作为「工人」的实体模型；② 派发关系（边）的真实来源；③ 派发动作本身。目标是让 Agent 页体现：**Hermes 是指挥骨架（研判 / 拆解 / 派发 / 审核），外部 harness 是可被调用的执行工人**，且只显示有证据的东西。

## 2. 概念模型（三层）

1. **指挥层（骨架，不变）**：`laoliu` → 团队总管（manong / jiucai / chief-writer）→ 角色。都是 Hermes profile，负责研判、拆卡、派发、审核。
2. **模型通道（lane）**：Hermes worker 跑在哪个模型（DeepSeek API / 本地 Magnitude Qwen4 / lmstudio / Magnitude 代理）——这是 Agent 卡上的标签与颜色（现有 harness 标签），**不单独成为工人节点**。
3. **外部 Harness 工人（external harness）**：有自己会话、上下文、执行循环的独立运行时——本机现实存在的是 **Codex CLI**（58 个会话，模型可走 deepseek 或 magnitude）；未来可加 Claude Code / OpenClaw / Codex 桌面端，按适配器接入。工人节点 = 「一个可被派活的运行时 + 它的会话池」。
4. **派发边**：指挥层 Hermes → 外部 harness。任务级（kanban 卡：谁派、派给谁、结果）或会话级（Hermes 会话 → Codex 会话）。

## 3. Agent 页改版（架构页签）

- 上半：现有指挥层树（root + 四栏）原样保留，零删除。
- 下半新增「**外部 Harness 工人**」区（横向卡片带，随窗口自适应，仍在同一滚动容器内）：
  - 每个 harness 一张卡：名称、接入方式（CLI / 本地服务）、状态（已接入 / 未安装 / 已关闭）、版本（如 `codex-cli 0.180.0`）、默认模型、会话目录、近 7 天会话数与运行中数。
  - 卡片内列最近会话（最多 3 条，运行中置顶）：标题、`model_provider`、`cwd` 尾目录、相对时间、状态（运行中 / 报错 / 已结束）。点击进入会话页签看全部。
  - 未接通的 harness（设置里关掉或二进制不在）显示灰态，不伪造会话。
- 连线：无派发证据时只画静态虚线「指挥层 → harness 池」；当某 harness 有运行中或被派发的会话时连线点亮并带流动光点（复用 `drawAgentLinks` 的 `.ag-link.hot` 样式）。
- 徽标：会话若关联到 Hermes 发起者，显示「由 laoliu 派发」；无证据不显示。
- 远程模式：继续隐藏 Agent 页（沿用 `docs/08` 口径）。

## 4. 派发关系怎么来（只读原则下的三个来源）

**P0 · 证据关联（零改动 Hermes，只读）**

Hermes 派给 codex 的唯一现成通道是 terminal 工具执行 `codex exec …`。链路：

1. 扫描 7 天内各 profile `state.db` 的 `messages.tool_calls`，找 `terminal` 调用命令命中 `codex` 的条目 →（profile, ts, command）。
2. 从命令解析 cwd（`cd <dir> && codex …` 或命令里显式工作目录），读 codex rollout 的 `session_meta.timestamp` 与 `cwd`。
3. 匹配条件：`|ts_hermes − ts_codex| ≤ 300s` 且 cwd 相等（或 codex cwd 是命令 cwd 的子目录）→ 派发边 `{from: profile, to: codex session, via: 'terminal', confidence: 'inferred'}`。
4. 匹配不到就不画边，UI 标「关联·推断」。

实测可用：本机存在 `cd …/profiles/laoliu/cache/scratch && codex exec …` 的调用记录与对应 rollout（12-25 02:51 / 02:58 / 02:59），cwd 与时间可对齐。

**P1 · 派发日志契约（推荐，同样只读）**

在 Hermes 侧加一个薄封装（skill / CLI 包装 `harness-dispatch`）：派给 codex 时写一条 `~/.hermes/dispatch-log.jsonl`：

```json
{"ts":1735200000,"from":"laoliu","to":"codex","taskId":"t_xxx","sessionId":"01a2…","cwd":"…","why":"代码执行·本地模型"}
```

FlowLens 只读这个日志 → 精确边 + 可显示任务号 / 耗时 / 结果，并可按任务回溯。这是真正把「按需分配给其他 harness」变成可验证动作的最小改造，改动在 Hermes 侧，不碰 FlowLens 只读定位。

**P2 · Hermes 异步委托**：`async_delegations` 表（当前为空）有派发元数据时并入边。

## 5. 接口与实现落点

- `agents_overview` 扩字段 `harnesses: Vec<HarnessInfo>`：
  `{ id, label, kind: "external", state: "ready"|"missing"|"disabled", version, modelProvider, sessionsDir, sessionCount, runningCount, sessions: [{id,title,model,cwd,startedAt,activityAt,state,detail,dispatchedBy?}] }`
- `codex.rs`：现有扫描只收 running / error；新增 `recent_sessions(cfg, hours, limit)` 返回近 7 天会话（含已结束），复用 `session_meta` 解析；状态判定沿用原逻辑。
- 新模块 `dispatch_link.rs`：`find_dispatch_edges(profiles, codex_sessions)` 纯函数（输入 tool_call 列表 + session_meta 列表，输出边），fixture 单测；不碰真实库。
- 前端：`main.js` 的 `renderAgentStage` 在团队栏后追加 `harnessHtml`；`agentStageSig` 纳入 harness 段；连线复用 `drawAgentLinks`；样式放 `pages.css`（`.ag-harness` / `.ag-hcard`）。
- 远程模式隐藏；所有数据只读，新增 DB 查询全部走 `open_ro`。

## 6. 分期

| 批 | 内容 | 验收 |
|---|---|---|
| 批 1 | 后端 harness 池数据 + Codex 近期会话 + Agent 页 harness 卡片（无连线） | 单测全绿；真机 Agent 页看到 Codex 卡与最近会话；只读校验 sha256 不变 |
| 批 2 | P0 证据关联边 + 「由 X 派发」徽标 + 活跃光点 | 有 `codex exec` 记录时出边并有标注；无记录无边；单测夹具覆盖命中/不命中/越界 |
| 批 3（可选） | P1 `dispatch-log.jsonl` 契约（Hermes 侧）+ 精确边 + 任务号 | 真机派一次 codex，FlowLens 显示任务号与耗时 |

## 7. 待拍板（建议已给）

1. **「外部 harness」只算有独立会话/运行时的（Codex 等）**，DeepSeek / 本地模型归为模型通道标签 —— 建议：是。
2. **派发边先上 P0 证据关联（标「推断」），再上 P1 派发日志** —— 建议：两批都做，P0 先行。
3. **FlowLens 暂不加「派给 Codex」写操作**（派发动作放 Hermes 侧，FlowLens 保持只读可视化） —— 建议：暂缓。
