# NexForge

NexForge is a local-first, offline Python practice studio for Linux. A plain
Rust engine runs and grades submissions; a Tauri 2 desktop shell wraps a React
+ TypeScript UI. No accounts, no network calls, no telemetry — everything lives
on your machine.

## What it does

- **Run and grade Python locally.** Each submission is executed once per test
  case and scored on stdout match (line endings and trailing whitespace are
  normalized).
- **Hidden test cases.** Marked cases never reach the UI: stdin and expected
  stdout are masked, and only the pass/fail verdict plus stderr are shown.
- **Custom stdin scratchpad.** Run arbitrary source against your own stdin
  without recording an attempt.
- **Editor quality of life.** Syntax highlighting (comments, strings, keywords,
  builtins, numbers) on a synced overlay layer, line-number gutter, auto-close
  pairs, smart `Enter` indent, `Tab` = 4 spaces, `Backspace` indent dedent,
  `Ctrl+/` comment toggle, `Ctrl+Enter` run, and per-problem drafts persisted in
  `localStorage`.
- **Safe-ish execution boundaries.** On Unix the child leads its own process
  group (std `process_group(0)`, i.e. `setsid` behavior) so a timeout kills
  forked grandchildren, an inline bootstrap applies a 256 MiB
  `RLIMIT_AS` cap, output capture is capped, and interpreters run under `-I`.

## Architecture

```
apps/desktop            Tauri 2 shell + React/TypeScript UI
engine/crates/nf-core       app metadata
engine/crates/nf-config     XDG paths and AppConfig
engine/crates/nf-events     AppEvent + EventSink
engine/crates/nf-runtime    Python runtime detection
engine/crates/nf-execution  ExecutionLimits/Request/Result, LocalPythonExecutor
engine/crates/nf-evaluation output normalization and scoring
engine/crates/nf-storage    SubmissionRecord/ProgressEntry + SQLite store
engine/crates/nf-engine     submit_solution pipeline coordinator
```

Eight small `nf-*` crates with plain-std contracts and no async runtime; only
`nf-storage` links a third-party crate (`rusqlite`, bundled SQLite). The UI
never shells out — every execution goes through `CodeExecutor`. Submissions and
progress are persisted to `~/.local/share/nexforge/nexforge.db`.

## Requirements

- Linux (the executor's process-group and memory-cap behavior is Unix-only)
- Rust 1.92+ and Cargo
- Node.js 20+ with npm
- `python3` on `PATH`
- Tauri's Linux build dependencies (WebKitGTK, `libayatana-appindicator`, etc.)

## Development

```bash
npm --prefix apps/desktop install
npm --prefix apps/desktop run build          # typecheck + build the frontend
cd apps/desktop && npx tauri dev             # launch the desktop app (dev server)
```

## Packaging

```bash
cd apps/desktop
npx tauri build --bundles deb
```

The release profile in the root `Cargo.toml` (`opt-level = "z"`, `lto = true`,
`codegen-units = 1`, `strip = true`) keeps the binary small. Artifacts land in
`apps/desktop/src-tauri/target/release/bundle/`:

- `deb/nexforge_0.1.0_amd64.deb`

Install it locally with `sudo apt install ./nexforge_0.1.0_amd64.deb`.

## External problem packs

Drop JSON files into `~/.local/share/nexforge/problems/` to add problems
(filename order, malformed files are skipped with a warning). A file whose `id`
matches a built-in problem replaces it in place.

```json
{
  "id": "external-echo",
  "title": "Echo",
  "prompt": "Print the line read from stdin.",
  "starter_code": "print(input())\n",
  "topic": "strings",
  "difficulty": "easy",
  "hint": "`input()` reads one line.",
  "test_cases": [
    { "id": "tc-1", "stdin": "hi\n", "expected_stdout": "hi\n" },
    { "id": "tc-2", "stdin": "secret\n", "expected_stdout": "secret\n", "hidden": true }
  ]
}
```

`topic` defaults to `general`, `difficulty` to `easy`, `hint` to empty, and
`hidden` to `false`.

## Tests

```bash
cargo test --workspace --lib
npm --prefix apps/desktop run build
```

## Status

Active development; see `PROJECT_STATUS.md` and `NEXT_TASK.md` for the current
milestone and next task.
