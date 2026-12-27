---
name: token-saver-context
description: Strict directory exclusions and minimal file reading rules to prevent context bloat.
---

# Token Saver Context

- Never read, list, or search: `src-tauri/target/`, `src-tauri/gen/`, `node_modules/`, `dist/`, `RizomaVault/`, `.kilo/`, `.kilocode/`, `pnpm-lock.yaml`.
- Use `search_files` (ripgrep) to locate entry points instead of full `read_file`.
- In `src/i18n/`, during planning read only `types.ts` and `ru.ts`.
- Read only the minimum ranges needed; avoid whole-file dumps.
