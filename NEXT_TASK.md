# Next Task

- **ID:** NF-013
- **Milestone:** M5 — Real Integrations & Desktop Shell
- **Title:** Build Minimal Python Runner UI in `apps/desktop/src/App.tsx`
- **Scope:**
  - Replace the starter Vite page in `apps/desktop/src/App.tsx` with a lean code editor, stdin/expected-stdout inputs, a Run button invoking `run_python_submission`, and a results panel showing stdout, stderr, score, attempts, and completion state.
- **Do NOT:**
  - Add heavy UI component libraries or Monaco/CodeMirror yet—keep it a clean `<textarea>` MVP.
- **Acceptance Criteria:**
  - `npm run build` inside `apps/desktop` succeeds with zero TypeScript errors.
  - Launching `npx tauri dev` executes real Python code and persists scores across restarts.
