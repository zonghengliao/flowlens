# Security Policy

## Design posture

- **Read-only by default.** FlowLens opens SQLite databases in read-only mode (`mode=ro`, `PRAGMA query_only=ON`) and never writes to the data source it monitors. No command in the app writes to any database file directly — every write goes through the local Hermes CLI as an argv array (never through a shell), with a timeout, and only after an explicit user action.
- **Write paths are local-mode only.** Every backend write command first runs a guard that rejects remote mode with `仅本机模式支持写入`, and the UI hides those controls in remote mode (remote mode stays read-only). The complete list of write paths and side effects:

  | Path | What it runs on the local machine | Notes |
  |---|---|---|
  | **New task → form tab** | `hermes kanban --board <board> create --json --created-by flowlens [--body …] [--assignee …] [--project …] [--model <id> --provider <provider>] <title>` | argv array, 30 s timeout; optional model pinning only adds `--model/--provider` (no API keys read or stored) |
  | **New task → natural-language tab** | `hermes -z <instruction> -t kanban --ignore-rules -m <model> --provider <provider> --usage-file <tmp>` | 240 s timeout; kanban is the only toolset and the prompt forbids touching existing tasks; the created task is then verified with `hermes kanban show --json` and the temp usage file is deleted |
  | **New project** (typed into the project field, matches no active project) | `hermes project create <name> --board <board>` | argv array, 20 s timeout; part of the same explicit dialog submission; archived projects are excluded from matching |
  | **New board** (board menu → "New board…") | `hermes kanban boards create <slug> [--name <name>]` | argv array, 20 s timeout; kebab-case slug validation; local mode only |
  | **Drawer task actions** (`task_action`, local mode only) | `hermes kanban --board <b>` + one of `unblock <id> [--reason R]` · `block <id> [--kind K] <reason>` · `promote <id> [reason]` · `reassign <id> <profile> [--reclaim] [--reason R]` · `set-model <id> <model\|none> [--provider P]` · `edit <id> --priority <int>` · `archive <id>` | argv array, 30 s timeout, ≤500-char capped output; the UI requires two-step confirmation ("下一步" → "确认执行"); `archive` only archives and never passes `--rm` (permanent delete) |
  | **Canvas drag-to-link / delete edge** (`task_link` / `task_unlink`, local mode only) | `hermes kanban --board <b> link <parent> <child>` / `unlink <parent> <child>` | argv array, 30 s timeout; self-links, cycles and links into a running child are rejected by the CLI and surfaced as Chinese messages |
  | **Alert webhook** (Settings → Notifications, local mode only) | One `POST` to the user-configured webhook URL (Feishu / DingTalk / generic JSON) | Outbound network — see below; 5 s timeout |
  | **AI weekly summary** (Health check popup, local mode only) | `hermes -z <prompt> --ignore-rules [-m <model> [--provider <provider>]] --usage-file <tmp>` | 240 s timeout; only runs when the user clicks "生成周报"; the result is shown in the app only (not written to disk, not logged) |
  | **Single-task AI diagnosis** (Drawer → Overview → "AI 诊断", local mode only) | `hermes -z <prompt> --ignore-rules [-m <model> [--provider <provider>]] --usage-file <tmp>` | 240 s timeout; only runs when the user clicks the button; the prompt is built from that task's event summary plus the tail of its worker log (read-only from `kanban/boards/<board>/logs/<task_id>.log`, capped) and the reply is shown in the app only — not written to disk, not logged |
  | **Daily / weekly brief** (Settings → Brief, local mode only) | Markdown written to the user's Downloads folder as `FlowLens-简报-YYYYMMDD.md` via `save_text_export` | Optionally also pushed to the same webhook (first 3000 chars) |
  | **Exports** (PNG / SVG / Markdown / Mermaid / CSV / single-file HTML report) | Files written to the user's Downloads folder via `save_png_export` / `save_text_export` | Available in both local and remote mode; file names are sanitised, extension whitelist enforced, size capped, name collisions get a numeric suffix |

