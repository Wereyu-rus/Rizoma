# Канбан-доска задач Rizoma 2.0

Правила (`.kilocode/rules/AGENTS.md`):
1. Сначала 100% паритет с `legacy/RIzoma1.9.4.html` на `BrowserStorageAdapter`.
2. Затем интеграция Tauri 2.0 SQLite / FTS5.
3. Без тяжелых библиотек: только TypeScript, Vite, Vanilla CSS.

---

## Первые 5 задач

### Task 1: Scaffolding Vite + TypeScript + Tauri 2.0
- **Статус:** Done
- **Цель:** Настроить окружение сборки, структуру каталогов и линтинг.
- **Шаги:**
  1. Создать структуру: `src/`, `src/domain/`, `src/ui/`, `src/storage/`, `src-tauri/`.
  2. Инициализировать `package.json` со скриптами `dev`, `build`, `typecheck`, `lint`.
  3. Настроить `tsconfig.json` (`strict: true`, `noImplicitAny: true`).
  4. Настроить `src-tauri/Cargo.toml` с Tauri 2.0.
  5. Перенести стили из `legacy/RIzoma1.9.4.html` в `src/ui/styles/*.css`.
- **Критерии:** `pnpm typecheck` без ошибок; приложение стартует через `pnpm dev`.

### Task 2: Базовые типы домена и `BrowserStorageAdapter`
- **Статус:** Done
- **Цель:** Модели данных + адаптер localStorage, совместимый со старыми сохранениями.
- **Шаги:**
  1. `src/domain/types.ts`: `Node`, `Edge`, `Book`, `Library`, `TermMark`, `ArchiveItem`.
  2. `src/storage/IStorageAdapter.ts`.
  3. `BrowserStorageAdapter.ts`: ключи `plot_blueprint_v194`, автомиграция v12–v193.
  4. Unit-тесты десериализации реального сохранения v1.9.4.
- **Критерии:** корректная загрузка/сохранение; экспорт/импорт JSON идентичны legacy-структуре.
- **Результат:**
  - Домен: `src/domain/{types,constants,ids,library,graph,renumbering,termMarks,history}.ts`.
  - Состояние: `src/state/store.ts` (единый Store + дебаунс-сохранение).
  - Хранилище: `src/storage/{IStorageAdapter,BrowserStorageAdapter}.ts` с автомиграцией v12→v193 и записью обратно в v194.
  - Тесты: `src/storage/BrowserStorageAdapter.test.ts` (Vitest, 6 кейсов) — `pnpm test`.
  - Подключение: `src/main.ts` инициализирует `BrowserStorageAdapter` + `Store`.

### Task 3: Модульный движок Canvas, Nodes и Edges
- **Статус:** Todo
- **Цель:** Визуализация полотна, узлов и связей на модульном TypeScript без фреймворков.
- **Шаги:**
  1. `ViewportCanvas` (pan, zoom, wheel, pinch-to-zoom).
  2. `NodesRenderer` (карточки, drag за grip, resize, цвета, эмодзи).
  3. `EdgesRenderer` (SVG Bezier, `chooseSides`, стили линий).
  4. `renumberBook` и бесколлизионный спавн `findFreePosition`.
- **Критерии:** соответствие пунктам 1, 2, 4 из `docs/PARITY_CHECKLIST.md`.

### Task 4: Режим заметок (Page Mode) и механика меток (`°` и возврат `↩`)
- **Статус:** Todo
- **Цель:** Полноэкранный редактор и интерактивные термины.
- **Шаги:**
  1. `PageEditor` с 4 темами и регулировкой шрифта.
  2. Захват выделения и кнопка `🔗 Связать`.
  3. Инъекция `.term-mark` со значком `°`.
  4. Контекстный возврат `↩` с восстановлением позиции скролла.
- **Критерии:** прохождение разделов 5 и 6 `docs/PARITY_CHECKLIST.md`.

### Task 5: Мультивыделение, Поиск, Архив и Разделы
- **Статус:** Todo
- **Цель:** Завершить UI-слой версии 1.9.4 перед переходом на SQLite.
- **Шаги:**
  1. Мультивыделение (`☑️`) и рамка выделения.
  2. Архив (сохранение подграфа, удаление, извлечение `⤴️`).
  3. Поиск с тремя областями видимости и фильтрами по эмодзи.
  4. Менеджер разделов (книг) со статусами.
- **Критерии:** 100% покрытие `docs/PARITY_CHECKLIST.md` на `BrowserStorageAdapter`.
