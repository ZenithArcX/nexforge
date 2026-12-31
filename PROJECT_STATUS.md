# NexForge — Project Status

- **Current Milestone:** M7 — External Catalog & Release Packaging (Complete)
- **Active Branch:** `master`
- **Last Verified Milestone:** `NF-020` (catalog metadata, sidebar filters, and starter reset verified via `cargo test` and desktop build)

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
- **NF-019**: Hidden test cases end to end — `TestCaseResult` carries `stdin`/`expected_stdout`/`hidden`, `nf-engine` copies them through, external problem JSON accepts an optional `hidden` flag, `TestCaseResultDto` masks stdin/expected stdout and blanks actual stdout for hidden cases, and the UI shows a masked "Hidden test case" badge while rendering expected-vs-actual panels for visible failures.

- **NF-020**: Catalog metadata & sidebar filters — `CatalogProblem` and `ProblemSummaryDto` carry `topic`/`difficulty` (external JSON defaults to `general`/`easy` via serde defaults), the sidebar gained a search box plus difficulty/topic filter pills, a `n / total solved` counter with progress bar, per-card topic/difficulty tags, and a "Reset starter" button that restores the problem's `starter_code`; Tab indent, `Ctrl+Enter`, hidden-case masking, and expected-vs-actual panels are unchanged.
- **NF-028**: Real P0 System Diagnostics + Settings — `get_diagnostics` (private Tauri command) probes `python3 --version`, resolves the interpreter from `PATH`, reports catalog count, external problems dir, and SQLite path/existence/size; `SystemDiagnostics.tsx` renders runtime/storage/catalog/AI cards with a `Re-check` button; `Settings.tsx` persists theme, editor font size (12–20px), tab size (2/4), and AI endpoint/model under `nexforge_settings_v1` with a reset action; `App.tsx` applies `--editor-font-size`/`--editor-tab-size`, shares the live `python_healthy` flag with the rail pill and Home card, and routes both screens instead of placeholders.
- **NF-029**: Academy textbook & dual-depth reader — `academyData.ts` seeds four chapters (variables/memory, lists vs tuples, dicts/hash tables, functions/stack frames) each with a `simple` reading (analogy + beginner pitfall + runnable example) and a `deep` reading (CPython internals + per-chapter glossary); `Academy.tsx` renders a 240px chapter list with `nexforge_academy_done_v1` completion ticks beside an independent-scroll reader with `Simple (Human)` / `Deep Dive (Senior)` / `Glossary` tabs, a `.editor-highlight` overlay editor wired to `run_custom_stdin` via `Run Example`, `Mark Complete`, `Prev`/`Next`, and an import-path note for `~/.local/share/nexforge/academy/`; `App.tsx` routes the screen instead of its placeholder.

- **NF-030**: AI Mentor + four more Academy chapters — `ask_ai_mentor` (private Tauri command) relays one chat turn through `python3 -I -c` using only `urllib.request`/`json`, with the JSON payload streamed over stdin so prompts and API keys never reach the process argument list; it speaks Ollama `/api/chat` or OpenAI-compatible `/chat/completions` (optional `Authorization: Bearer`), applies a 30s request timeout inside the bridge plus a 40s outer guard, and returns human-readable errors for unreachable servers, non-JSON replies, and empty content. Settings grew `aiProvider`/`aiApiKey` (persisted in `nexforge_settings_v1`, key typed as a masked password and never surfaced in diagnostics), with a `llama3.2` default; `AiMentor.tsx` adds mode pills (Teacher/Senior Engineer/Debugger/Code Reviewer), collapsible context preview with an exact-payload block, fenced-code cards with `Copy`, quick-start chips, and a provider/model indicator that deep-links to Settings. `academyData.ts` gained chapters 5–8 (iterators/generators, comprehensions vs map, exceptions/tracebacks, decorators/closures). The rail's AI pill now reflects the configured provider and model.

## In Progress
- **NF-021**: Release packaging polish (install the built `.deb` locally, shrink the binary via `strip`/LTO, add app icons).

## Blocked / Deferred
- `docker` install deferred until full container/sandbox isolation.
