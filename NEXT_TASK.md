# Next Task

- **ID:** NF-004
- **Milestone:** M1 — Core Engine
- **Title:** Add `nf-events` Crate (Internal Event Types & Bus Contract)
- **Scope:**
  - Create `engine/crates/nf-events` (`Cargo.toml` and `src/lib.rs`).
  - Add it to workspace `members` in root `Cargo.toml`.
  - Define minimal typed internal event enum (`AppEvent` covering runtime/execution/learning lifecycle stubs) and a lightweight event sink trait + in-memory test collector with unit tests.
  - Update `PROJECT_STATUS.md` and `NEXT_TASK.md` after verification.
- **Do NOT:**
  - Pull in `tokio` or async runtimes yet.
  - Scaffold React/Tauri UI yet.
- **Acceptance Criteria:**
  - `cargo check --workspace` succeeds.
  - `cargo test --workspace` passes.
  - `git diff` reviewed and committed as `feat(NF-004): ...`.
