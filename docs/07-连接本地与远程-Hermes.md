# 07 · 连接本地 / 远程 Hermes

顶栏右侧「本地 / 远程」胶囊按钮 = 连接设置入口。弹窗两种模式：

## 本地 Hermes（默认）
- 直读本机 `~/.hermes/kanban/boards/<slug>/kanban.db` + `profiles/*/state.db`（只读连接 `mode=ro` + `query_only`，`PRAGMA data_version` 轮询）。
- 零配置，开箱即用。

## 远程 Hermes
- **只走 Hermes 自带 HTTP API，不用 SSH**。地址填对方机器 dashboard 根地址，例如 `http://192.168.1.10:59894`（桌面网关）或 `hermes serve --host 0.0.0.0 --port 59999`。
- 鉴权：`Authorization: Bearer <dashboard session token>`（`hermes serve` 可用 `HERMES_DASHBOARD_SESSION_TOKEN` 固定令牌）。
- 用到的端点：
  | 用途 | 端点 |
  |---|---|
  | 看板列表 | `GET /api/plugins/kanban/boards` |
  | 整板任务（含归档） | `GET /api/plugins/kanban/board?board=<slug>&include_archived=1` |
  | 项目列表 | `GET /api/plugins/kanban/projects?all_agents=true` |
  | 任务详情（runs/events/comments/links） | `GET /api/plugins/kanban/tasks/<id>?board=<slug>` |
  | 轮询指纹（轻量） | `GET /api/plugins/kanban/stats?board=<slug>` + `/workers/active?board=<slug>` + `/boards` |
  | 活动会话 | `GET /api/profiles/sessions?profile=all&order=recent&limit=200&archived=exclude&exclude_sources=cron` |
  | 执行流 | `GET /api/sessions/<id>/messages?profile=<p>&limit=500&order=oldest`，`GET /api/sessions/<id>?profile=<p>` |
- 执行流：在流图里由任务事件 `owner_admitted` 的 `payload.session_id` + `payload.db` 取 profile（`.../profiles/<profile>/state.db`），再走 HTTP 拉消息；`db` 是对方机器的本地路径，远程不读盘。
- 已知口径差异：
  - 远程没有 `PRAGMA data_version`，轮询指纹改为 `stats` 计数 + 活跃 worker + 看板计数的哈希；纯文案改动（如任务标题）不触发指纹，下个计数变化或切换项目时才刷新。
  - 远程 `/api/profiles/sessions` 的 `is_active` 是 300 s 活动窗口；「报错」按 `end_reason` 为 `error`/`failed` 判定（对方语义里很少有这个值，所以远程报错列表通常为空，不会乱报）。
  - 项目列表来自 `projects?all_agents=true`，没有 `board_slug`，所有看板都展示同一份项目列表。

## 安全
- 令牌只存在本机用户配置文件（权限 600），前端只拿 `hasToken`，不回显明文；不写进仓库、日志、`localStorage`。
  - macOS: `~/Library/Application Support/dev.laoliu.flowlens/settings.json`
  - Linux: `$XDG_CONFIG_HOME/flowlens/settings.json`
  - Windows: `%APPDATA%\FlowLens\settings.json`
  - 测试可整体覆盖：`FLOWLENS_SETTINGS=/path/to/settings.json`
- 「测试连接」只发一次 `GET /api/plugins/kanban/boards`，返回耗时 + 看板数；401 明确提示令牌无效。
- 切换模式后自动重载：清空流图/会话缓存 → 重新拉看板 → 项目 → 流程图（失败会弹出连接设置并显示错误原因）。

## 实现位置
- `app/src-tauri/src/settings.rs`：配置读写 + 前端视图（`hasToken`）。
- `app/src-tauri/src/remote.rs`：HTTP 客户端 + 各端点映射（Flow / flow_rev / list_live / test）。
- `app/src-tauri/src/lib.rs`：`remote_or_none()` 分派；新增 `get_settings` / `save_settings` / `test_connection`。
- 前端：`index.html`（顶栏 `#connBtn` + `#connMask` 弹窗）、`src/main.js`（`openConn/saveConn/reconnect/initData`）、`src/styles.css`（`.connbtn/.modal`）。
- 调试：`flowlens-probe test|rboards|rprojects|rflow|rrev|rlive`（环境变量 `FLOWLENS_REMOTE_URL` / `FLOWLENS_REMOTE_TOKEN`）。
