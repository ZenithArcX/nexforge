# Next Task

- **ID:** NF-009
- **Milestone:** M4 — Persistence & Storage Contracts (Integration)
- **Title:** Add `nf-engine` Crate (Submission Pipeline Coordinator)
- **Scope:**
  - Create `engine/crates/nf-engine` (`Cargo.toml` and `src/lib.rs`) depending only on local workspace crates (`nf-events`, `nf-execution`, `nf-evaluation`, `nf-storage`).
  - Add it to workspace `members` in root `Cargo.toml`.
  - Implement a minimal generic `submit_solution` pipeline function that:
    1. Emits `ExecutionStarted`.
    2. Runs each `TestCase` through a `&dyn CodeExecutor`.
    3. Grades output with `evaluate_output` and summarizes with `summarize_results`.
    4. Emits `ExecutionFinished`.
    5. Persists `SubmissionRecord` and updates `ProgressEntry` in `&dyn ProgressStore`.
  - Unit tests verifying end-to-end orchestration using `StubExecutor`, `InMemoryEventSink`, and `InMemoryProgressStore`.
  - Update `PROJECT_STATUS.md` and `NEXT_TASK.md` after verification.
- **Do NOT:**
  - Pull in external crates (`tokio`, `serde`, `rusqlite`, etc.) yet.
  - Execute untrusted code on the host.
- **Acceptance Criteria:**
  - `cargo check --workspace` succeeds.
  - `cargo test --workspace --lib` passes.
  - `git diff` reviewed and committed as `feat(NF-009): ...`.
