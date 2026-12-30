# Next Task

- **ID:** NF-002
- **Milestone:** M0 — Development Foundation
- **Title:** Initialize Root Rust Workspace (`Cargo.toml`) & `nf-core` Crate
- **Scope:**
  - Root `Cargo.toml` (workspace resolver `2`, edition `2024` or compatible toolchain edition, pinned minimal dependencies).
  - Minimal `engine/crates/nf-core` library crate (basic error/metadata types + 1 unit test).
  - Update `PROJECT_STATUS.md` and `NEXT_TASK.md` after verification.
- **Do NOT:**
  - Create empty placeholder crates for every future module.
  - Scaffold React/Tauri UI yet.
- **Acceptance Criteria:**
  - `cargo check --workspace` succeeds.
  - `cargo test --workspace` passes.
  - `git diff` reviewed and committed as `feat(NF-002): ...`.
