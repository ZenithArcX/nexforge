# NexForge — Project Status

- **Current Milestone:** M7 — External Catalog & Release Packaging (Complete)
- **Active Branch:** `master`
- **Last Verified Milestone:** `NF-018` (first production release build verified)

## Completed
- **NF-000** (`e813bd8`): Environment reconnaissance complete.
- **NF-001** (`6e18fac`): Repo control files (`.aiderignore`, `.aider.conf.yml`, `AGENTS.md`, `PROJECT_STATUS.md`, `NEXT_TASK.md`).
- **NF-002** (`8f871ff`): Root Rust workspace and `nf-core`.
- **NF-003** (`0c024b0`): `nf-config` (`AppPaths`, `AppConfig`).
- **NF-004** (`c8cf813`): `nf-events` (`AppEvent`, `EventSink`, `InMemoryEventSink`).
- **NF-005** (`871c3c9`): `nf-runtime` (`RuntimeKind`, `RuntimeInfo`, `detect_runtime`).
- **NF-006** (`7d41e98`): `nf-execution` (`ExecutionLimits`, `ExecutionRequest`, `ExecutionStatus`, `ExecutionResult`, `CodeExecutor`, `StubExecutor`).
- **NF-007** (`3018446`): `nf-evaluation` (`TestCase`, `TestCaseResult`, `EvaluationSummary`, `evaluate_output`, `summarize_results`).
- **NF-008** (`ac8dfce`): `nf-storage` (`SubmissionRecord`, `ProgressEntry`, `ProgressStore`, `InMemoryProgressStore`).
- **NF-009**: `nf-engine` (`SubmissionInput`, `SubmissionOutcome`, `submit_solution`).
- **NF-010**: `SqliteProgressStore` (`rusqlite` `0.32` bundled) in `nf-storage/src/sqlite.rs`.
- **NF-011**: `LocalPythonExecutor` in `nf-execution/src/python.rs` (isolated `-I`, piped stdin, capped drain threads, timeout kill).
- **NF-012**: Scaffolded `apps/desktop` (Vite + React + TS + Tauri 2) and wired `run_python_submission`.
- **NF-013**: Minimal Python runner UI verified live in Tauri window.
- **NF-014** (`d60e056`): Surfaced `stderr`, `exit_code`, and `duration_ms` in `TestCaseResult`, `TestCaseResultDto`, and UI.
- **NF-015** (`68e7af6`): Built-in multi-test-case catalog (`apps/desktop/src-tauri/src/catalog.rs`), `list_problems` / `run_catalog_submission`, and progress sidebar.
- **NF-016**: Editor UX polish (`Tab` 4-space indent, `Ctrl+Enter` run, full-width layout, inline `<code>` prompt rendering).
- **NF-017**: External JSON problem loading from `AppPaths::data_dir/problems` (`all_problems`, `find_problem_in`), overriding built-ins on matching IDs and skipping malformed files.
- **NF-018**: Updated bundle identifier to `com.nexforge.desktop` and built first release artifacts (`14M` binary, `4.2M` `.deb`, `86M` `.AppImage`).

## In Progress
- None.

## Blocked / Deferred
- `docker` install deferred until full container/sandbox isolation.
