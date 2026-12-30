# NexForge — Project Status

- **Current Milestone:** M0 — Development Foundation
- **Active Branch:** `master`
- **Last Verified Commit:** (updated on commit of `NF-002`)

## Completed
- **NF-000** (`e813bd8`): Environment reconnaissance complete (Rust `1.100.0`, Cargo `1.100.0`, Node `v24.18.0`, Python `3.14.4`, `uv 0.13.17`, Ollama `0.40.26`, Aider `0.86.2`; `pnpm` and `docker` deferred). Base `.gitignore` committed.
- **NF-001** (`6e18fac`): Repo control files (`.aiderignore`, `.aider.conf.yml`, `AGENTS.md`, `PROJECT_STATUS.md`, `NEXT_TASK.md`).
- **NF-002**: Root Rust workspace (`Cargo.toml`, `Cargo.lock`) and `engine/crates/nf-core` crate (`NexForgeError`, `AppMetadata`, 1 passing unit test). Added `target/` to `.gitignore` and `pretty: false` / `show-model-warnings: false` to `.aider.conf.yml`.

## In Progress
- None.

## Blocked / Deferred
- `docker` install deferred until M3 (Execution Engine).
- `pnpm` optional until React/Tauri frontend scaffold.
