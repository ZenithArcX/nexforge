# Next Task

- **ID:** NF-017
- **Milestone:** M7 — External Catalog & Release Packaging
- **Title:** Load External JSON Problem Packs from `AppPaths::data_dir/problems`
- **Scope:**
  - Read optional `*.json` problem files from `AppPaths::data_dir/problems` and merge them with the built-in catalog so new drills can be added without recompiling Rust.
  - Keep `nf-*` crates untouched (`serde` stays strictly inside `apps/desktop/src-tauri`).
- **Acceptance Criteria:**
  - `cargo fmt --check`, `cargo check -p app`, `cargo test --workspace --lib`, and `npm run build` pass.
  - Dropping a valid JSON problem file into the problems folder makes it show up in the sidebar on launch.