- **Outbound network is user-configured and opt-in.** The app phones home to nobody and uses no telemetry. There are exactly two outbound destinations:
  1. the remote Hermes URL the user enters in the connection dialog, and only while remote mode is selected;
  2. the alert webhook URL the user enters in Settings → Notifications (Feishu / DingTalk / generic JSON), and only while notifications are enabled — that is local-mode configuration. Only `http://` and `https://` URLs are accepted (other schemes are rejected), the request is a single JSON `POST` with a 5 s timeout, and nothing else is sent by that code path.
- **Credentials stay local.**
  - A remote Bearer session token is stored in the per-user settings file with mode `600` (`~/Library/Application Support/dev.laoliu.flowlens/settings.json` on macOS, `$XDG_CONFIG_HOME/flowlens/settings.json` on Linux, `%APPDATA%\FlowLens\settings.json` on Windows) — on macOS it is kept in the system Keychain instead and migrated out of `settings.json` on first load. The token never enters the web frontend (it only sees `hasToken`), never goes to `localStorage`, and is never logged.
  - A webhook URL usually embeds a bot token, so it is treated as a credential: it is stored only in the local `settings.json` (mode `600`); the settings form receives it from `notify_get` to display/edit it, but it is kept in memory only — never written to `localStorage`, never logged, and never shown in error messages. Error messages from the HTTP client are scrubbed — library errors (which would echo the URL) are replaced with short Chinese messages and any remaining URL text is redacted before being shown.
  - FlowLens never reads, shows or stores model-provider API keys. Model names offered in pickers come from the local Hermes configuration and the local `<base_url>/models` of a self-hosted provider.
