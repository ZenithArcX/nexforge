# Next Task

- **ID:** NF-005
- **Milestone:** M2 — Python Runtime Manager
- **Title:** Add `nf-runtime` Crate (Runtime Types & Local Detector)
- **Scope:**
  - Create `engine/crates/nf-runtime` (`Cargo.toml` and `src/lib.rs`).
  - Add it to workspace `members` in root `Cargo.toml`.
  - Define minimal runtime metadata types (`RuntimeKind`, `RuntimeInfo`) and a pure version-string parser + `std::process::Command` detector for `python3` and `uv` (read-only).
  - Unit tests covering version parsing (valid & malformed outputs) and struct behavior.
  - Update `PROJECT_STATUS.md` and `NEXT_TASK.md` after verification.
- **Do NOT:**
  - Download, install, or modify any Python runtimes on disk yet.
  - Add external crates (`reqwest`, `tokio`, etc.) yet.
- **Acceptance Criteria:**
  - `cargo check --workspace` succeeds.
  - `cargo test --workspace --lib` passes.
  - `git diff` reviewed and committed as `feat(NF-005): ...`.
