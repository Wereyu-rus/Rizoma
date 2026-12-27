# Fix #24 (import ID collision) and #23 (invisible toast)

**Key finding:** the UI does not use the shared import. `ModalsController.importBookFromFile` (`src/ui/modals.ts:1702-1796`) duplicates `applyBookImport`, so fixing only `bookIO.ts` would not fix the bug.

## Files

- [MOD] `src/storage/bookIO.ts:63-151`: ID regeneration, new result type
- [MOD] `src/storage/BrowserStorageAdapter.ts:206-208`, `src/storage/TauriStorageAdapter.ts:216-218`: return `.book`
- [MOD] `src/ui/modals.ts:1702-1796`: call `applyBookImport`; drop unused imports (12, 17)
- [MOD] `index.html:18`: remove `#toast` from the `display:none` list
- [MOD] `tests/tauri-adapter.test.ts:362-363`, `tests/windows-edge-cases.test.ts:156-162,206-207,219`: find nodes by text, not old ID
- [NEW] `tests/import-ids.test.ts`, `tests/toast.test.ts`

No changes to Rust, CSS, dependencies or `legacy/`.

## Signatures

```ts
interface ImportResult { book: Book; kind: "section" | "sections" | "graph"; count: number }
applyBookImport(lib: Library, jsonData: string, fallbackName?: string): ImportResult
// private: two passes over all imported books, before they are added to lib
regenerateIds(lib: Library, books: { oldBookId: string | null; book: Book }[], archive: ArchiveItem[]): void
```

## Steps: #24

1. Pass 1: recursively re-key nodes using the record key as old ID (SQLite inserts by key). Set key and `node.id` to a `genId()` value absent from a `Set` of all library and already issued IDs. Skip non-object nodes; tolerate missing `nodes`/`edges`.
2. Edges: remap `from`/`to` with that level's map, keep `style`, drop dangling edges.
3. Keep one `Map` per book for term marks; on duplicate old IDs the first in traversal order wins (as in `findNodeInBook`).
4. Pass 2, `termMarks`:
   - `{books}`: select the map by `targetBookId`.
   - Section/graph: use the only map (the export has no source book ID).
   - Target found: update `targetBookId`, `targetNodeId`, `targetPath`. Not found: leave the mark unchanged (external link).
5. `{books}` archive: remap fragment marks, assign new `genArchiveId()`. Fragment nodes already get new IDs on restore.
6. In `modals.ts`, pass the filename without `.json` as `fallbackName`. Then run one shared sequence: `store.path = []`, view, emoji filter, `applyView`, `render`, `scheduleSave`, `updatePinnedUI`. Choose the toast by `kind`; keep the existing `catch`.

## Steps: #23

7. Remove `#toast` from `index.html:18`. `tools.css:202-210` already has `opacity:0; pointer-events:none` and `.visible`; `dom.ts:50` needs no change.

## Tests

- `import-ids`, for both adapters; mocked Tauri `save_library` throws `UNIQUE constraint failed: nodes.id` on duplicate keys:
  - export, then import twice: all IDs unique, original book unchanged, hierarchy/edges/styles preserved, marks resolve inside the copy, a later save succeeds
  - external mark unchanged
  - `{books}` with identical node IDs and a cross-book mark
  - `{nodes, edges}`
- `toast` (stubbed `document`, fake timers): `.visible` added, removed after 1400 ms; `index.html` has no `display:none` rule for `#toast`; CSS has `.visible { opacity:1 }`.

## Validation

`pnpm test`, `pnpm typecheck`, `pnpm lint`, `cargo test`. Manually, in web and Tauri: export, import, edit, restart; toast visible.

## Out of scope

Repairing duplicates already stored in Web Lite libraries (they could still fail first migration to SQLite).
