# FlowLens · live flow view for AI agent task boards

[![CI](https://github.com/zonghengliao/flowlens/actions/workflows/ci.yml/badge.svg)](https://github.com/zonghengliao/flowlens/actions/workflows/ci.yml) · [中文](README.md)

> FlowLens turns one project on an AI agent task board into a dependency flow chart. The first supported source is **Hermes kanban**; Codex / DeepSeek harnesses plug in later as adapters. Task status is colour-coded, and the task that is running right now shows the commands and work notes it has executed or is executing underneath its card.

Desktop app: macOS first (Tauri 2, Rust core + plain JS frontend), designed cross-platform for Windows / Linux. Read-only monitor: it never writes to the board it watches.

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

- **Input**: reads your local Hermes data directory read-only — `kanban/boards/<board>/kanban.db` (tasks, dependency links, runs, events) plus each profile's `state.db` (tool calls and notes inside worker sessions). Nothing is written back.
- **Output**: a dependency topology chart (nodes = tasks, edges = parent/child links, completed tasks included) and, under the running node, a live activity feed (commands / file patches / notes coloured by outcome).
- **Remote mode**: connect to a Hermes instance over its HTTP API with a Bearer session token (configured in the in-app connection dialog; token stored locally with mode 600, never shown in the UI). No SSH.
- **Collapse done**: consecutive completed tasks on a linear chain fold into one dashed "✓ N done" node you can click to expand (and re-collapse from the filter bar).
- **Export**: one click (or `E`) renders the whole visible chart — node cards, status pills, durations, the running task's activity tail — to a 2× PNG saved in your Downloads folder.
- **Island mode**: switch the window into a small always-on-top floating island you can drag anywhere (it snaps to top-centre and avoids the macOS notch) that shows running / failing sessions.

## Connection modes

| Mode | Transport | Notes |
|---|---|---|
| Local (default) | Direct read-only SQLite | Zero setup, works with the Gateway stopped |
| Remote | Hermes HTTP API (`/api/plugins/kanban/*`, `/api/sessions*`, `/api/profiles/sessions`) | Bearer session token; read-only |

See [`docs/07-连接本地与远程-Hermes.md`](docs/07-连接本地与远程-Hermes.md) for the endpoint list and known semantics differences between local and remote.

## Tests & CI

- `app/src-tauri/tests/probe_fixture.rs` builds a sanitized `~/.hermes`-shaped tree in a temp dir and drives the `flowlens-probe` binary through `FLOWLENS_HOME`: flow topology, boundary/orphan nodes, activity feed, live sessions, revision fingerprint, and read-only guarantees. It passes on a machine with no Hermes installed.
- GitHub Actions runs the frontend build, `cargo test --release --locked` on macOS / Ubuntu / Windows, and `cargo fmt --check`.
- Security posture: read-only, no telemetry — see [SECURITY.md](SECURITY.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Hard rules: read-only, no real board data or tokens in commits, no telemetry.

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

M0–M2 and most of M3 are done. Remaining in M3: SVG export, macOS signing/notarization (only if we distribute binaries), README screenshots. Done: PNG export (toolbar button or `E`), collapsing completed runs into a single "✓ N done" node, `prefers-reduced-motion`, keyboard shortcuts. After that: remote-mode gaps and Codex / DeepSeek harness adapters. Details in [`docs/04-路线图与验收.md`](docs/04-路线图与验收.md).

## License

[MIT](LICENSE) © 2026 zonghengliao
