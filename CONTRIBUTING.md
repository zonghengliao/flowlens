# Contributing to FlowLens

Thanks for wanting to help. FlowLens is a small, read-only-by-default desktop monitor for AI agent task boards — issues and focused pull requests are both welcome.

## Ground rules

- **Read-only by design.** FlowLens must never write to the data source it watches (Hermes kanban / state DBs) directly. The only allowed write paths go through the local Hermes CLI as an argv array (never a shell), require an explicit user action, are **local-mode only**, and must be rejected with `仅本机模式支持写入` in remote mode. Any direct database write, hidden mutation, or write reachable from remote mode is a blocking review comment.
- **No secrets, no personal data.** Never commit API tokens, session tokens, webhook URLs, real task boards, home paths, or private hostnames. Tests must run against synthetic fixtures (see `app/src-tauri/tests/probe_fixture.rs`).
- **No telemetry.** The app makes no network calls except the remote Hermes URL and the alert webhook URL the user explicitly configures.

## Development setup

Prerequisites: Node 20+, pnpm, Rust stable, and the platform webview dependencies (see the CI workflow for the Ubuntu package list).

```bash
cd app
pnpm install
pnpm tauri dev        # run the desktop app against your local Hermes data
pnpm build            # frontend only (Vite build)
```

Rust tests (they build a synthetic `~/.hermes` fixture in a temp dir, so they pass on a machine **without** Hermes installed):

```bash
cd app/src-tauri
cargo test --release --locked
cargo fmt --all -- --check
```

Probe CLI for headless debugging:

```bash
cd app/src-tauri
cargo run --release --bin flowlens-probe -- boards
cargo run --release --bin flowlens-probe -- flow --board dev --project p_demo
```

To point the app or probe at a different data root, set `FLOWLENS_HOME=/path/to/.hermes`.

## Making a change

1. Keep the diff focused; one topic per PR.
2. Add or update a test in `app/src-tauri/tests/probe_fixture.rs` (or a `#[cfg(test)]` unit test) for data-layer changes.
3. Run `cargo fmt --all` and the full test suite above before opening the PR.
4. Describe **what changed** and **what a user can now see or do** in the PR body.
5. UI changes: include a screenshot or a short clip. Use synthetic/demo data, never a real board.

## Adding a new data source (adapter)

`hermes.rs` / `remote.rs` / `live.rs` are the current Hermes adapter. A new harness (Codex, DeepSeek, …) should live in its own module exposing the same shapes as `model.rs` (`Flow`, `Node`, `Edge`, `LiveData`) and shell out through `lib.rs` commands — do not fork the frontend per harness. Open an issue first so we can agree on the trait boundary.

## Commit messages

Conventional prefixes (`feat:`, `fix:`, `docs:`, `test:`, `chore:`) are appreciated; write the body in a way a reviewer can verify.

## License

By contributing you agree your work is released under the [MIT License](LICENSE).
