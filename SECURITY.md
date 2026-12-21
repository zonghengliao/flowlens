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
- **Bundled helper binaries are read-only.** The app bundle's `Contents/MacOS` also holds two helpers built from the same crate: `flowlens-bridge` (a JSON-lines command bridge used by the click-through walkthrough) and `flowlens-probe` (a headless data dumper used by fixtures). `flowlens-bridge` only exposes the existing read-only commands; every write command returns an error, and window / tray side effects are no-ops — so a walkthrough run cannot modify kanban data. Neither helper opens a listening socket or sends network traffic.
- **Click-through walkthrough harness (not shipped).** `app/e2e/clickthrough.mjs` is a developer tool kept in the repository, not part of the bundle. It serves the built `dist/` from a `127.0.0.1` ephemeral port, launches the locally installed Chrome in headless mode, and drives the real frontend against real data through `flowlens-bridge` over stdin/stdout (no Tauri window, no GUI automation, no writes). Its `report.json` and screenshots go only to the output directory you pass with `--out`.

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
