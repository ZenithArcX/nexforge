# Next Task

- **ID:** NF-015
- **Milestone:** M6 — Observability & Multi-Test Evaluation
- **Title:** Add Multi-Test-Case Problem Catalog & Progress Sidebar
- **Scope:**
  - Define a small built-in catalog of Python problems (each with multiple `TestCase`s).
  - Update `run_python_submission` (or add a catalog command) to run all test cases for the selected problem and load saved `ProgressEntry` badges from SQLite on startup.
  - Display the problem list with completion/best-score badges in `apps/desktop/src/App.tsx`.
- **Acceptance Criteria:**
  - `cargo fmt --check`, `cargo test --workspace --lib`, and `npm run build` pass.
  - Selecting a problem, running code, and restarting the app preserves completion badges and attempt counts.
