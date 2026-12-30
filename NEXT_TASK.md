# Next Task

- **ID:** NF-006
- **Milestone:** M3 — Execution Engine
- **Title:** Add `nf-execution` Crate (Execution Request/Result Contracts & Resource Limits)
- **Scope:**
  - Create `engine/crates/nf-execution` (`Cargo.toml` and `src/lib.rs`).
  - Add it to workspace `members` in root `Cargo.toml`.
  - Define shared contracts (`ExecutionRequest`, `ExecutionResult`, `ExecutionLimits`, `ExecutionStatus`, and `CodeExecutor` trait) so Practice Lab, Engineering Arena, and MNC OA can all share one engine later.
  - Add a simple `StubExecutor` for tests and unit tests validating default limits and request validation (reject empty source / zero timeout).
  - Update `PROJECT_STATUS.md` and `NEXT_TASK.md` after verification.
- **Do NOT:**
  - Execute untrusted user code on the host yet (no raw `python3 -c` runner until sandbox boundaries are in place).
  - Pull in `docker`, `tokio`, or other external crates yet.
- **Acceptance Criteria:**
  - `cargo check --workspace` succeeds.
  - `cargo test --workspace --lib` passes.
  - `git diff` reviewed and committed as `feat(NF-006): ...`.
