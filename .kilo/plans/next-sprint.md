# Next sprint: цвет связей, свои шаблоны, обучение

## Решения
- `src/canvas/` нет: рендер в `src/ui/canvas.ts`. Стрелок сейчас нет, красим линию; наконечники вне объёма.
- Цвет лежит в `edge.style.color`: копирование, архив, импорт и undo уже переносят `style`.
- Шаблоны лежат в `Library.userTemplates`: попадают в бэкапы, а в обучении изолируются вместе с библиотекой. В undo не входят.
- Обучение подменяет `store.library` в памяти; запись на диск закрыта в `Store`.

## Файлы
- [MOD] `src/domain/{types,constants,library}.ts`, `src/storage/libraryNormalize.ts`
- [MOD] `src/state/store.ts`
- [MOD] `src/ui/{canvas,panels,modals,page,viewport,onboarding,app}.ts`, `src/ui/styles/{base,onboarding}.css`, `index.html`
- [MOD] `src/i18n/{types,ru,en}.ts`
- [MOD] `src-tauri/migrations/001_schema.sql`, `src-tauri/src/db.rs`
- [MOD] `docs/DATA_SCHEMA.md`, `tests/onboarding.test.ts`
- [NEW] `src/ui/tutorialScene.ts`, `tests/{edge-color,user-templates,tutorial-sandbox}.test.ts`

## Типы
```ts
interface EdgeStyle { color?: string } // ключ NODE_COLORS
interface UserTemplate { id: string; name: string; createdAt: number; fragment: Graph }
interface Library { userTemplates?: UserTemplate[] }

// Store
setEdgeStyle(edge, patch: Partial<EdgeStyle>): void // color: undefined = сброс
saveSelectionAsTemplate(name: string): UserTemplate | null
saveTextAsTemplate(name: string, text: string): UserTemplate | null
insertUserTemplate(id: string, x: number, y: number): Node[]
deleteUserTemplate(id: string): void
beginSandbox(): Promise<boolean>
endSandbox(): void
readonly isSandbox: boolean

// Viewport
focusRect(r: { x: number; y: number; w: number; h: number }): void
```

## Чеклист
**1. Цвет**
- [x] SQL: `edges.color TEXT` в схеме и в `migrate_soft_links`; затем `ALTER TABLE`, если колонки нет. Запись в `insert_edges`.
- [x] `#edgePopup`: 6 цветов + сброс.
- [x] `applyEdgeStyle`: `path.style.stroke`; неизвестный ключ = цвет по умолчанию. `.edge.sel` должен остаться заметным.

**2. Шаблоны**
- [x] Нормализация: не массив → `[]`.
- [x] Кнопка «В шаблоны» в `#blockTools`, `#multiTools`, `#pageSelectionBar`; ввод имени в модалке.
- [x] Вкладка «Мои» в `openSnippetPanel`: вставка через `insertGraph`, удаление с подтверждением, пустое состояние.

**3. Обучение**
- [x] `beginSandbox`: `saveNow()`; при `hasUnsavedChanges` отказ с тостом. Запомнить library/path/view/clipboard, сбросить выделение и историю.
- [x] В режиме: `scheduleSave`, `doSave`, `persistClipboard`, `reloadFromDisk` ничего не делают. Импорт, восстановление и смена Vault заблокированы.
- [x] `endSandbox`: вернуть всё, сбросить историю.
- [x] Плашка `#tutorialBanner` (RU/EN), учесть safe-area и `#bar`.
- [x] `tutorialScene.ts`: фиксированные координаты по шагам; новые блоки встают в заданные слоты. Перед шагом: `navigateTo` → `render` → `focusRect` → `positionTour`.
- [x] 5 шагов из ТЗ, общие для ПК и смартфона; Pro — одна строка на шаге 5.
- [x] ПК: «Пройти обучение / Справка / Пропустить». Смартфон: сразу шаг 1.
- [x] Финал и пропуск: `endSandbox` → `setOnboardingDone` → `openNewBookPresetModal`. Пустой стартовый раздел удалить после создания нового.

## Проверка
- [x] Старая БД мигрирует дважды без ошибок; цвет переживает перезапуск, undo, копирование.
- [x] Закрытие или сворачивание во время обучения не меняет БД и бэкапы.
- [x] Смена языка сохраняет шаг.
- [x] `pnpm typecheck`, `pnpm lint`, `pnpm test`; `cargo fmt --check`, `cargo clippy -- -D warnings`, `cargo test`.
