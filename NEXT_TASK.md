# Next Task

- **ID:** NF-003
- **Milestone:** M1 — Core Engine
- **Title:** Add `nf-config` Crate (App Paths & Runtime Config)
- **Scope:**
  - Create `engine/crates/nf-config` (`Cargo.toml` and `src/lib.rs`).
  - Add it to workspace `members` in root `Cargo.toml`.
  - Provide OS-aware base data/config path resolution (Linux XDG defaults) and a basic config struct with defaults + unit tests.
  - Update `PROJECT_STATUS.md` and `NEXT_TASK.md` after verification.
- **Do NOT:**
  - Add heavy dependencies or read/write real files outside temp test dirs yet.
  - Scaffold React/Tauri UI yet.
- **Acceptance Criteria:**
  - `cargo check --workspace` succeeds.
  - `cargo test --workspace` passes.
  - `git diff` reviewed and committed as `feat(NF-003): ...`.
