# NexForge — Project Status

- **Current Milestone:** M5 — Real Integrations & Desktop Shell
- **Active Branch:** `master`
- **Last Verified Milestone:** `NF-013` (end-to-end Tauri desktop app verified live)

## Completed
- **NF-000** (`e813bd8`): Environment reconnaissance complete (Rust `1.100.0`, Cargo `1.100.0`, Node `v24.18.0`, Python `3.14.4`, `uv 0.13.17`, Ollama `0.40.26`, Aider `0.86.2`; `pnpm` and `docker` deferred). Base `.gitignore` committed.
- **NF-001** (`6e18fac`): Repo control files (`.aiderignore`, `.aider.conf.yml`, `AGENTS.md`, `PROJECT_STATUS.md`, `NEXT_TASK.md`).
- **NF-002** (`8f871ff`): Root Rust workspace (`Cargo.toml`, `Cargo.lock`) and `engine/crates/nf-core` crate.
- **NF-003** (`0c024b0`, docs `d44487f`): Added `engine/crates/nf-config` (`AppPaths`, `AppConfig`).
- **NF-004** (`c8cf813`): Added `engine/crates/nf-events` (`AppEvent`, `EventSink`, `InMemoryEventSink`).
- **NF-005** (`871c3c9`): Added `engine/crates/nf-runtime` (`RuntimeKind`, `RuntimeInfo`, `detect_runtime`).
- **NF-006** (`7d41e98`): Added `engine/crates/nf-execution` (`ExecutionLimits`, `ExecutionRequest`, `ExecutionStatus`, `ExecutionResult`, `CodeExecutor`, `StubExecutor`).
- **NF-007** (`3018446`): Added `engine/crates/nf-evaluation` (`TestCase`, `TestCaseResult`, `EvaluationSummary`, `evaluate_output`, `summarize_results`).
- **NF-008** (`ac8dfce`): Added `engine/crates/nf-storage` (`SubmissionRecord`, `ProgressEntry`, `ProgressStore`, `InMemoryProgressStore`).
- **NF-009**: Added `engine/crates/nf-engine` (`SubmissionInput`, `SubmissionOutcome`, `submit_solution`).
- **NF-010**: Added `SqliteProgressStore` (`rusqlite` `0.32` with `bundled` feature) to `engine/crates/nf-storage/src/sqlite.rs`.
- **NF-011**: Added `LocalPythonExecutor` to `engine/crates/nf-execution/src/python.rs` (isolated `-I` Python subprocess, piped stdin, concurrent capped stdout/stderr drain threads, wall-clock timeout kill).
- **NF-012**: Scaffolded `apps/desktop` (Vite + React + TypeScript + Tauri 2) and wired `run_python_submission` IPC command into the root workspace.
- **NF-013**: Built minimal Python runner UI in `apps/desktop/src/App.tsx` and `App.css`; verified end-to-end execution, evaluation, and SQLite persistence in the live Tauri window.

## In Progress
- None.

## Blocked / Deferred
- `docker` install deferred until full container/sandbox isolation.