- **What leaves the machine from the AI summary.** Nothing is uploaded by FlowLens itself: the prompt (current board / project progress, blocked tasks, bottlenecks and 7/30-day trend — `Node.usage` numbers included) is passed as argv to the local `hermes -z`, and Hermes then talks to whichever model provider the user has configured in Hermes. That provider sees the prompt content. The prompt is capped at 8000 characters and the reply is only rendered in the app. The same applies to the single-task AI diagnosis, whose prompt contains that task's event summary and log tail.
- **Multi-window is read-only.** Detached board / project windows (`open_board_window`) load the same read-only data through the same commands, receive no bearer token, do not write shared state, and never auto-generate briefs (so they cannot duplicate files in Downloads).
- **Local-only defaults.** Local mode reads `~/.hermes` directly; no server, socket, or port is opened by local mode.
- **Read-only query console (local mode only).** The `run_query` command executes a single `SELECT` against at most two read-only connections — the current board's `kanban.db` and the current profile's `projects.db` — and nothing else. The SQL is validated in Rust before it reaches SQLite: it must start with `SELECT`, may not contain `;` (multi-statement), and is rejected on a whole-word basis if it contains `PRAGMA`, `ATTACH`, `DETACH`, `VACUUM`, `LOAD_EXTENSION` or any write keyword (`INSERT`, `UPDATE`, `DELETE`, `DROP`, `ALTER`, `CREATE`, `REPLACE`, `REINDEX`, `ANALYZE`, `BEGIN`, `COMMIT`, `ROLLBACK`, `SAVEPOINT`, `RELEASE`). The connection is opened read-only with `PRAGMA query_only=ON`; results are hard-capped at 200 rows; a watchdog thread interrupts any statement still running after 2 seconds (`sqlite3_interrupt`). The UI hides the entry in remote mode and the command rejects remote requests with a Chinese message; results can only leave the app via the existing `save_text_export` CSV export into Downloads.
- **Bundled helper binaries are read-only.** The app bundle's `Contents/MacOS` also holds two helpers built from the same crate: `flowlens-bridge` (a JSON-lines command bridge used by the click-through walkthrough) and `flowlens-probe` (a headless data dumper used by fixtures). `flowlens-bridge` only exposes the existing read-only commands; every write command returns an error, and window / tray side effects are no-ops — so a walkthrough run cannot modify kanban data. Neither helper opens a listening socket or sends network traffic.
- **Click-through walkthrough harness (not shipped).** `app/e2e/clickthrough.mjs` is a developer tool kept in the repository, not part of the bundle. It serves the built `dist/` from a `127.0.0.1` ephemeral port, launches the locally installed Chrome in headless mode, and drives the real frontend against real data through `flowlens-bridge` over stdin/stdout (no Tauri window, no GUI automation, no writes). Its `report.json` and screenshots go only to the output directory you pass with `--out`.
- **Local operation audit log.** Every local-mode write listed in the table above appends one line to `<config dir>/audit.jsonl` (newest last, 200 entries kept, oldest dropped; overridable with `FLOWLENS_AUDIT_FILE`). Each record holds time, action name, target (board / task id / project), success flag and a clipped summary (≤120 chars, newlines flattened). It never stores the session token, the webhook URL (only the notifier kind, e.g. `feishu`), or full command output. The Settings → Audit tab reads and exports it as CSV; clearing it is local-mode only.
- **Native notifications are local only.** When running as the bundled app on macOS, FlowLens posts notifications through `UNUserNotificationCenter` (after the user grants the one-time system permission) so that clicking a notification can bring the main window forward and locate the task; the notification payload carries only the title/body already shown in the alert and the task id. If permission is not granted (or when running via bridge / probe / tests) it falls back to a local script-based notification. A small `notify.log` next to `audit.jsonl` records only init result, the authorization boolean and the clicked task id — never the notification text. Alert-rule hit history (latest 200) and the alert-rule definitions live in the WebView's `localStorage`, never in the backend config.
- **Floating island (FlowLens-54) stays read-only except one navigation action.** Alert entries come from the same read-only `get_flow` / `stall_scan` results already shown in the main window. Clicking one calls `island_open_task(id)`, which only hides the island, shows/focuses the main window and emits `fl:locate` — the same path as a clicked notification; it writes nothing to Hermes. Per-display island positions (`fl.island`, keyed by monitor name or geometry) live in the WebView's `localStorage` only.
- **Brief history (FlowLens-53) is local-only.** Each generated brief appends one record to `localStorage` (`fl.brief.hist`, latest 30): timestamp, manual/scheduled flag, daily/weekly, board/project names, the export path, counts, locally computed usage cost, and the brief Markdown itself (clipped to 8000 chars) for the expandable history list in Settings → Brief. The week-vs-last-week comparison (throughput / backlog / cost) is computed in memory from the already-loaded board data; nothing extra is fetched or sent.
- **Incremental log tail reads stay read-only.** For large boards, the task-log tab polls the same local `.log` file through `task_log` with a `from_offset` cursor and only reads the newly appended bytes (file size unchanged → no new bytes; file shrunk / rotated → re-read from the tail and flag `reset`; a single read is capped at the caller's `max_bytes`, and the in-memory buffer keeps the newest ≤512 KB, discarding the oldest lines). Nothing is written to the log file or elsewhere. Large-board aggregation (>400 nodes) and 200-per-frame event rendering happen purely in memory in the WebView; no extra data is persisted or transmitted.

## Reporting a vulnerability

Please do **not** open a public issue for security problems. Use GitHub's private vulnerability reporting on this repository (Security → Report a vulnerability), or contact the maintainer through GitHub. Include:

- affected version / commit,
- a minimal reproduction,
- impact (what an attacker could read or change).

You can expect an initial reply within a few days. Please give us a reasonable window to ship a fix before public disclosure.

## Scope notes

- FlowLens displays task titles, comments, and agent command output from the connected data source; protect the underlying data source as you would any local file.
- Remote mode talks to Hermes over HTTP(S) with a session token. Use TLS (or an SSH tunnel / private network) for remote hosts; FlowLens does not add encryption on top of the transport you configure.
- Webhook payloads are sent in cleartext to the URL you configure — use an `https://` webhook for anything sensitive. Note that the payload contains task titles and statuses of the alerts / brief you enabled.
- Exported files (PNG / SVG / Markdown / Mermaid / CSV / HTML report) and briefs contain your board data and are written to your Downloads folder without extra protection; handle them like any other local data export. The single-file HTML report contains no scripts and no external references.

## FlowLens-55 远程轻量体检（build47）

- 远程模式体检只调用远程只读接口 `GET /api/plugins/kanban/board?board=X&include_archived=1`（10 秒超时），仅取状态计数与延迟；不写任何远端数据、不读本机数据库 / 日志 / 磁盘。
- 远程不可得的项（僵尸 claim、孤儿 run、Gateway、磁盘）在界面上明确标「远程不可用」，不给假值、不参与健康分；远程模式其余只读守卫不变。

## FlowLens-56 ~ 60（2026-12-21）只读与数据边界

- 56 自适应卡死阈值：只读本机 `kanban.db` 的 `task_runs`（`outcome='completed'`、正时长、每人最近 30 条）算 P90，不写库、不改任何数据；阈值上下限写死，避免极端样本放大误报。
- 57 交付预测 / 回归检测：纯前端计算（`app/src/forecast.js`），输入仅当前 flow 内存数据 + 已拉取的趋势统计，不发网络请求、不落盘。
- 58 远程活跃 worker 停滞：只读 `GET /api/plugins/kanban/workers/active?board=<board>`（10 秒超时，仅本机模式触发体检时调用；远程模式下体检由配置的远程 API 自身提供）；接口失败标 `na` 不计分；没有心跳字段时明确声明「无心跳」，不推断。
- 59 告警确认：确认表只存本机 `localStorage`（`fl.acks.v1`，仅告警 key → 到期毫秒数，不含正文/凭据）；远程模式不外发。
- 60 体检摘要复制：文本只由当前体检报告拼出（健康分 + 异常项，detail 截断），只走剪贴板，不写文件、不联网。
- 写入侧功能（一键重派 / 急救）本轮明确不做，只读边界不变。

## 指挥中心阶段 1（2026-12-22）新外壳 · 纯 UI 只读

- 侧栏导航、指挥中心、待我处理（只读预览）、关注虚拟视图、Agent 页页签全部是只读展示：数据仍来自现有只读桥接命令（`get_flow` / `flow_rev` / `list_boards` / `list_projects` / `agents_overview` / `list_live` 等），不新增任何写入命令、不新增网络请求与遥测。
- 关注改为任务页虚拟视图（内存 `st.watchOnly`），不改 `fl.v1` 视图数据；侧栏折叠（`fl.sidebar`）与默认页（`fl.page`）只写本机 `localStorage`。
- 进入指挥中心默认复位为「当前项目」范围；只有显式「项目总览」（`O`）才读跨项目聚合。
- 远程模式仍只读；既有写入口（新建任务 / 抽屉操作 / 画布连线 / 告警外发 / AI 诊断 / AI 周报）位置或文案可能变了，权限口径（仅本机模式）不变。
- 只读不写库机械校验：`app/e2e/readonly-check.mjs` 把 `~/.hermes/kanban/` 复制到临时 `FLOWLENS_HOME`，回放走查记录的真实桥接调用（`bridge-calls.json`）后比对 4,683 个文件的 sha256 / size / mtime 全部一致，`kanban.db` 与 `-wal` 逐字节未变；SQLite `-shm` 是共享内存读缓存，只记录不判定。回放中 4 条未执行命令（`plugin:event|listen` ×3 属 e2e 桥未实现的事件订阅、`diagnose_task` ×1 属写/模型类）不涉及任何数据写入。

## 指挥中心阶段 2 第一批（2026-12-22）收件箱写动作 · 仅本机模式

- 收件箱跨看板汇总（`inbox_scan`）：只读各看板 `kanban.db`，复用卡死雷达判定，只收 `review` / `blocked` / `stalled` / `orphan`；`slow` 只是偏慢提示，不进「待我处理」；不写任何数据、不发网络请求。
- 写动作只在本机模式出现，全部经 Hermes 官方 CLI（argv 数组、不经 shell、不直连改库）：
  - 通过验收：`hermes kanban complete <id> [--result R] [--summary S]`，绝不传 `--force`（不覆盖在跑的认领）；
  - 打回：`hermes kanban reopen-review <id> --reason <原因>`。注：CLI 的 `request-changes` 只接受「正在跑的评审 run」，对停在 `review` 的任务会报 `not in an active review run`，故人工打回映射为 `reopen-review`（回到 ready/todo 并写 `CHANGES REQUESTED: <原因>` 评论）；
  - 评论：`hermes kanban comment <id> <文本>`（不改状态）。
- 前端调用前校验：打回原因、评论内容必填，纯空白/超长直接拒绝不截断；动作执行前二次确认；执行后轮询 + `get_flow` 回读状态核验，不一致时明确提示不假报成功；沿用既有本机写入审计（设置 → 审计，含动作与任务号）。
- 远程模式（远程 HTTP API）与浏览器预览下收件箱保持只读：不显示行内写按钮，点条目只跳任务详情。
- 只读机械校验重跑（2026-12-22，阶段 2 走查产物）：回放 176 条桥接调用（172 成功、4 条未执行：`plugin:event|listen` ×3、`diagnose_task` ×1），`~/.hermes/kanban/` 4,683 个文件 sha256 / size / mtime 全部一致、`diff: []`；`kanban.db` 与 `-wal` 逐字节未变，`-shm` 只记录不判定。
- 前端单测 410 / 410；Rust lib 193 passed / 0 failed / 3 ignored；走查 56 / 56、consoleErrors 0、桥接调用 176。

## 指挥中心阶段 2 第二批（2026-12-22）改派 / 需求对话提案 / 事件分页

- 收件箱行内「改派」（仅 `review` 与 `blocked` 条目；`running` 不给改派，改派要先释放租约）：`hermes kanban reassign <id> <to> [--reason R]`，目标只能从负责人名单选（含 `none` 取消指派）；执行后 `get_flow` 回读 `assignee`，与目标不一致会明确报警，不假报成功。
- 新建任务「需求对话」页签：需求文本 → `ai_summary`（`hermes -z` 一次性只读问答，禁用 kanban 写工具）输出严格 JSON 提案 → 前端 `parseProposal` 容错解析（去围栏、抠平衡 JSON、标题缺失判失败让用户重试或手填；模型给的负责人不在名单直接丢弃回落到表单选择）→ 提案字段可编辑、可写补充要求再改一版 → 点「确认创建」才走既有确定性 `create_task`（官方 CLI）；确认前不执行任何写命令、不落审计，取消不留痕。
- 事件分页：抽屉「事件」页签默认只铺最新 200 条，更早的点「加载更早（已加载 X / 共 Y）」按批追加；事件数据仍由 `get_flow` 一次返回（后端游标分页未做，属已知范围）。
- 只读机械校验重跑（2026-12-22，走查 56 / 56、`bridgeCallCount 173`）：回放 173 条桥接调用（169 成功、4 条未执行：`plugin:event|listen` ×3、`diagnose_task` ×1），`~/.hermes/kanban/` 4,688 个文件比对 `diff: []`（4,683 一致；`-shm` 只记不判；本次 0 条「新建 0 字节 `-wal`」占位记录——`readonly-check` 新增规则：SQLite 读打开原本无 `-wal` 的库可能建 0 字节 `-wal`，仅「新建且 0 字节」记而不判，非空/变化/删除仍算 diff）。

## 指挥中心阶段 2 第三批（2026-12-22）完成总结 / 复制为新任务

- `tasks.result` 透出为 `Node.result`（仅读；`TASK_COLS` 加 `coalesce(result,'')`，远程 JSON 用 `#[serde(default)]` + `js(v,"result")` 兼容缺字段）。只读，不新增写路径。
- 抽屉概览：已完成任务（或带 result）显示「完成总结」区块——验收结论 `result`、最近总结 `summary`、完成时间；非已完成任务维持原「最近总结」引用样式。
- 抽屉头部（仅本机模式）新增「复制为新任务」：把当前任务标题（前缀「副本·」）、正文（图数据截断上限 1500 字）、负责人预填进「新建任务」表单并切到表单页签；取消/关闭不写任何数据，点「创建任务」仍走既有 `create_task`（官方 CLI 二次确认链路）。
- 回归（2026-12-22）：前端单测 417 / 417；Rust lib 193 passed / 0 failed / 3 ignored（新增 result 映射断言）；走查 56 / 56、`bridgeCallCount 170`；只读校验回放 170 条（166 成功、4 未执行）、4,688 文件 `diff: []`。
