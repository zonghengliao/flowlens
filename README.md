# FlowLens · 智能体任务流监控

[![CI](https://github.com/zonghengliao/flowlens/actions/workflows/ci.yml/badge.svg)](https://github.com/zonghengliao/flowlens/actions/workflows/ci.yml) · [English](README.en.md)

> 把 AI 智能体任务看板里一个项目的任务依赖画成流程图（首个数据源是 Hermes kanban，后续接 Codex / DeepSeek harness 等适配器）：**任务状态用颜色区分**；**正在执行的任务在卡片下方实时显示已执行 / 正在执行的命令与工作内容**，同样按完成情况着色。
> 桌面应用：macOS 先行，架构按 Windows / Linux 跨平台设计，计划开源。

---

## 当前状态

**Tauri 2 桌面应用可构建、可运行（2026-12-20）**：`app/` 是真正的桌面工程（Rust core 只读 SQLite + 原生 JS 前端），`pnpm tauri build` 产出 `FlowLens.app`（13.5 MiB）与 `.dmg`（5.4 MiB），启动即出图（dev 看板 · Demo Project 项目：23 节点 / 22 边，运行中任务 `t_demo`，执行流 133 条）。细节与实测见 `docs/05-工程落地记录.md`。

**同日新增（2026-12-20）**：① 主窗口「活动会话」面板——只显示**正在运行 / 报错**的会话（已完成不显示），点看板任务可定位节点；② 双形态：窗口形态 ↔ **灵动岛**（置顶悬浮、可拖到任意位置、靠近顶部自动居中吸附并避开 macOS 刘海；`flowlens --island` 可直接以灵动岛启动）。口径与验收见 `docs/06-活动会话与灵动岛.md`。

```bash
cd app
pnpm install            # 首装需 pnpm approve-builds 放行 esbuild（已写进 pnpm-workspace.yaml）
pnpm tauri dev          # 开发
pnpm tauri build        # 发布：.app + .dmg（产物在 src-tauri/target/release/bundle/）
```

> macOS 27 构建注意：release 必须 `strip = "none"`，且 Darwin 链接器走 `src-tauri/scripts/linkwrap.py`（绕开 ld-27200 的 Mach-O 字符串表对齐 bug），原因见 `docs/05` 第 5 节。

**UI 原型（保留）**：`prototype/index.html` —— 单文件可交互原型（与桌面端 1:1 同构，用于快速调视觉）：

```bash
cd prototype
python3 build_data.py    # 只读本机 kanban.db / projects.db / state.db → flow-data.json（快照，不入库）
python3 build_html.py    # 注入 template.html → index.html（不入库）
open index.html
```

> 原型生成的 `flow-data.json` / `index.html` 含本机真实任务数据，已在 `.gitignore` 中排除，不随仓库发布。

## 文档地图

| 文件 | 内容 |
|---|---|
| [`docs/00-事实核查.md`](docs/00-事实核查.md) | 动笔前真机实测：数据在哪、表结构、状态枚举、run→会话映射、Gateway API 实测结论 |
| [`docs/01-PRD.md`](docs/01-PRD.md) | 产品定义、用户场景、功能清单（P0/P1/P2）、明确不做的事、验收口径 |
| [`docs/02-技术设计.md`](docs/02-技术设计.md) | 技术选型（Tauri 2 + Rust + 原生 JS；实施后更正记录）、数据层、实时刷新、跨平台与开源设计、ADR |
| [`docs/03-视觉与交互规范.md`](docs/03-视觉与交互规范.md) | 流程图布局、节点卡解剖、状态下色 token、执行流条目规范、交互、无障碍 |
| [`docs/04-路线图与验收.md`](docs/04-路线图与验收.md) | M0–M4 里程碑、每档可验证验收项、风险清单、拆卡建议 |
| [`docs/05-工程落地记录.md`](docs/05-工程落地记录.md) | Tauri 2 工程实际结构、命令面、Rust 与原型数据对照、本机构建坑（macOS 27 ld）、实测记录 |
| [`docs/06-活动会话与灵动岛.md`](docs/06-活动会话与灵动岛.md) | 运行中/报错会话口径（`session_admissions`）、侧栏 UI、灵动岛窗口（拖动 / 顶部居中吸附 / 刘海避让）、验收清单 |
| [`docs/07-连接本地与远程-Hermes.md`](docs/07-连接本地与远程-Hermes.md) | 连接设置：本地只读直连 / 远程 Hermes HTTP API（Bearer 令牌、端点清单、口径差异） |

## 三句话说清

- **输入**：本机 Hermes 数据目录只读直读——`kanban/boards/<board>/kanban.db`（任务、依赖边、run、事件）+ 各 profile 的 `state.db`（worker 会话里的工具调用/工作说明）。默认不写任何 Hermes 数据；唯一例外是用户在流程页「＋ 新建任务」对话框里显式提交时：表单模式经本机 Hermes 官方 CLI（`hermes kanban create --created-by flowlens`）创建；自然语言模式交给本机 Hermes Agent（仅启用 kanban 工具集、禁止改动已有任务、`--ignore-rules`）理解并用 kanban 工具创建，选用的模型来自本机 Hermes 配置（DeepSeek 官方 / 本地 Magnitude 等）。
- **输出**：一张依赖拓扑流程图（节点=任务卡，边=父子依赖，含已完成任务）+ 运行中节点下挂的实时执行流（命令 / 改文件 / 工作说明，状态色区分执行中·成功·失败）。
- **边界**：只读监控为主；不派卡、不改状态、不做看板编辑器；只在流程页提供「新建任务」对话框（经本机 Hermes 创建，仅本地模式）。

## 与旧项目的关系

`hermes-workflow`（2026-12-10，基于 codex-pacer 的 Swift/SwiftUI 改造，macOS 单平台）是上一次尝试。本项目**重新立项**：目标改为跨平台可开源（Tauri 2 技术栈）、核心视图改为依赖拓扑流程图 + 执行流、数据接入从「纯 Gateway API」改为「只读 SQLite 为主」。`hermes-workflow/docs/00-底层事实核查.md` 中的 Gateway 认证结论仍然有效，本文档 `00-事实核查.md` 在 2026-12-20 重新实测并补上了「执行流从哪来」这块空白。

## 质量与测试

- `app/src-tauri/tests/probe_fixture.rs` 在临时目录里搭一棵脱敏的 Hermes 数据树（看板库 + projects.db + state.db），经 `FLOWLENS_HOME` 驱动 `flowlens-probe` 做端到端断言（流程拓扑、边界/孤儿节点、执行流、活动会话、指纹、只读不落盘）。不依赖本机任何真实数据。
- GitHub Actions：前端构建 + macOS / Ubuntu / Windows 三平台 `cargo test --release --locked` + `cargo fmt --check`。
- 安全口径见 [SECURITY.md](SECURITY.md)：只读、无遥测、令牌只落本机 600 权限文件。

## 参与贡献

见 [CONTRIBUTING.md](CONTRIBUTING.md)。核心红线：只读、不提交真实看板数据与任何令牌、不加遥测。

## 下一步

M0–M2 与 M3 主体已落地（见 `docs/04-路线图与验收.md` 的进度清单），并已加入缩略图导航、项目体检（关键路径 / 阻塞影响面 / 数据自检 / 趋势与快照对比）、动态与提醒中心（系统通知 + 自定义规则）、跨项目总览、依赖关系面板、保存视图（搜索 + 状态筛选）、关注任务列表、跨项目全局搜索、SVG / Markdown / Mermaid / CSV 导出与前端单测。M3 剩余：macOS 签名/公证（公开分发再议）、README 截图；远程模式口径补齐、Harness 来源标注（DeepSeek / Codex / 本地模型）、轻干预（只复制命令 / 打开链接，不执行）、多项目总览合计，、三平台安装包打包工作流（`.github/workflows/bundle.yml`），以及**设置页**（顶栏「⚙ 设置」：连接 Hermes 本地/远程 + Harness 接入——Codex 会话目录只读接入、DeepSeek 模型关键词、本地模型开关，附适配器实时探测状态；不需要 API Key），并记住上次关闭前的窗口位置 / 尺寸 / 最大化状态（`window.json`），默认窗口 1560×940，以及流程页「＋ 新建任务」对话框（快捷键 C）：**表单**页签填标题 / 说明 / 负责人 / 项目，并可选模型（固定这张卡的执行模型 `--model/--provider`，默认不固定跟随负责人配置），走本机 Hermes 官方 kanban 命令；**自然语言**页签写一句话指令，可选模型，交给本机 Hermes Agent（`hermes -z -t kanban -m <模型>`）理解并创建，建完用 `kanban show --json` 核实后自动定位新节点。两个页签共用下方的**负责人 / 项目**选择并作为默认值：自然语言里点名的负责人 / 项目优先，没点名就用选择框的值；**项目框可直接输入新名字**，不匹配已有项目（id / slug / 名称）时用 `hermes project create <名字> --board <看板>` 自动新建项目并绑定看板，再用于建卡。左上角「看板」下拉支持切换看板，最下面一项「＋ 新建看板…」可填 kebab-case 标识与可选显示名称，调 `hermes kanban boards create <slug> [--name …]` 新建并自动切过去；切到没有注册项目的看板时顶部看板与项目名照常更新、画布只显示空态提示，不锁死界面，可随时切回其它看板。

## 许可

[MIT](LICENSE) © 2026 zonghengliao
