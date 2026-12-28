# FlowLens · 智能体任务流监控

[![CI](https://github.com/zonghengliao/flowlens/actions/workflows/ci.yml/badge.svg)](https://github.com/zonghengliao/flowlens/actions/workflows/ci.yml) · [English](README.en.md)

> 把 AI 智能体任务看板里一个项目的任务依赖画成流程图（首个数据源是 Hermes kanban，后续接 Codex / DeepSeek harness 等适配器）：**任务状态用颜色区分**；**正在执行的任务在卡片下方实时显示已执行 / 正在执行的命令与工作内容**，同样按完成情况着色。
> 桌面应用：macOS 先行，架构按 Windows / Linux 跨平台设计，计划开源。

---

## 当前状态

**最新收口（2026-12-28 · 六项修复收口 · 全量验证 + 契约补强）**：① **独立窗口只读前后端双保险**：前端隐藏/拦截新建任务、新建看板/项目、抽屉操作区、复制为新任务、收件箱写动作、画布连线；后端 8 个 Hermes 写命令（`create_task` / `create_board` / `ensure_project` / `create_project` / `agent_create_task` / `task_action` / `task_link` / `task_unlink`）统一 `require_main_window`，只放行 `label = "main"`，`win-*` 独立窗口与 `island` 一律返回「独立窗口只读：不支持…（请回主窗口操作）」。② **Windows 路径 / 通知 / 外链**：主目录统一按平台解析（Windows 优先 `USERPROFILE`，Unix 优先 `HOME`；`FLOWLENS_HOME` 覆盖优先），覆盖 Hermes 数据/配置目录、Codex 会话、开机自启、导出、模型配置与 `hermes_bin` 候选（`.exe` / `.cmd` / `.bat` / 无后缀）；工作区 `file://` 支持 Windows 盘符与 UNC；外链改走 `ShellExecuteW`（不再 `cmd /C start`）；Windows 通知改用固定 PowerShell 脚本 + 环境变量传标题正文（无字符串插值），Linux 走 `notify-send`，平台不可用返回明确错误。③ **Agent 建卡写入隔离**：调用带写工具的 Agent 前后各做一次只读 SQLite 整板快照（缺必需表直接失败关闭）；调用后强制「恰好新增 1 张卡且 id 与 `show --json` 核实结果一致」，已有任务整行字段、依赖边、评论、事件、运行记录一律不得改删，新增事件/运行只允许挂到新卡；校验失败明确报错不自动回滚。④ **远程消息窗口 / 并发**：执行流改为 `limit=500&order=latest`（取最新 500 条，客户端按时间/id 恢复正序再归约）；本机同样取最近 500 条并向前补齐跨窗口的 `tool_call` 关联；远程整板详情请求有界并发 4、结果按原顺序归并，单任务失败与 401 的错误语义不变。⑤ **预测窗口独立**：预测 / 回归改用 `buildForecast` 固定取 30 个日桶（含今天 → 29 个完整日），不再受体检趋势 7/30 天展示开关影响；ETA 取满最近 7 个完整日，回归固定近 3 个完整日 vs 之前 7 个完整日（基线至少 4 天）。⑥ **令牌绑定 origin / 回环严格化 / 导出与并发上限**：已保存令牌仅在 scheme + host + port 同源时留空沿用，换端口/主机/协议即清空并同步清 macOS Keychain，试连跨源留空直接拒绝；回环判定改用标准 IP 解析（只认 `localhost` / `*.localhost` / 合法 `127.0.0.0/8` / `::1`，`127.evil.com` 等需明文确认）；PNG 编码态与解码后均限 8MB、文本导出同样 8MB 且校验先于落盘；配置/审计写入进程内串行 + 唯一临时文件原子替换；外部 CLI 统一 `cli::run`（并发读管道、超时清理 Unix 进程组 / Windows `taskkill /T /F`）。**实测**：`cd app && pnpm test:js` → **549 passed / 0 failed**，`pnpm build` 成功；`cd app/src-tauri && cargo fmt --check && cargo clippy --locked --lib --bins -- -D warnings && cargo test --locked` → **fmt / clippy 通过，276 passed / 0 failed / 3 ignored**（lib 268 + ignored 3、bridge 1、audit_record 1、probe_fixture 6）。**未验证**：Windows / Linux 真机安装走查、真实远程 Hermes（本轮只用本机模拟 HTTP 服务做契约测试）。

**最新修复（2026-12-24 · build 158）**：链式布局找回蛇形折行。原先只要有一层不是单节点就退回自顶向下分层，真实看板（69 节点 / 40 层里 38 层只有 1 个节点）于是排成 554×6689 的一条单列、画布宽度基本闲置。改为先算分层的尺寸，纵向「高 ≥ 2 倍宽」就改用蛇形折行（每行最多 6 个、同层节点保持相邻、行内方向交替），纯线性链保持原蛇形；实测折叠后 39 节点 1590×1281（7 行）、展开 68 节点 1590×2046（12 行）。前端 527/527（新增 1 例：两根并行 + 长链 → mode=chain、首行 6 个、第二行 3 个反向、高 < 400、宽 > 1200）；新版 build 158 已装 `/Applications`。 CI `51551855479 @ df28edb`：6/7 success（rustfmt / clippy / Frontend build / e2e / Rust ubuntu·windows），`Rust tests (macos-latest)` 被取消后已 `rerun --failed`，重跑中。

**最新修复（2026-12-24 · build 156）**：修复「任务里折叠已完成」开关点了没反应。两个根因：① `#collapseChip` 是静态节点，`buildChips()` 每次刷新都给它再加一个点击监听，点一下会翻转多次，表现为开关不动——改为只绑一次；② 折叠逻辑原先只在「整张可见图是一条单链」时生效，真实看板（`kanban.db` 43 张卡 / 89 条依赖，不是单链）永远不满足——改为任意 DAG 里的线性连续已完成区段（≥2 张、段内每个节点一入一出）都折叠成聚合节点，段首/段尾的多条边改挂聚合节点，点聚合节点整段展开，再点开关重新折叠。验证：前端 526/526（新增 1 例行为断言）；真 Chrome + 真只读桥实测（真实看板）：初始「✓ 已折叠 30 张已完成」1 个聚合节点、点一次变「折叠已完成：关」显示全部 68 张、再点恢复 30 张、点聚合节点展开 30 张并显示「↺ 重新折叠已完成」、再点开关重新折叠，页面 0 报错、`kanban.db`/`state.db` sha256 前后一致；CI `51518030353 @ 2b50a4b` 7/7 全绿。新版 build 156 已装 `/Applications`。

**第十七批（2026-12-23 · P2-5 收口：源码断言去脆化）**：把 `tests/` 里「锁源码排版 / 锁注释文案」的断言改成与空白、属性顺序、注释无关的形式——`frontend.test.mjs` 筛选栏三个数值下拉由整段 `<select>` 字符串相等改为解析 `<option value> → 文案` 选项表做 `deepEqual`、保存视图兼容旧格式去掉注释依赖、新建任务弹窗 `#newTaskProject` 属性 / 两个模型下拉同时填充 / 窗口回焦按页签轮询三处改正则；`task-actions.test.mjs` 抽屉底部操作区拼接、`links.test.mjs` 临时连线层与依赖确认弹层两处静态标签同样去脆化。P2-5 口径收口：剩余 `readFileSync` 断言全部是接线检查（命令名注册、元素 id 存在、事件绑定存在、CSS 选择器存在），不再有锁排版 / 锁注释的断言。验证：前端 **525/525**（断言数不变），Rust 无改动，GitHub CI **7/7 全绿**（`51326256955 @ 5c28ced`，第 2 次尝试：首次 e2e 卡在安装 Linux WebKit 依赖的 apt 步骤约 20 分钟，取消后 `--failed` 重跑通过，非代码问题）。

**第十六批（历史快照，2026-12-23 · P2-4 设置弹窗抽取 + 原生 WKWebView 逐页截图走查）**：① **设置弹窗渲染抽取**：新增 `app/src/settings-panes.js`（75 行，`hStateText` / `hStateCls` / `harnessListHtml` / `auditRowsHtml` / `briefHistHtml`），Harness 四张适配器卡、审计表、简报历史三段动态渲染改为纯函数委托，事件绑定与写回仍在 `main.js`，行数 6,944 → **6,899**；新增 `tests/settings-panes.test.mjs`（6 例），`tests/frontend.test.mjs` 的 Harness 源码字面量断言改为行为断言；② **原生逐页截图**：探针新增 `web_probe_shot` 命令（macOS `WKWebView takeSnapshotWithConfiguration` → PNG，落 `<报告路径>.shots/<name>.png`，shot 名白名单防路径穿越，开关仍是 `FLOWLENS_WEB_PROBE`），在走查里紧跟对应页签点击插 20 处截图；找 WebView 沿 `superclass` 类链判定（wry 0.58 用 `WryWebView` 子类，类名不含 `WKWebView`）。真机实测：**26/26 步 ok、20/20 张 1280×900 PNG（逐张 sha256 互不相同）、页面违规 0、控制台错误 0、未捕获错误 0**，内联探针仍被拦截（违规 +1 / 未执行），跑前后 `kanban.db` / `state.db` sha256 一致；顺带核正：探针实际是 **26 步**（前两批文档写「27 步」有误）。Rust `cargo test --lib` **221 passed / 0 failed / 3 ignored**（新增 2 例：截图目录落位、shot 名白名单），`cargo fmt --check` 通过，clippy 仅 2 条既有 warning；前端 **525/525**。

**第十五批（历史快照，2026-12-23 · 真实 WKWebView CSP 逐页核查）**：新增只在测试时启用的原生探针 `src-tauri/src/web_probe.rs` + `web_probe.js`——仅当环境变量 `FLOWLENS_WEB_PROBE=<报告路径>` 设置时，在 setup 里开一个隐藏窗口 `win-probe`（加载同一份前端产物、吃同一份 `tauri.conf.json` CSP），用初始化脚本在页面脚本之前监听 `securitypolicyviolation` / 未捕获错误 / `console.error`，按序点过主导航 7 页、任务三视图、洞察 6 页签、动态弹层、设置 7 页签共 26 步并回传报告，最后插一段内联 `<script>` 验证采集链路（`script-src 'self'` 应拦住）。真机实测：**26/26 步 ok、页面违规 0、控制台错误 0、未捕获错误 0**，内联探针**被拦截**（违规 +1、未执行，证明监听有效），全程对真实 `kanban.db` / `state.db` 只读（sha256 前后一致），跑完自动退出；Rust `cargo test --lib` **219 passed / 0 failed / 3 ignored**（新增 2 例：环境变量开关、探针脚本契约），clippy 仅剩 2 条既有 warning，前端 519/519 不变。

**第十四批（历史快照，2026-12-23 · P2-5 行为断言替代源码字符串断言 + 设置页签路由抽纯函数）**：① **设置页签路由抽出**：`settings-view.js` 新增 `localOnlySection(mode, connMode)` 与 `resolveSettingsTab(tab, { mode, connMode })`，`setSettingsTab` 的 5 行条件分支收成 1 行纯函数，`notifySectionAllowed` / `briefSectionAllowed` 委托 `localOnlySection`；② **项目输入匹配抽出**：新增 `src/project-pick.js`（`projectMatch(text, list)` / `projectFieldLabel(raw, list)`），`main.js` 三处调用改传 `projects`，自带 `projectMatch` 删除，`main.js` 6,953 → **6,944**；③ 删除 5 处与行为单测重复的源码字符串断言（`poll.js` 暂停文案、`brief.js` 导出 / localStorage 键 / 文件名前缀），改为接线断言；新增 `tests/project-pick.test.mjs`（3 例）+ `settings-view.test.mjs` 加 2 例行为断言。验证：前端 **519/519**，走查 **64/64**（控制台 0 报错 / CSP 违规 0），种子只读 e2e **8/8**，只读校验 214 次调用 / 4690 文件 sha256 未变；Rust 无改动；GitHub CI **7/7 全绿**（`51304438105 @ a9ae0b4`）。

**第十三批（历史快照，2026-12-23 · 清理跨看板总览遗留弹层）**：`O` 键与项目菜单入口的 `openPortfolio()` 早已只路由到指挥中心「项目总览」范围，`#portMask` 弹层没有任何显示路径；删除 `loadPortfolio` / `closePortfolio` 与弹层 HTML、事件接线、专属样式（`.modal.port` / `.prow` / `.pprog` / `.psum` 等，`.phdr` / `.obar` 仍在用保留），`main.js` 7,014 → **6,953**；前端 514/514，走查 64/64，种子 8/8，只读校验 216 次调用 / 4690 文件未变；GitHub CI **7/7 全绿**（`51289223885 @ 52aa56e`）。

**第十二批（历史快照，2026-12-23 · 复评 P2-4 继续拆 main.js + P1-4 CSP 真产物核查）**：① **概览页签渲染抽出**：`src/overview-view.js`（`taskUsageHtml` / `taskDiagHtml` / `overviewHtml`，纯字符串拼接，只收数据 + 运行时上下文，不碰 DOM / `invoke` / `localStorage`）；`main.js` 的 `usageSection` / `diagHtml` / `tabOverview` 改为委托，行数 7,083 → **7,014**；② 新增 `tests/overview-view.test.mjs`（10 例）行为断言（用量块空值 / 缓存写与推理为 0 不显示 / 模型短名与转义、诊断条非桌面与远程只提示 / 三态按钮 / 仅本任务显示结果、概览耗时与运行次数 / 区块顺序 / 完成总结 vs 最近总结 / boundary 与僵尸 claim / 执行统计与会话 / 评论最近 4 条倒序）；`gitinfo.test.mjs` 的「工作区 git 现场」断言改指新模块并补行为断言；③ **CSP 真产物核查**：`e2e/clickthrough.mjs` 的静态服务从 `tauri.conf.json` 读 CSP（仅剔除浏览器不认识的 `asset:` / `ipc:`）以响应头下发，页面采集 `securitypolicyviolation`，新增 1 步用内联 `<script>` 探测 `script-src 'self'` 确实拦截，全程违规非零即判失败。验证：前端 **513/513**，走查 **64/64**（控制台 0 报错 / CSP 违规 0），种子只读 e2e **8/8**，只读校验 214 次调用 / 4690 文件 sha256 未变；Rust 无改动；GitHub CI **7/7 全绿**（`51285832175 @ e77ecde`，macos-latest 本次一次通过）。

**第十一批（历史快照，2026-12-23 · 复评 P2-4 继续拆 main.js + P2-6 文档复核）**：① **任务抽屉渲染抽出**：`src/drawer-view.js`（`fileUrl` / `spillCls` / `lightSectionHtml` / `depSectionHtml` / `tabCommandsHtml` / `tabRunsHtml` / `evRowHtml`，纯字符串拼接，只收数据 + 格式化函数，不碰 DOM / `invoke`；轻干预仍只给「复制命令 / 打开链接」，远程模式不给本地 `file://` 链接）；`main.js` 的对应函数改为 1 行委托，行数 7,159 → **7,083**；② 新增 `tests/drawer-view.test.mjs`（13 例）行为断言（逐段 URL 编码 / 结局映射未知落 `s-bad` / 阻塞取最后坏事件 / 僵尸认领 / 等待上游 / 命令倒序与转义 / Runs 倒序与耗时 / 事件行）；③ **`docs/08` 逐处复核**（新增 §12 复核表）：改正状态分布「9 种」→ 状态字典 10 种、`main.js` 行数与已建模块清单、`⌘K` 15 → 12 条（`PALETTE_LIMIT`）、样式拆为 5 个 CSS；核出的**未落地**项照实记：`O` 键跨看板总览仍是弹层 `#portMask`。验证：前端 **502/502**，走查 **63/63**，种子只读 e2e **8/8**，只读校验 214 次调用 / 4685 文件 sha256 未变；Rust 无改动；GitHub CI **7/7 全绿**（`51261934956 @ 43b6c05`；其中 `rust-tests (macos-latest)` 前两次因 GitHub 托管 macOS arm64 runner 无容量未被分配、15 分钟后取消，第三次重跑通过，非代码问题）。

**第十批（历史快照，2026-12-23 · 复评 P2-4 继续拆 main.js）**：① **卡死雷达渲染抽出**：`src/stall-view.js`（`stallEmptyHint` / `stallHeadHtml` / `stallInnerHtml` / `stallRowHtml` / `stallModalInnerHtml`，纯字符串拼接，只收数据与 `{tauri, mode, board}`）；② **失败指纹渲染抽出**：`src/failsig-view.js`（`failsigEmptyHint` / `failsigInnerHtml` / `failsigSectionHtml`，`now` 可注入）；`main.js` 的 8 个函数改为 1 行委托，清掉连带不再用的 `stall.js` / `errorsig.js` 导入，行数 7,241 → **7,159**；③ 新增 `tests/stall-view.test.mjs`（7 例）与 `tests/failsig-view.test.mjs`（5 例）做行为断言（空态 / 阈值文案 / 条数上限 / 转义 / 按钮契约 / 恢复命令不进 HTML）。验证：前端 **489/489**，走查 **63/63**，种子只读 e2e **8/8**，只读校验 216 次调用 / 4685 文件 sha256 未变；Rust 无改动；GitHub CI **7/7 全绿**（`51257838768 @ 1259a39`）。

**第九批（历史快照，2026-12-23 · 复评 P2-3 / P2-5）**：① **远程明文 http 风险确认（P2-3）**：明文 `http://` 仅放行本机回环（`localhost` / `*.localhost` / `127.*` / `::1`），其它主机必须在连接弹窗勾选「允许明文连接（我了解风险）」才放行；`Remote::new` / `remote::test` / `settings::save` 三入口统一校验，`allow_insecure` 随 `settings.json` 持久化并透出到前端，前端纯函数 `src/conn-risk.js` 与 Rust 同口径，未勾选时保存 / 试连在客户端先拦并提示改用 https；② **源码字符串断言收敛（P2-5）**：`lib.rs` 6 处 `include_str!("lib.rs")` 断言合并为 1 个 `invoke_handler` 契约命令接线检查（9 个命令名按逗号切名单），`frontend.test.mjs` 的 `codex` 标签源码字面量断言改为 `liveGroupsHtml` 行为断言；③ **probe 写配置护栏**：`flowlens-probe settings --save` 无 `FLOWLENS_SETTINGS` 且无 `--allow-real` 时拒绝写真实配置。验证：Rust `cargo test --lib` **217 passed / 0 failed / 3 ignored**（全量 `cargo test --locked` **225 passed**），clippy `-D warnings` / fmt 通过，前端 **477/477**，走查 **63/63**，种子只读 e2e **8/8**，写路径 e2e 通过，只读校验 212 次调用 / 4685 文件 sha256 未变；GitHub CI **7/7 全绿**（`51255784241 @ 82a90cd`）。

**第八批（历史快照，2026-12-23 · 复评收尾）**：① **状态字典单一源**：状态文案 / 图标 / 顺序 / 终态只在 `app/src/statuses.js` 定义一次，10 个消费方只转发引用，`tests/statuses.test.mjs` 做接线检查；② **`main.js` 继续拆纯逻辑**：抽屉事件分页 → `src/drawer-events.js`、收件箱筛选 / 计数 / 条目 → `src/inbox-view.js`、开机自启控件状态与版本行 → `src/settings-view.js`（三套新单测），`main.js` 7278 → 7206 行；③ **AI 简报 / 诊断工具集收窄**：显式 `-t search`（静态只含 `web_search` 一个只读工具）+ 不可信数据约束头，保留 `--ignore-rules`（是收紧不是放开），真机验证模型无 `terminal` 可用；④ **构建号注入**：`build.rs` 注入 git sha / 提交数 / 构建时间，设置 → 界面底部「关于」行显示 `FlowLens v0.1.0 · build N · 短哈希 · UTC 时间`，诊断 prompt 也带版本标识；⑤ **远程事件分页**：远程模式用 `/tasks/{id}` 事件按 id 向前切片，口径与本机一致。验证：Rust **214 passed / 0 failed / 3 ignored**（`--lib` 214 + `bridge` bin 1），clippy / fmt 通过，前端 **474/474**，走查 **63/63**，种子只读 e2e **8/8**，写路径 e2e **8/8**，只读校验 215 次调用 / 4685 文件 sha256 未变；GitHub CI **7/7 全绿**（`51250236666 @ f12e0ef`）。

**第七批（历史快照，2026-12-23 · 复评 P1/P2 收口）**：① **状态字典补全**：`cancelled`（已取消）落到色令牌 / 文案 / 排序 / 导出 / 动作规则（终态只允许归档）全部路径，新增 `tests/statuses.test.mjs` 跨文件一致性门禁；② **开机自启真实性**：label 统一为 `dev.laoliu.flowlens`（`~/Library/LaunchAgents/dev.laoliu.flowlens.plist`），enabled 判定要求 plist 存在 + Label 一致 + 启动目标存在 +（真实环境）`launchctl print` 已加载；`bootstrap`/`bootout` 校验退出码并清理旧 `com.flowlens.app` 登录项；③ **CSP 收紧**：`tauri.conf.json` 启用 `script-src 'self'`（禁 eval / 内联脚本 / 内联事件 / 对象 / 框架），devCsp 单独放行 Vite；新增 `tests/csp.test.mjs`；④ **写路径种子 e2e**：新增 `e2e/seed-write.mjs` + `e2e/fake-hermes.mjs`，临时 home + 沙箱 CLI 跑通 create / link / unlink / comment / reassign / priority / block / unblock / complete / reopen-review，验证 argv 无 `--force`、worker 环境变量剥离、审计落盘、真实 `~/.hermes` 不被触碰；CI `e2e-seed` 加入该步；同时修复 FlowLens 调 CLI 未传 `HERMES_KANBAN_HOME` / 未剥离 worker 变量的隐患；⑤ **搜索召回修复**：全看板先聚合再全局按相关性排序（编号完全匹配 > 编号前缀 > 标题 > 责任人/项目 > 正文等）后截断，不再每看板先截断；远程 `searchRows` 同步先排序再截断。验证：Rust **212 passed / 0 failed / 3 ignored**（本机 macOS；`--lib` 211 + `bridge` bin 1），clippy 通过，前端 **450/450**，走查 **63/63**，种子只读 e2e **8/8**，写路径 e2e **8/8**；GitHub CI **7/7 全绿**（`d1958bd`：rustfmt / clippy / ubuntu / windows / macos 单测 / 前端 / 种子只读+写路径 e2e；`af38b65` 修掉首跑暴露的写路径开关被 clippy 改反与 autostart 单测跨平台目标路径两处问题）。下文早于本段的基线均为历史快照。

**第六批（历史快照，2026-12-22 · 补齐评审末三项）**：① **开机自启**：设置 → 界面新增开关，写入本应用自己的 macOS 登录项（`~/Library/LaunchAgents/com.flowlens.app.plist`，`open -g -a` 静默启动、不抢焦点），关闭即删；其它平台明示暂不支持；e2e 用 `FLOWLENS_AUTOSTART_DIR` 隔离测试目录，桥接在非测试目录拒绝写操作；② **`main.js` 继续拆纯函数**：全局搜索（模式判定 / 命中归一化 / 文案）与用量口径（三档归一化 / 说明文案 / 缓存写显示 / 错误文案）抽成 `src/global-search.js`、`src/usage-scope.js`，新增 2 个单测文件；③ **CI 跑 e2e**：新增确定性种子夹具 `e2e/seed-fixture.mjs`（临时 HERMES_HOME：dev + ops 两看板、归档任务、评论 / 事件 / 运行记录、2 个窗口内会话 + 1 个窗口外会话）与 `e2e/seed-smoke.mjs`（8 步：启动 / 任务视图 / 跨看板含归档搜索 / 收件箱 / 本机全部用量 / 开机自启写删登录项 / 告警类型 / 体检处置），CI 新增 `e2e-seed` job（构建只读桥 + 用 runner Chrome；上传报告 artifact）。验证：Rust **206 passed / 0 failed / 3 ignored**，`cargo clippy --lib --bins -- -D warnings` 通过，前端 **443/443**，真实数据走查 **63/63、控制台 0 报错**（`ui-e2e-39`），种子 e2e **8/8、控制台 0 报错**（`seed-smoke-4`）。下文早于本段的基线均为历史快照。

**第五批（历史快照，2026-12-22 · 评审改进）**：① **全局搜索升级**：本机模式跨全部看板、含已归档任务，匹配标题 / 编号 / 负责人 / 正文 / 评论 / 事件 / 运行记录，结果带命中原因、片段与归档标记并可跨看板跳转；远程模式仍限当前看板未归档任务；② **用量口径切换**：指挥中心近 7 天 tokens 支持「当前项目 / 当前看板 / 本机全部」，本机全部统计所有 profile 会话及归属/未归属看板任务会话数，缓存写为 0 时明确标「未上报（提供方未返回）」；③ **体检处置台**：异常项给出影响 / 处置命令 / 复查标准，命令可复制但不自动执行；④ **实时性补齐**：收件箱自动刷新（8 秒最小间隔、填写表单时暂缓），窗口聚焦刷新，洞察体检打开时每 30 秒静默重巡；⑤ 告警类型下拉始终列出全部预定义类型。当时验证：前端 437/437，走查 63/63（`ui-e2e-38`），Rust 204 passed / 3 ignored（历史快照）。

**Tauri 2 桌面应用可构建、可运行（2026-12-20）**：`app/` 是真正的桌面工程（Rust core 只读 SQLite + 原生 JS 前端），`pnpm tauri build` 产出 `FlowLens.app`（13.5 MiB）与 `.dmg`（5.4 MiB），启动即出图（dev 看板 · Demo Project 项目：23 节点 / 22 边，运行中任务 `t_demo`，执行流 133 条）。细节与实测见 `docs/05-工程落地记录.md`。

**同日新增（2026-12-20）**：① 主窗口「活动会话」面板——只显示**正在运行 / 报错**的会话（已完成不显示），点看板任务可定位节点；② 双形态：窗口形态 ↔ **灵动岛**（置顶悬浮、可拖到任意位置、靠近顶部自动居中吸附并避开 macOS 刘海；`flowlens --island` 可直接以灵动岛启动）。口径与验收见 `docs/06-活动会话与灵动岛.md`。

**2026-12-21 逐页走查修复（build35）**：用 headless Chrome + 只读命令桥 `flowlens-bridge` 对真实 `dist` 产物 + 真实看板数据跑 38 步逐页点击走查（`app/e2e/clickthrough.mjs`），修掉 3 个真 bug——设置「界面」页签点不动（手写映射漏了 `ui`）、`cleanUiPrefs` 漏 import 导致设置页运行期报错、日志页签「筛选后 N 行」不随搜索 / 仅看错误刷新；新增静态防回归单测 `app/tests/imports.test.mjs`。当前实测基线：前端 `node --test tests/` **308 通过 / 0 失败**，走查 **40/40 通过 / 控制台 0 报错**，Rust `cargo test --lib` **149 通过 / 0 失败 / 3 ignored**，`cargo fmt` 干净，`pnpm build` 通过，`pnpm tauri build --bundles app` 成功并部署。

**2026-12-21 第三批（build36–38）**：① **FlowLens-44 卡死雷达**（build36）——只读巡检执行中任务的心跳 / 事件 / 日志 mtime / worker pid / 孤儿 run，顶栏 chip + 体检区块 + 清单弹窗；② **FlowLens-46 失败指纹聚类 + 顶栏分组重排**（build37）——失败 run 按归一化指纹聚类（`failsig.rs` / `errorsig.js` 双端同规则），体检面板「失败指纹」区块可聚焦 / 复制；顶栏从 14 个平铺控件改为「状态文本 + 运行态势 / 视图控制两枚分组胶囊」；③ **FlowLens-45 费用归因**（build38）——体检「费用归因」四 Tab（日趋势 / 按负责人 / 按模型 / 按项目）+ 无效开销 Top 10 + CSV，各维求和 = 日趋势合计。④ **FlowLens-47 时间线回放**（build39）——纯前端 `snapshotAt` 内存重建任意时刻的任务状态，底部时间滑块 + 播放/倍速 + 节点按当时状态着色 + 被阻塞的边标红 + 右侧该时刻事件（≤20 条），Esc 退出还原，只读不写；事件新增 `st` 字段（Rust `model::event_status`）。⑤ **FlowLens-48 只读查询台**（build40）——筛选栏 `⌗` 打开，针对当前看板库 / 项目库执行单条 SELECT：只读连接、禁 PRAGMA/ATTACH/写关键字、200 行硬上限、2 秒看门狗打断、远程模式隐藏；结果表可导出 CSV。⑥ **FlowLens-49 搜索操作符**（build41）——搜索框支持 `status:running`、`assignee:manong`、`priority:>=2`、`cost:>1`、`failed:>0`、`has:logerr`，前缀 `-` 取反，写错按普通文本；输入时给语法下拉（Tab 接受）。⑦ **FlowLens-50 操作审计**（build42）——写操作（新建/抽屉动作/建链/通知/AI 摘要）落本机 `audit.jsonl`，设置 → 审计页可看、可导出 CSV、可清空，保留 200 条；⑧ **FlowLens-51 通知与告警增强**（build43）——规则命中历史（本机 200 条，可回看 / 重推 / 定位）、macOS 原生通知点击聚焦主窗并定位任务（未授权回退系统脚本通知）、灵动岛胶囊显示卡死数；⑨ **FlowLens-52 大看板性能**（build44）——节点 >400 时自动把已完成 / 已归档老任务聚合成可展开的簇（每状态各留最近 40 张），日志页签改增量尾读（记 offset 只追加新字节，内存上限 512KB），事件流每帧 ≤200 条分批渲染；600 节点 fixture 首屏 29.4ms；⑩ **FlowLens-53 简报归档与周对比**（build45）——每次生成简报记一条本机历史（最多 30 条，含正文可展开回看），体检弹窗新增「本周 vs 上周」吞吐/积压/成本对比；⑪ **FlowLens-54 灵动岛 2.0**（build46）——胶囊优先显示卡死 / 阻塞项（孤儿 run 最急、其次停滞按时长、最后阻塞），展开面板列出告警清单，点条目直达主窗并打开该任务抽屉；拖动位置按显示器分别记忆（每块屏各记各的，新屏默认吸顶居中）；⑫ **FlowLens-55 远程模式体检轻量版**（build47）——远程模式也能体检：只用远程 API 实读「API 可达 / 看板数据库可读性 / 任务队列」，其余项（僵尸 claim、孤儿 run、Gateway、磁盘）标「远程不可用」且不参与扣分，不编造数据。当前实测基线：前端 **374 通过 / 0 失败**，走查 **51/51 通过 / 控制台 0 报错**，Rust `cargo test --lib` **180 通过 / 0 失败 / 3 ignored**。

**2026-12-22 第四批（FlowLens-61，历史记录）**：**Agent 架构视图**（工具栏「架构」/ 快捷键 `A`）——全屏展示所有 Agent 的团队架构（总协调 → 开发 / 股票 / 写作 / 独立辅助各团队的总管与成员卡片）：**谁在工作**（脉冲光点、任务标题、当前动作、已跑时长）、**正在执行的命令**（工作卡片内实时命令摘要 + 右侧命令流，1.5s 轮询追加高亮，点条目定位并高亮对应 Agent）、SVG 连线（工作中团队的连线流动高亮）；卡片为低饱和纸感底，配合全站固定点阵 / 星座背景层（原极光层已隐藏、`display:none`，不再用毛玻璃），支持深浅主题与窄屏自适应；远程模式显示不可用提示、不编造数据。数据由只读模块 `agents.rs` 扫描各 profile 的 `profile.yaml` 与 `state.db` 得到（只读连接、不落盘、无遥测）。当时基线：前端 398 通过 / 走查 52/52 / Rust 190 通过（历史快照）。

**2026-12-22 指挥中心阶段 1（新外壳，纯 UI 只读）**：左侧栏 7 个入口（指挥中心 / 任务 / Agent / 待我处理 / 洞察 / 动态 / 设置，可收起）+ 顶栏瘦身；默认落地页改为**指挥中心**（进度计数卡、信号、分区块跳转、项目总览范围），新增**待我处理**只读预览页；关注改为任务页虚拟视图（`st.watchOnly`，不写 `fl.v1`）；活动会话改由工具栏开关 / `L`（Agent 页页签）；只读查询台入口挪到 设置 → 高级；设计见 [`docs/08-指挥中心综合设计.md`](docs/08-指挥中心综合设计.md)。只读不写库机械校验新增 `app/e2e/readonly-check.mjs`：回放走查记录的真实桥接调用，比对整个数据目录 sha256（`kanban.db` 与 `-wal` 逐字节一致，`-shm` 仅记录）。当前实测基线：前端 **404 通过 / 0 失败**，走查 **56/56 通过 / 控制台 0 报错**，Rust `cargo test --locked` **190 通过 / 0 失败 / 3 ignored** + `cargo fmt --check` 干净。

**2026-12-22 收尾增强（验收证据包 + 调度建议 + 踩坑草稿 + 全站背景）**：① 任务抽屉新增「证据包」页签，只读汇总任务要求 / 最新结果 / 关联提交 / 关键事件 / 日志尾部，可复制或保存 `.md`（远程只读降级为复制）；② 指挥中心新增「现在该做什么」，按阻塞影响面 → 待审 → 就绪排序并提示空闲负责人，点击直达任务；③ 失败指纹每组可生成「踩坑条目草稿」，可编辑、可本机模型补全，确认后保存 `.md`，不自动写库；④ 任务页的星座连线动效与 22px 固定点阵抽成全站固定背景层（`#siteBgfx`），指挥中心 / 收件箱 / Agent 页 / 页面壳透明透出，背景不拦截点击、不可见停表、减动效隐藏。当前实测基线：前端 **435 通过 / 0 失败**，走查 **60/60 通过 / 控制台 0 报错**；详见 `docs/04-路线图与验收.md`。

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

## 界面预览（演示数据）

> 截图由 `cd app && node e2e/readme-shots.mjs` 用一套临时演示数据（虚构项目 / 任务）重启真前端 + 只读桥实拍，不读取本机真实看板；输出在 `docs/screenshots/`。

![指挥中心（新外壳 · 只读）](docs/screenshots/command.png)

| 流程图（执行流 + 卡死徽标） | 任务详情抽屉（概览 / 日志 / AI 诊断） |
|---|---|
| ![流程图](docs/screenshots/flow.png) | ![任务详情抽屉](docs/screenshots/task-drawer.png) |
| **项目体检（指标卡 + 巡检 + 依赖链 + 费用）** | **活动会话（运行中 / 报错）** |
| ![项目体检](docs/screenshots/insights.png) | ![活动会话](docs/screenshots/activity.png) |
| **时间线（甘特）** | **表格视图** |
| ![时间线](docs/screenshots/timeline.png) | ![表格视图](docs/screenshots/table.png) |
| **动态与提醒** | **Agent 架构（团队 · 在岗 · 实时命令流）** |
| ![动态与提醒](docs/screenshots/alerts.png) | ![Agent 架构](docs/screenshots/agents.png) |

## 功能一览（FlowLens-01～27 + 第二批增强 FlowLens-29～43 + 第三批 44/45/46 + 第四批 61）

> 除注明外全部**只读**：不写 Hermes 数据、不改任务状态。凡涉及写入 / 外发的入口一律**仅本机模式（local）**可用——远程模式（连远端 Hermes HTTP API）会报错拒绝并保持只读；逐条权限、落盘位置与凭据口径见 [SECURITY.md](SECURITY.md)。

### 指挥中心 · 新外壳（阶段 1，2026-12-22；全部只读）

| 能力 | 入口 / 用法 |
|---|---|
| 侧栏 + 壳内页 | 左侧栏 7 个入口（指挥中心 / 任务 / Agent / 待我处理 / 洞察 / 动态 / 设置），可收起（宽 <1280 自动收起，存本机 `fl.sidebar`）；默认落地指挥中心（存本机 `fl.page`），独立窗口强制任务页 |
| 指挥中心 | 进度与计数卡、信号（阻塞 / 待审 / 卡死 / 告警）、分区块直达相应页面；`O` 切到「项目总览」范围（逐项目进度、读取失败原因） |
| 待我处理 | 侧栏角标 + 跨看板列表（待审 / 阻塞 / 疑似卡死 / 僵尸认领，可筛选）；**本机模式**行内写动作：通过验收（`complete`）、打回（`reopen-review --reason`）、改派（`reassign`，待审/阻塞行内）、评论（`comment`）、解阻塞（`unblock`）——走 Hermes 官方 CLI、二次确认、执行后回读核验；远程模式只读，点条目直达任务抽屉 |
| 需求对话建卡 | 新建任务弹窗第三个页签「需求对话」：写需求 → 模型（`ai_summary`，只读问答）起草严格 JSON 提案 → 解析成可编辑表单（标题 / 说明 / 负责人），可写补充要求再改一版 → 点「确认创建」才走确定性 `create_task`；解析失败给兜底提示不建垃圾卡；未确认不写任何数据 |
| 事件分页 | 抽屉「事件」页签首屏用 `get_flow` 带回的最新 60 条；点「加载更早事件（已加载 X / 共 Y）」走只读后端分页命令 `task_events`（按事件 id 游标 `before_id` 向前取，每次 100 条），总数显示任务全量非 heartbeat 事件数；DOM 按 200 条一批铺；远程模式没有分页游标会提示（仅本机模式） |
| 完成总结 / 复制为新任务 | 已完成任务的抽屉「概览」顶部给出「完成总结」区块（验收结论 `result`、最近总结 `summary`、完成时间）；本地模式抽屉头部「复制为新任务」用当前任务预填新建表单（标题加「副本·」前缀，正文最多 1500 字来自图数据，负责人照搬），确认前不写库、创建走官方 CLI |
| 关注 = 虚拟视图 | 任务页开关（`W` 切换）：只看已关注任务（内存 `st.watchOnly`，不写 `fl.v1`）；抽屉 `#dWatch` 关注 / 取消 |
| 活动会话 | 工具栏 `#liveToggle` 开关，或 `L` 进 Agent 页「活动会话」页签 |
| 只读查询台入口迁移 | 设置 → 高级 → 打开只读查询台（弹窗） |
| 只读校验脚本 | `cd app && node e2e/readonly-check.mjs --calls <走查输出>/bridge-calls.json`：回放真实桥接调用后比对整个数据目录的 sha256 / size / mtime；`kanban.db` 与 `-wal` 必须逐字节一致，`-shm`（SQLite 共享内存读缓存）仅记录不判 |

### 监控与视图

| 能力 | 入口 / 用法 |
|---|---|
| 流程图 / 时间线（甘特）双视图 | 工具栏「流程图 / 时间线」切换；时间线按每个任务的创建→结束时间画条，窄屏时起止列自动换行 |
| 布局切换 | 工具栏布局按钮在 **链式 / 分层 / 泳道 / 径向** 四种布局间切换（本机记 `fl.layout`） |
| 关键路径常显 | 工具栏「关键路径」chip 常驻，点它高亮剩余最长依赖链（本机记 `fl.crit`） |
| 条件筛选 | 过滤栏「筛选」：**负责人 / 优先级（>0、≥2）/ 创建时间（近 7 天、近 30 天）/ 失败次数（>0、≥2）**，可任意组合；生效时按钮带条数角标，弹层内可重置 / 清空 |
| 保存视图 | 过滤栏 `▤ 保存视图`：按看板保存「搜索词 + 状态筛选 + 条件筛选」组合，可应用 / 覆盖 / 删除（本机存储） |
| ⌘K 命令面板 | `⌘K`（Windows/Linux `Ctrl+K`）：27 条固定命令（视图切换 / Agent 架构 / 洞察六页签 / 跨看板总览 / 告警 / 关注 / 搜索 / 设置各页签 / 导出 / 聚焦执行中 / 适应画布 / 进入指挥中心·任务·待我处理）＋ 当前看板与项目的动态条目 |
| 刷新频率控制 | 顶栏「刷新 1.5s」循环选择 1.5 / 5 / 15 / 30 秒或**暂停**（本机记 `fl.poll`）；旁边「立即刷新」手动补刷；窗口重新获焦自动补刷（暂停时不抢跑） |
| 跨看板总览 | `O` 或菜单「项目总览」切到指挥中心的「项目总览」范围：逐项目给进度条、完成数、执行中 / 阻塞 / 待审 / 待办计数与读取失败原因，点击切到对应项目；从侧栏进指挥中心默认回到「当前项目」范围 |
| 多窗口 | 看板 / 项目弹独立窗口（`open_board_window`：1400×900，标题 `FlowLens · <看板>`，URL 带 `?board=…&project=…&detached=1`）；各窗口自己轮询、不抢主窗状态、不自动生成简报；**独立窗口只读**：前端隐藏新建 / 操作 / 连线 / 收编等写入入口并在提交入口再拦，后端 8 个 Hermes 写命令按窗口 label 只放行 `main`（`win-*` / `island` 强制拒绝） |
| 灵动岛（升级） | 顶栏「灵动岛」或 `flowlens --island` 启动置顶悬浮胶囊：完成进度环（done/total）、当前执行任务标题、执行中数量、阻塞 / 报错小圆点；展开面板列执行中 / 阻塞 / 僵尸 / 报错会话 |
| 系统托盘 | 常驻菜单「显示主窗口 / 显示·隐藏灵动岛 / 退出」，托盘标题显示 `▶ N`（执行中数量） |
| 活动会话 / 动态与提醒 / 关注 / 全局搜索 | `L` 进 Agent 页「活动会话」页签（或工具栏开关；只列运行中与报错、带 Harness 来源徽标）、`N` 动态与提醒中心（未读角标 + 规则命中系统通知）、`W` 关注视图（任务页只看已关注任务，再按 `W` 退出）、`G` 跨看板全局搜索（本机含归档：标题 / 编号 / 负责人 / 正文 / 评论 / 事件 / 运行记录；远程仅当前看板未归档） |
| Agent 架构视图 | 工具栏「架构」或 `A`：**所有 Agent 按团队架构排布**（总协调 → 各团队总管 → 成员），**谁在工作**（脉冲光点 / 任务标题 / 当前动作 / 已跑时长）、**正在执行的命令**（工作卡片内实时命令摘要 + 右侧命令流，1.5s 轮询追加高亮，点条目定位高亮对应 Agent）；`Esc` 关闭；仅本机模式可用（远程显示不可用提示，不编数）。原极光层已隐藏，背景使用全站固定点阵 / 星座层 |

### 巡检与治理（第二批增强 · FlowLens-29～43，全部只读或仅本机）

| 能力 | 入口 / 用法 |
|---|---|
| 任务日志页签 | 抽屉「日志」页签：读该任务 worker 日志尾部（最多 256 KB，按需截断），支持关键字过滤（区分大小写不敏感、错误行高亮）、仅看错误、复制、刷新 |
| 单卡 AI 诊断 | 抽屉概览「AI 诊断」按钮（仅本机模式）：把该任务的事件摘要 + 日志尾部交给本机 Hermes（仅 kanban 只读口径、`--ignore-rules`），结果只在应用内显示，不落盘、不写仓库 |
| 环境巡检 Doctor | 体检面板「环境巡检」：看板 DB 可读性、僵尸 claim、孤儿 run、队列堆积、gateway 活跃度与日志错误、磁盘余量；给出 0–100 健康分与逐条提示，可手动重新巡检 |
| 依赖链体检 | 体检面板「依赖链体检」：断链（端点缺失）、环、最长未完成链、阻塞影响下游数量、连通分块 |
| 近 30 天成本趋势 + 每日预算 | 体检面板柱状图（按东八区自然日聚合 sessions 用量）；可设每日预算（本机 `fl.budget`），超预算应用内 toast + 系统通知（每天一次，`fl.budget.alert` 去重） |
| 表格视图 | 工具栏「表格」：状态权重排序的 8 列表格（状态 / 编号 / 标题 / 责任人 / 优先级 / 次数 / 耗时 / 创建时间） |
| 界面偏好 | 设置「界面」页（或 ⌘K → 界面偏好设置）：紧凑度（标准 / 紧凑 / 宽松）、字号（小 / 中 / 大）、默认视图（流程图 / 时间线 / 表格）；本机存 `fl.ui` |
| 告警筛选 | 动态与提醒中心：关键字搜索 + 类型筛选 |
| 按任务号查关联提交 | 抽屉 Git 现场：按任务号（如 `t_xxxx`）搜索本机提交记录，显示 hash / 主题 / 相对时间 / 文件数 / 增删行 |

**接口字段约定**

- **`Node.usage`**（任务用量与成本）：`inputTokens / outputTokens / cacheReadTokens / cacheWriteTokens / reasoningTokens / costUsd` —— 只读汇总各 profile 的会话用量，不写回 Hermes；顶栏另有「本看板任务累计 token 成本」chip。
- **`Node.priority`**（任务优先级）：取值 `-1000…1000`，数值越大越优先；用于条件筛选（`>0` / `≥2`）、抽屉「优先级」操作与导出列（CSV 12 列之一）。
- 时间字段同时兼容秒级与毫秒级时间戳（`toMs`）。

### 任务详情（抽屉）

| 能力 | 说明 |
|---|---|
| 用量与成本 | 每个任务汇总 token 与美元成本（`fmtTokens` 显示千分位完整整数，不用 k/M 缩写；`fmtCost(…, 4)`），标题带模型短名；远程模式或还没有会话记录时显示空态 |
| 工作区 git 现场 | 本机只读 `git_info`：分支、HEAD 短哈希、最后提交时间与标题、未提交文件数、相对 HEAD 增删行数；四种状态 `loading / ready / error / no_workspace`，没有工作区时不调用命令；本机模式另有「打开工作区」：Unix 为 `file:///…`，Windows 盘符 `C:\work` → `file:///C:/work`、UNC `\\server\share` → `file://server/share`（空格 / 中文 / `#` 仍逐段编码） |
| 依赖关系 | 上游 / 下游芯片（带状态色与数量），点击跳转；等待上游时列出未完成上游清单 |
| 任务操作（**仅本机模式**） | 抽屉「操作」区 7 个动作：解除阻塞 `unblock`、重试 `promote`、阻塞 `block`（原因必填）、改派 `reassign`、改模型 `set-model`（模型下拉来自 `list_models`）、优先级 `edit --priority`、归档 `archive`（只归档，不删除）；**两段式确认**（「下一步（确认）」→「确认执行」防误写）；后端以 argv 数组调本机 `hermes kanban` CLI，不直接写 SQLite；远程模式整块不渲染，强行调用报「远程模式下只读：抽屉操作只在本地模式可用」 |
| 画布拖拽改依赖（**仅本机模式**） | 拖节点到另一节点建立父子依赖（`task_link` → `hermes kanban link <父> <子>`），点边删除（`task_unlink` → `unlink`）；自环 / 成环 / 子任务运行中由 CLI 拒绝并翻成中文提示 |

### 体检与洞察（`I`）

- **瓶颈与返工聚类**：按阻塞原因聚类（`nb` 类阻塞 · `nr` 个返工任务），条目可点击定位节点。
- **趋势**：近 **7 / 30 天**切换——吞吐柱 + 完成周期中位数 / P90 + 积压折线（当前 X 个 · 峰值 Y 个）。
- **交付预测 & 回归检测**：独立于上面的 7/30 天展示开关，固定取最近 **30 个日桶（含今天 → 29 个完整日）**；ETA 用最近 7 个完整日的日均完成速率（剩余 ÷ 速率，乐观 ×1.25 / 悲观 ×0.75，无样本返回空态不编数）；回归用最近 3 个完整日对比之前最多 7 个完整日（基线至少 4 天；吞吐降 ≥40% / 完成周期 P90 升 ≥50% / 积压升 ≥3 个各报一条 warn）。纯前端计算，不发请求、不落盘。
- **模型与用量**：`aggregateUsage` 汇总各任务 token 与成本；空态提示「暂无用量数据（远程模式不提供，或任务会话还没有产生 token 记录）」。
- **AI 周报摘要（仅本机模式）**：体检弹窗「AI 周报」区块，「本机模式 · 你点按钮才会调用」——点「生成周报」才调本机 `hermes -z` 一次性问答（`ai_summary`），模型下拉与新建任务同一份清单；生成中防重入（最长约 4 分钟，显示已等秒数）、切换看板 / 项目即作废旧结果、结果只显示在弹窗（不落盘）可复制；远程模式整块不渲染。
- **卡死雷达（FlowLens-44 · 只读）**：体检弹窗「卡死雷达」区块 + 顶栏 chip（仅异常时出现）——巡检 `status='running'` 任务的事件 / 心跳 / 日志 mtime / worker pid / 孤儿 run，分孤儿 run > 疑似卡死 > 偏慢 三档；清单弹窗给看日志 / AI 诊断 / 复制恢复命令（`reclaim`，只复制不执行），阈值默认 10 / 20 分钟可改（`fl.stall`）。
- **失败指纹聚类（FlowLens-46 · 只读）**：把失败 run 的 `error` 文本与日志尾部归一化（去时间戳 / 路径 / 数字与 id）后按指纹聚类——同错合并计次，不同错不混；显示指纹、次数、outcome、最近一次时间、样例一行，可「聚焦这组任务」（淡化其他节点，Esc 清除）、复制给 AI、一键重新聚类。归一化规则 Rust（`failsig.rs`）与前端（`errorsig.js`）双端同源、单测锁死。
- **费用归因（FlowLens-45 · 只读）**：体检面板「费用归因」四 Tab —— **日趋势**（原有近 30 天柱状 + 每日预算）/ **按负责人**（含每完成一卡成本、失败 run）/ **按模型** / **按项目**；下方「无效开销 Top 10」列非 done 任务的成本排行（点任务直跳看板；本地模型没有单价时按 tokens 排）；支持「导出 CSV」（走 `save_text_export` 写 `~/Downloads`）。归属链：`owner_admitted` 事件 `request_id`（`kanban:["dev","t_xxx",run]`）→ 任务 → 负责人 / 项目 / 模型；与日趋势同一时间窗口，各维求和 = 合计。
- **复制摘要**：文本含瓶颈原因 / 返工聚类 / 周期中位数（P90）/ 当前积压。

### 导出

PNG（`E`）、SVG（`⇧E`）、Markdown 快照（`⇧M`）、Mermaid（`.mmd`）、CSV 任务明细（12 列，UTF-8 BOM），以及**单文件 HTML 项目报告**（导出菜单「HTML 报告」）：

- 自包含单文件：内联 CSS + 内联 SVG，**无脚本、无外链**；四段 = 概览 / 体检摘要 / 任务清单 / 流程图；所有文本全量转义，SVG 入参经净化后才内联。
- 文件名保留中文（`FlowLens-<项目>-YYYYMMDD-HHmm.html`），落本机「下载」目录（Windows 优先 `USERPROFILE` 下的 `Downloads`）；**本机与远程模式均可用**。
- **上限与净化**：PNG 的 base64 编码态先限长、解码后再限 8MB，文本类导出同样 ≤ 8MB（校验先于落盘）；文件名净化路径穿越 / 空白 / 非法字符，扩展名白名单（`.png` / `.svg` / `.md` / `.mmd` / `.csv` / `.html`），重名追加数字后缀。

### 告警与简报（仅本机模式）

- **告警 webhook**（设置 → 通知）：通道 **飞书 / 钉钉 / 通用 JSON**（`feishu | dingtalk | generic`），只接受 http/https 地址；支持静默时段、最小间隔（默认 300 秒）、每批最多推 3 条、同一条告警只推一次（`fl.notify.sent`）；「发送测试」走 `notify_test`。请求超时 5 秒。
- **每日 / 每周简报**（设置 → 简报）：到点把当前项目快照拼成 Markdown，写「下载」目录 `FlowLens-简报-YYYYMMDD.md`，可选同时推 webhook（正文截 3000 字符）；频率 `daily` / `weekly`（每周一）+ `HH:MM`（默认 09:00）；到点检查跟轮询每分钟一次，独立窗口不自动生成；远程模式只读、该区块不显示。
- **系统通知**（`system_notify`）：动态与提醒中心、自定义告警规则命中且应用不在前台时弹出。macOS 优先 `UNUserNotificationCenter`（点击可定位任务），未授权 / bridge / probe 回退 `osascript`；Linux 走 `notify-send`；Windows 走固定 PowerShell `NotifyIcon` 脚本（UTF-16LE `-EncodedCommand`），标题 / 正文只经环境变量传递、不拼进脚本或命令行；平台通知不可用时返回明确错误。

### 写入路径清单（全部仅本机模式）

| 路径 | 落点 |
|---|---|
| 新建任务（表单 / 自然语言 Agent / 需求对话提案）、新建项目、新建看板 | 本机 `hermes kanban create` / `hermes project create` / `hermes kanban boards create`；需求对话的提案生成走 `ai_summary`（只读），确认后仍走 `create_task`；自然语言 Agent 建卡前后做整板只读快照校验：恰好新增 1 张且 id 与 `kanban show --json` 核实一致，已有任务整行、依赖边、评论、事件 / 运行记录不得改删，失败明确报错不自动回滚 |
| 抽屉任务操作 7 项 | 本机 `hermes kanban` 的 `unblock` / `block` / `promote` / `reassign` / `set-model` / `edit` / `archive` |
| 画布拖拽连边 / 删边 | 本机 `hermes kanban link` / `unlink` |
| 告警 webhook 外发 | 仅向你配置的 webhook 地址 POST（地址存本机 `settings.json`，600 权限；不写日志、不出现在错误文案里） |
| AI 周报摘要 | 调本机 `hermes -z` 一次性问答 |
| 简报落盘 | `~/Downloads/FlowLens-简报-YYYYMMDD.md` |

以上写入全部以 **argv 数组**传参（不经 shell）、带超时（20 / 30 秒，Agent 建卡与 AI 摘要是 240 秒）、不直接写任何数据库文件；远程模式一律拒绝；全部只允许主窗口（`label = main`）发起，独立窗口 / 灵动岛后端直接拒绝。外部 Hermes CLI 调用统一走 `cli::run`：后台线程并发读 stdout / stderr（大输出不再卡管道死锁），超时后 Unix 杀整个进程组、Windows 用 `taskkill /T /F` 清理子进程树；子进程环境剥掉继承的 worker 身份变量，`FLOWLENS_HOME` 有覆盖时同步映射 `HERMES_KANBAN_HOME`。逐条细节见 [SECURITY.md](SECURITY.md)。

### 连接与远程安全口径

- **回环判定**：明文 `http://` 免确认仅限 `localhost` / `*.localhost` / 合法 `127.0.0.0/8` IPv4（点分四段、无前导零）/ `::1`；`127.evil.com`、`localhost.evil.com`、`127.0.0.1@evil.com`、`::ffff:127.0.0.1` 等一律不算回环，必须显式勾选「允许明文连接」。Rust（`remote.rs`）与前端（`conn-risk.js`）同一口径。
- **令牌绑定 origin**：已保存 Bearer 令牌只在 scheme + host + port（归一化默认端口后）同源时允许留空沿用；换端口 / 主机 / 协议保存会清空令牌并同步清掉 macOS Keychain 条目，「测试连接」跨源留空直接拒绝、不再把旧令牌发往新地址；切回本地模式保留令牌但清空远程地址。
- **远程消息窗口**：`GET /api/sessions/<id>/messages?profile=<p>&limit=500&order=latest`，客户端恢复时间正序后再归约，长会话以最新 500 条为准；本机读最近 500 条并在窗口切到工具结果中间时向前补齐对应 `tool_call`。
- **远程并发**：整板任务详情按最多 4 个并发请求抓取（看板再大也打不爆本机或 Hermes），结果严格按原任务顺序归并，单任务 500 保持「该节点下钻数据缺失」语义，401 仍整图失败上抛。
- **配置 / 审计并发**：`settings.json` 与 `audit.jsonl` 的读改写进程内加锁、每次写盘使用进程内唯一临时文件再原子 rename，多窗口并发保存 / 追加不丢字段、不抢 `.tmp`、不残留临时文件。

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
| [`docs/08-指挥中心综合设计.md`](docs/08-指挥中心综合设计.md) | 定位升级为本机指挥中心的综合设计：侧边栏与页面归位、指挥中心、待我处理、借鉴 Codex 的能力清单、写操作边界与三批验收（设计稿，未动代码） |

## 三句话说清

- **输入**：本机 Hermes 数据目录只读直读——`kanban/boards/<board>/kanban.db`（任务、依赖边、run、事件）+ 各 profile 的 `state.db`（worker 会话里的工具调用/工作说明）。默认不写任何 Hermes 数据；写入只发生在用户显式操作时（新建任务 / 项目 / 看板、抽屉任务操作、画布连线），一律经本机 Hermes 官方 CLI 走官方入口而不是直接写库：比如流程页「＋ 新建任务」对话框（快捷键 `C`）的表单模式经 `hermes kanban create --created-by flowlens` 创建，自然语言模式交给本机 Hermes Agent（仅启用 kanban 工具集、禁止改动已有任务、`--ignore-rules`）理解并创建、再用 `kanban show --json` 核实，并用调用前后只读 SQLite 快照校验本次写入隔离（恰好新增 1 张且就是核实到的 id，已有任务 / 依赖 / 评论 / 事件 / 运行记录均未变），选用的模型来自本机 Hermes 配置（DeepSeek 官方 / 本地 Magnitude 等）。完整清单见下「写入路径清单」与 [SECURITY.md](SECURITY.md)。
- **输出**：一张依赖拓扑流程图（节点=任务卡，边=父子依赖，含已完成任务）+ 运行中节点下挂的实时执行流（命令 / 改文件 / 工作说明，状态色区分执行中·成功·失败）。
- **边界**：默认只读监控；不派卡、不做看板编辑器。写入只有一个方向——经本机 Hermes 官方 CLI（新建任务 / 项目 / 看板、抽屉任务操作、画布连线），全部**仅本机模式**、全部要你显式操作（危险动作两段确认），远程模式一律拒绝；另有 webhook 外发、AI 周报、简报落盘三条本机副作用。逐条清单见 [SECURITY.md](SECURITY.md)；远程模式下 PNG / SVG / Markdown / HTML 导出仍可用（只写本机「下载」目录）。

## 与旧项目的关系

`hermes-workflow`（2026-12-10，基于 codex-pacer 的 Swift/SwiftUI 改造，macOS 单平台）是上一次尝试。本项目**重新立项**：目标改为跨平台可开源（Tauri 2 技术栈）、核心视图改为依赖拓扑流程图 + 执行流、数据接入从「纯 Gateway API」改为「只读 SQLite 为主」。`hermes-workflow/docs/00-底层事实核查.md` 中的 Gateway 认证结论仍然有效，本文档 `00-事实核查.md` 在 2026-12-20 重新实测并补上了「执行流从哪来」这块空白。

## 质量与测试

- `app/src-tauri/tests/probe_fixture.rs` 在临时目录里搭一棵脱敏的 Hermes 数据树（看板库 + projects.db + state.db），经 `FLOWLENS_HOME` 驱动 `flowlens-probe` 做端到端断言（流程拓扑、边界/孤儿节点、执行流、活动会话、指纹、只读不落盘）。不依赖本机任何真实数据。
- 单元测试基线（2026-12-23 第十六批实测）：前端 `cd app && pnpm test:js`（= `node --test tests/*.test.mjs`）→ **525 passed / 0 failed**；Rust `cd app/src-tauri && cargo fmt --check && cargo test --lib` → **221 passed / 0 failed / 3 ignored**（+ `tests/probe_fixture.rs` 6 例集成断言全过）。
- **真实 WKWebView CSP 逐页核查 + 原生截图**：`FLOWLENS_WEB_PROBE=<报告.json 路径> ./FlowLens.app/Contents/MacOS/flowlens`（仅本机手动，靠环境变量启用；不设则无窗口、无命令、探针脚本不加载）。隐藏窗口 `win-probe` 里由初始化脚本采集 `securitypolicyviolation` / 报错并走 26 步（7 主导航页、任务三视图、洞察 6 页签、动态弹层、设置 7 页签），沿途经 `web_probe_shot` 调 `WKWebView takeSnapshotWithConfiguration` 出 **20 张 1280×900 PNG** 落 `<报告>.shots/`，最后插内联脚本确认 `script-src 'self'` 拦住且违规被收到，报告写明 `done: true` 后自动退出进程；全程只读真实库（跑前后比对 `kanban.db` / `state.db` sha256）。
- **逐页点击走查**：`cd app && node e2e/clickthrough.mjs --out <输出目录>`（需要本机 Chrome；可选 `FLOWLENS_PW` 指定 playwright 路径）——起本地静态服务指向 `app/dist`，起只读桥 `flowlens-bridge`（`app/src-tauri/src/bin/bridge.rs`，同名同参只读命令，写命令一律返回错误，窗口 / 托盘副作用为空桩）替前端 `invoke` 供真实本机看板数据，在 headless Chrome 里跑 64 步逐页点击（并按 `tauri.conf.json` 的 CSP 下发响应头，全程采集 `securitypolicyviolation`，违规非零即判失败），逐步记耗时 / 信息 / 错误，产出 `report.json` 与截图；全程不写任何看板数据。CI 用 `e2e/seed-smoke.mjs` 在临时种子 HERMES_HOME 上跑 8 步可重复冒烟。
- GitHub Actions：前端构建、macOS / Ubuntu / Windows 三平台 `cargo test`、`cargo fmt --check`、Linux `cargo clippy --lib --bins -- -D warnings`、种子 e2e（`e2e-seed`）。
- **静态防回归**：`app/tests/imports.test.mjs` 校验 `main.js` 从本地 `./*.js` 导入的名字必须在该模块里有 `export`，且模块导出了而 `main.js` 在用却没 import 的名字也会报错（`cleanUiPrefs` 漏 import 这类构建期不报、运行期才炸的问题不再复发）。
- 安全口径见 [SECURITY.md](SECURITY.md)：默认只读、无遥测、写入仅本机主窗口、令牌绑定 origin 且只落本机 600 权限文件（macOS 走 Keychain）。

## 参与贡献

见 [CONTRIBUTING.md](CONTRIBUTING.md)。核心红线：只读、不提交真实看板数据与任何令牌、不加遥测。

## 下一步

M0–M3 主体与 M4 的远程节点、轻干预、多项目总览均已落地，FlowLens-01～61 全量交付（功能清单见上「功能一览」，勾选记录见 `docs/04-路线图与验收.md`）。构建期剩余事项：

- **M3 剩余**：macOS 签名 / 公证不做（老大 2026-12-22 拍板永久放弃）；README 截图已用临时演示数据生成（`app/e2e/readme-shots.mjs`）。
- **跨平台实机验收**：`.github/workflows/bundle.yml` 三平台 job 已实跑全绿（macOS / Ubuntu / Windows 产物），但尚未在 Windows / Linux 真机上安装走查。
- **远程模式差集**：远程接口不提供 git 现场、抽屉任务操作、AI 周报、失败回合明细与部分用量字段，界面在这些位置给空态 / 拒绝提示（口径见 `docs/07-连接本地与远程-Hermes.md`）。
- **第十二批（阶段 3，已实施）**：洞察页六页签（体检 / 趋势 / 费用 / 失败指纹 / 耗时与用量 / AI 简报，纯前端显隐切换）；全局搜索扩到评论、事件、运行记录与活动会话标题；⌘K 新增 12 条导航 / 页签命令；本机任务模板（`templates.json`，`load_templates` / `save_templates`，最多 20 条，不写看板库）；搜索空态说明索引范围。
- **第六批增强（FlowLens-56 ~ 60，已实施）**：56 自适应卡死阈值；57 交付预测 ETA + 指标回归检测；58 远程体检「活跃 worker 停滞」近似判定；59 告警「知晓」确认；60 体检摘要一键复制。均只读，设计见 `docs/04-路线图与验收.md`「第六批」。
- **第三批新功能（FlowLens-44 起）**：设计见 `docs/04-路线图与验收.md`「第三批新功能推荐与设计」；**44 卡死雷达（build36）、46 失败指纹聚类（build37）、45 费用归因（build38）、47 时间线回放（build39）、48 只读查询台（build40）、49 搜索操作符（build41）、50 操作审计（build42）、51 通知与告警增强（build43）、52 大看板性能（build44）、53 简报归档与周对比（build45）、54 灵动岛 2.0（build46）、55 远程模式体检轻量版（build47）已实施**，路线图 55 项全部交付。

## 许可

[MIT](LICENSE) © 2026 zonghengliao
