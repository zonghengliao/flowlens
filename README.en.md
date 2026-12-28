# FlowLens · live flow view for AI agent task boards

[![CI](https://github.com/zonghengliao/flowlens/actions/workflows/ci.yml/badge.svg)](https://github.com/zonghengliao/flowlens/actions/workflows/ci.yml) · [中文](README.md)

> FlowLens turns one project on an AI agent task board into a dependency flow chart. The first supported source is **Hermes kanban**; Codex / DeepSeek harnesses plug in later as adapters. Task status is colour-coded, and the task that is running right now shows the commands and work notes it has executed or is executing underneath its card.

Desktop app: macOS first (Tauri 2, Rust core + plain JS frontend), designed cross-platform for Windows / Linux. Read-only monitor by default: it never writes to the board it watches; the only write paths (new task / project / board, drawer task actions, canvas linking, alert webhook, AI summary, brief file) are **local-mode only** and require an explicit user action — remote mode rejects them. See [SECURITY.md](SECURITY.md).

## Quick start

```bash
cd app
pnpm install            # first install: allow esbuild in pnpm approve-builds (already in pnpm-workspace.yaml)
pnpm tauri dev          # run against your local Hermes data (~/.hermes)
pnpm tauri build        # produce FlowLens.app + .dmg in src-tauri/target/release/bundle/
```

Build note for macOS 27: release must keep `strip = "none"` and the Darwin linker goes through `src-tauri/scripts/linkwrap.py` (works around the ld-27200 Mach-O string-pool alignment bug). See `docs/05-工程落地记录.md` §5.

Point the app at a different data root with `FLOWLENS_HOME=/path/to/.hermes`.

## What it does

- **Input**: reads your local Hermes data directory read-only — `kanban/boards/<board>/kanban.db` (tasks, dependency links, runs, events) plus each profile's `state.db` (session token usage, tool calls and notes inside worker sessions). Board ids are validated as a single path component and existing databases are canonicalised to stay under the Hermes home (symlink escapes are rejected). Nothing is written back except the explicit local-mode write paths listed in [SECURITY.md](SECURITY.md). The data root resolves the platform home (`USERPROFILE` first on Windows, `HOME` first on Unix) and honours `FLOWLENS_HOME`; every Hermes CLI call strips inherited worker-identity variables and maps `FLOWLENS_HOME` to `HERMES_KANBAN_HOME`.
- **Output**: a dependency topology chart (nodes = tasks, edges = parent/child links, completed tasks included) and, under the running node, a live activity feed (commands / file patches / notes coloured by outcome).
- **Views**: flow chart ↔ timeline (Gantt) toggle; four layouts (chain / layered / swimlane / radial); critical path always highlighted; collapse done; minimap.
- **Task drawer**: token usage & cost (`Node.usage`: input / output / cache read / write / reasoning + `costUsd`), workspace git snapshot (branch, HEAD, last commit, dirty files, +/- lines), upstream / downstream links, and — **local mode only** — task actions (unblock / promote / block / reassign / set model / set priority / archive) with two-step confirmation. On Windows, workspace links build valid `file:///C:/...` drive URLs or `file://server/share/...` UNC URLs (spaces, CJK and `#` are percent-encoded). Detached windows hide the task-action area and canvas editing.
- **Insights (`I`)**: bottlenecks and rework clusters, 7/30-day throughput trend with cycle-time median / P90 and a backlog curve, model & usage breakdown, plus an on-demand AI weekly summary (local `hermes -z`, local mode only). Delivery forecast and regression detection always use their own **30-day bucket window** (29 complete days after excluding today, independent of the 7/30-day display toggle): ETA uses the latest 7 complete days, and regression compares the latest 3 complete days with up to 7 prior complete days (minimum 4-day baseline). Pure frontend computation, no requests, nothing persisted.
- **Command centre shell (read-only, stage 1)**: collapsible sidebar with 7 entries (Command centre / Tasks / Agents / Inbox / Insights / Activity / Settings; auto-collapsed under 1280 px), landing page = Command centre (progress counters, signals, per-block jumps, portfolio scope via `O`); Inbox is a read-only preview of items waiting on you (approval / blocked / possibly stalled) that jumps to the task drawer; the watch list is now a virtual filter on the Tasks page (`W`); live sessions toggle from the toolbar or `L` inside the Agents page; the read-only SQL console lives under Settings → Advanced. Inbox now aggregates across boards (review / blocked / stalled / orphan items with filters); in local mode it supports inline write actions (approve / request changes / comment) through the official Hermes CLI with two-step confirmation and a post-write state read-back — remote mode stays read-only. New-task dialog, requirement proposals and drawer completion-summary / event paging are the remaining stage-2 items.
- **Filtering & navigation**: assignee / priority / created-in-last-7-30-days / failure-count filters, saved views, cross-board overview (`O`, Command centre portfolio scope), global search (`G`), watch filter (`W`), alerts & rules (`N`), ⌘K command palette, refresh interval 1.5–30 s or paused, multi-window (detach a board / project). **Detached windows are read-only on both ends**: the frontend hides new-task / new-board / new-project / task-action / inbox-write / canvas-link entries and guards the submit paths, while all eight backend Hermes write commands reject any window whose label is not `main` (`win-*` and `island` included). Stale flow responses are discarded by request generation + target snapshot, so switching board / project never lets an old response overwrite the new view.
- **Remote mode**: connect to a Hermes instance over its HTTP API with a Bearer session token (configured in the in-app connection dialog; token stored locally with mode 600 or in the macOS Keychain, never shown in the UI). No SSH. The saved token is bound to its origin (scheme + host + port): changing host / port / scheme clears it (and the Keychain entry) unless a new token is entered, and "Test connection" refuses to reuse a saved token across origins. Plain `http://` is accepted without an extra acknowledgement only for strict loopback hosts (`localhost`, `*.localhost`, valid `127.0.0.0/8` IPv4, `::1`); names such as `127.evil.com` require the explicit insecure-connection checkbox. Execution feeds request the latest 500 messages (`order=latest`) and restore chronological order before reducing them; local feeds also read the latest 500 and look back for the matching assistant `tool_call` if the window starts on a tool result. Remote per-task detail fetches are bounded to 4 concurrent requests while preserving result order and the existing error semantics.
- **Export**: PNG (`E`), SVG (`⇧E`), Markdown snapshot (`⇧M`), Mermaid, CSV (12 columns) and a self-contained single-file HTML report (inline CSS + SVG, no scripts, no external links) saved to your Downloads folder (platform home resolution, so Windows uses `USERPROFILE\Downloads`) — available in both local and remote mode. Every export is capped at 8 MB (PNG base64 input is length-checked before decoding and the decoded bytes are checked again; text exports are checked before any file is written), file names are sanitised against traversal / spaces, and only the `.png` / `.svg` / `.md` / `.mmd` / `.csv` / `.html` extensions are accepted.
- **Alerts & briefs (local mode only)**: webhook notifications for Feishu / DingTalk / generic JSON with quiet hours and a minimum interval; a daily / weekly Markdown brief written to Downloads (`FlowLens-简报-YYYYMMDD.md`) with optional webhook push. System notifications use macOS `UNUserNotificationCenter` (with an `osascript` fallback), Linux `notify-send`, or on Windows a fixed PowerShell `NotifyIcon` script invoked with `-EncodedCommand` where title / body travel only through environment variables (no script or command-line interpolation); an unavailable notifier returns an explicit error. External links are restricted to `http(s)` / well-formed `file` URLs without quotes, angle brackets, backticks or backslashes, and on Windows are opened with `ShellExecuteW` rather than `cmd /C start`.
- **Island mode & tray**: a small always-on-top floating island (progress ring, current task, running count, blocked / error dots; snaps to top-centre and avoids the macOS notch) plus a system tray menu showing the running task count.
- **Canvas linking (local mode only, main window only)**: drag a node onto another to create a parent/child link, click an edge to remove it (via the local `hermes kanban link / unlink`). Remote mode, browser preview and detached windows are all read-only for linking.
- **Natural-language card creation (local mode, main window only)**: the Agent runs with the kanban toolset; FlowLens takes a read-only SQLite snapshot of the whole board before and after the call and fails closed unless exactly one new card was added with the id verified by `kanban show --json`, while every existing task row, dependency link, comment, event and run row is unchanged (new side rows may only belong to the verified task). Validation failures return an explicit Chinese error and never attempt an automatic rollback. Hermes CLI calls share one subprocess helper: stdout / stderr are drained concurrently (no pipe-buffer deadlock), and timeouts kill the whole process group on Unix or the process tree with `taskkill /T /F` on Windows.

## Connection modes

| Mode | Transport | Notes |
|---|---|---|
| Local (default) | Direct read-only SQLite | Zero setup, works with the Gateway stopped |
| Remote | Hermes HTTP API (`/api/plugins/kanban/*`, `/api/sessions*`, `/api/profiles/sessions`) | Bearer session token; read-only |

See [`docs/07-连接本地与远程-Hermes.md`](docs/07-连接本地与远程-Hermes.md) for the endpoint list and known semantics differences between local and remote.

## Tests & CI

- `app/src-tauri/tests/probe_fixture.rs` builds a sanitized `~/.hermes`-shaped tree in a temp dir and drives the `flowlens-probe` binary through `FLOWLENS_HOME`: flow topology, boundary/orphan nodes, activity feed, live sessions, revision fingerprint, and read-only guarantees. It passes on a machine with no Hermes installed.
- Local verification baseline (2026-12-28): `cd app && pnpm test:js` → 549 passed / 0 failed; `pnpm build` succeeds. `cd app/src-tauri && cargo fmt --check && cargo clippy --locked --lib --bins -- -D warnings && cargo test --locked` → fmt / clippy clean, 276 passed / 0 failed / 3 ignored (lib 268 + 3 ignored, bridge 1, audit_record 1, probe_fixture 6). Not yet verified: installing and walking through on real Windows / Linux machines, or against a real remote Hermes instance (remote contracts were exercised with a local mock HTTP server).
- GitHub Actions runs the frontend build, `cargo test --release --locked` on macOS / Ubuntu / Windows, and `cargo fmt --check`.
- Security posture: read-only by default, no telemetry, writes only in local mode — see [SECURITY.md](SECURITY.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Hard rules: read-only by default (any write path must be local-mode only and reject remote mode), no real board data or tokens in commits, no telemetry.

## Docs map

| File | Content |
|---|---|
| [`docs/00-事实核查.md`](docs/00-事实核查.md) | Verified facts before coding: where the data lives, schema, status enums, run→session mapping |
| [`docs/01-PRD.md`](docs/01-PRD.md) | Product definition, scenarios, feature list, out of scope |
| [`docs/02-技术设计.md`](docs/02-技术设计.md) | Tech choices (Tauri 2 + Rust + vanilla JS), data layer, live refresh, cross-platform design |
| [`docs/03-视觉与交互规范.md`](docs/03-视觉与交互规范.md) | Layout, node card anatomy, status colour tokens, activity item rules, interaction |
| [`docs/04-路线图与验收.md`](docs/04-路线图与验收.md) | M0–M4 milestones, acceptance checks, risks, progress checklist |
| [`docs/05-工程落地记录.md`](docs/05-工程落地记录.md) | Actual Tauri project structure, command surface, build pitfalls, measurements |
| [`docs/06-活动会话与灵动岛.md`](docs/06-活动会话与灵动岛.md) | Running / failing session rules, sidebar UI, island window behaviour |
| [`docs/07-连接本地与远程-Hermes.md`](docs/07-连接本地与远程-Hermes.md) | Connection settings: local read-only vs remote HTTP API |

(The docs are in Chinese.)

## Roadmap

M0–M3 and the M4 scope (remote node, light intervention, multi-board overview) are delivered — features 01–28 are in. Remaining: macOS signing / notarization (only if we distribute binaries), README screenshots, and an on-device walkthrough on Windows / Linux (CI already builds and tests all three platforms). Remote mode does not expose git snapshots, task actions, the AI summary, per-turn failure detail or some usage fields; the UI shows empty states there. Details in [`docs/04-路线图与验收.md`](docs/04-路线图与验收.md) and [`docs/07-连接本地与远程-Hermes.md`](docs/07-连接本地与远程-Hermes.md).

## License

[MIT](LICENSE) © 2026 zonghengliao
