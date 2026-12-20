# Security Policy

## Design posture

- **Read-only.** FlowLens opens SQLite databases in read-only mode (`mode=ro`, `PRAGMA query_only=ON`) and never writes to the data source it monitors. The single write path is the explicit **New task** dialog on the Flow view (local mode only): it invokes the local Hermes CLI `hermes kanban --board <board> create --json --created-by flowlens …`, passing every field as an argv array (no shell), with a 30 s timeout; it never writes to any database file directly, and remote mode refuses it. The dialog also offers a natural-language **Hermes Agent** mode: the local `hermes -z … -t kanban --ignore-rules -m <model> --provider <provider>` is spawned with the user's instruction, kanban as the only toolset, and a prompt that forbids touching existing tasks; the created task is then verified with `hermes kanban show --json`. Models offered in the picker come from the local Hermes config; no API keys are read, shown or stored by FlowLens. When the user types a project name in the shared project field that matches no active project (by id, slug or name), FlowLens runs `hermes project create <name> --board <board>` (argv array, 20 s timeout) and binds the new project to that board before creating the task; this is part of the same explicit dialog submission, still local-mode only. Archived projects are excluded from the picker and from name matching. The form tab also offers an optional model picker: choosing a model (never required, default is "do not pin") adds `--model <id>` / `--provider <provider>` to that same argv array so the task card pins its worker model; no API keys are read or stored. The board switcher menu ends with a **New board** item: submitting its dialog runs `hermes kanban boards create <slug> [--name <name>]` (argv array, 20 s timeout, kebab-case slug validation) after explicit submission, local mode only; remote mode refuses it.
- **No telemetry.** The app phones home to nobody. Its only outbound request is to the remote Hermes URL the user enters in the connection dialog, and only when remote mode is selected.
- **Credentials stay local.** A remote Bearer session token is stored in the per-user application settings file with mode `600` (`~/Library/Application Support/dev.laoliu.flowlens/settings.json` on macOS, `$XDG_CONFIG_HOME/flowlens/settings.json` on Linux, `%APPDATA%\FlowLens\settings.json` on Windows). The token never enters the web frontend (it only sees `hasToken`), never goes to `localStorage`, and is never logged.
- **Local-only defaults.** Local mode reads `~/.hermes` directly; no server, socket, or port is opened by local mode.

## Reporting a vulnerability

Please do **not** open a public issue for security problems. Use GitHub's private vulnerability reporting on this repository (Security → Report a vulnerability), or contact the maintainer through GitHub. Include:

- affected version / commit,
- a minimal reproduction,
- impact (what an attacker could read or change).

You can expect an initial reply within a few days. Please give us a reasonable window to ship a fix before public disclosure.

## Scope notes

- FlowLens displays task titles, comments, and agent command output from the connected data source; protect the underlying data source as you would any local file.
- Remote mode talks to Hermes over HTTP(S) with a session token. Use TLS (or an SSH tunnel / private network) for remote hosts; FlowLens does not add encryption on top of the transport you configure.
