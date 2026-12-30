# Next Task

- **ID:** NF-007
- **Milestone:** M3 — Execution Engine
- **Title:** Add `nf-evaluation` Crate (Test-Case Evaluation & Scoring Contracts)
- **Scope:**
  - Create `engine/crates/nf-evaluation` (`Cargo.toml` and `src/lib.rs`).
  - Add it to workspace `members` in root `Cargo.toml`.
  - Define `TestCase` (`id`, `stdin`, `expected_stdout`, `hidden: bool`), `TestCaseResult` (`test_id`, `passed`, `status`, `actual_stdout`), and `EvaluationSummary` (`passed_count`, `total_count`, `score_percent`).
  - Provide a pure `evaluate_output(expected: &str, actual: &str) -> bool` helper (trimmed line endings / trailing whitespace) and a `summarize_results(&[TestCaseResult]) -> EvaluationSummary` helper.
  - Unit tests covering exact match, trailing newline tolerance, mismatch, empty test list (0% without dividing by zero), and mixed pass/fail summary.
  - Update `PROJECT_STATUS.md` and `NEXT_TASK.md` after verification.
- **Do NOT:**
  - Pull in `tokio`, `serde`, or external crates yet.
  - Execute untrusted Python code on the host.
- **Acceptance Criteria:**
  - `cargo check --workspace` succeeds.
  - `cargo test --workspace --lib` passes.
  - `git diff` reviewed and committed as `feat(NF-007): ...`.
