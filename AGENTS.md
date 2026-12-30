# NexForge — Agent Operating Rules

## Project Snapshot
- **Product:** NexForge — local-first, offline-capable AI programming & engineering studio.
- **Core Stack:** Rust + Tauri 2 (engine/desktop shell), React + TypeScript + Monaco (UI), SQLite (state), `uv`-managed Python runtimes, Ollama / OpenAI-compatible AI adapters.
- **Target OS:** Linux first (keep paths/traits cross-platform for later Windows support).

## Surgical Change Policy
1. Diagnose before modifying files. Fix the exact faulty file, not the whole repo.
2. Modify only files explicitly named in the active `NF-xxx` task scope.
3. Prefer small diff edits over full-file rewrites.
4. Do not refactor unrelated code or change public interfaces without explicit approval.
5. If extra files must change, STOP, explain why, list the files, and wait for approval.
6. Keep core crates decoupled: no circular crate deps, no direct shell commands from UI, AI providers behind a shared trait.
7. Never silently overwrite curated textbooks, tests, scoring rules, or user data.
8. Never commit or print secrets (`.env`, API keys).

## Verification & Done Rule
- Saying "Done" is not verification. Every task requires passing checks/tests, a reviewed `git diff`, updated `PROJECT_STATUS.md` & `NEXT_TASK.md`, and a Git commit with the task ID (`NF-xxx`).
