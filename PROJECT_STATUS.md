# NexForge — Project Status

- **Current Milestone:** M1 — Core Engine
- **Active Branch:** `master`
- **Last Verified Commit:** `0c024b0` (`NF-003`)

## Completed
- **NF-000** (`e813bd8`): Environment reconnaissance complete (Rust `1.100.0`, Cargo `1.100.0`, Node `v24.18.0`, Python `3.14.4`, `uv 0.13.17`, Ollama `0.40.26`, Aider `0.86.2`; `pnpm` and `docker` deferred). Base `.gitignore` committed.
- **NF-001** (`6e18fac`): Repo control files (`.aiderignore`, `.aider.conf.yml`, `AGENTS.md`, `PROJECT_STATUS.md`, `NEXT_TASK.md`).
- **NF-002** (`8f871ff`): Root Rust workspace (`Cargo.toml`, `Cargo.lock`) and `engine/crates/nf-core` crate (`NexForgeError`, `AppMetadata`, 1 passing unit test). Added `target/` to `.gitignore` and `pretty: false` / `show-model-warnings: false` to `.aider.conf.yml`.
- **NF-003** (`0c024b0`): Added `engine/crates/nf-config` (`AppPaths` with XDG/`$HOME` fallback, `AppConfig` defaults, 4 passing unit tests).

## In Progress
- None.

## Blocked / Deferred
- `docker` install deferred until M3 (Execution Engine).
- `pnpm` optional until React/Tauri frontend scaffold.
