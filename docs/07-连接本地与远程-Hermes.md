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
  - 远程没有 `PRAGMA data_version`，轮询指纹为 `stats` 计数 + 活跃 worker + 看板计数 + 看板 `latest_event_id` 的哈希；事件号最多 20 秒拉一次 `/api/plugins/kanban/board`，任务改标题等纯文案编辑也能在约 20 秒内刷新。
  - 远程 `/api/profiles/sessions` 的 `is_active` 是 300 s 活动窗口；Hermes HTTP API 不暴露 `session_admissions`，远程无法可靠判定失败回合，故报错会话仅在本地模式显示，远程活动会话面板会明确提示「远程接口不提供失败回合明细」。
  - 项目列表来自 `projects?all_agents=true`（没有 `board_slug`），按「看板元数据 `project_id` + 该看板任务里出现的 `project_id`」过滤后再展示，不再把全部项目铺到每个看板。

## 安全
- macOS 令牌存系统 Keychain（service `dev.laoliu.flowlens.remote`，account `remote-token`），`settings.json` 只留模式与地址且权限 600；旧配置里的明文令牌在首次加载时自动迁进 Keychain。前端只拿 `hasToken`，不回显明文；不写进仓库、日志、`localStorage`。Linux/Windows 仍写配置文件。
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
