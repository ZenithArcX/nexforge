# Next Task

- **ID:** NF-008
- **Milestone:** M4 — Persistence & Storage Contracts
- **Title:** Add `nf-storage` Crate (Submission & Progress Store Contracts)
- **Scope:**
  - Create `engine/crates/nf-storage` (`Cargo.toml` and `src/lib.rs`).
  - Add it to workspace `members` in root `Cargo.toml`.
  - Define minimal record structs (`SubmissionRecord`, `ProgressEntry`) and a `ProgressStore` trait with an `InMemoryProgressStore` implementation for unit tests.
  - Unit tests covering save/fetch, missing ID returning `None`, and overwriting existing progress cleanly.
  - Update `PROJECT_STATUS.md` and `NEXT_TASK.md` after verification.
- **Do NOT:**
  - Pull in `rusqlite`, `tokio`, `serde`, or external crates yet.
  - Write database files to disk yet.
- **Acceptance Criteria:**
  - `cargo check --workspace` succeeds.
  - `cargo test --workspace --lib` passes.
  - `git diff` reviewed and committed as `feat(NF-008): ...`.
