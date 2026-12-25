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
- **Статус:** Done
- **Цель:** Визуализация полотна, узлов и связей на модульном TypeScript без фреймворков.
- **Шаги:**
  1. `ViewportCanvas` (pan, zoom, wheel, pinch-to-zoom).
  2. `NodesRenderer` (карточки, drag за grip, resize, цвета, эмодзи).
  3. `EdgesRenderer` (SVG Bezier, `chooseSides`, стили линий).
  4. `renumberBook` и бесколлизионный спавн `findFreePosition`.
- **Критерии:** соответствие пунктам 1, 2, 4 из `docs/PARITY_CHECKLIST.md`.
- **Результат:**
  - `src/ui/viewport.ts` — `Viewport` (translate/scale, pan, wheel-zoom с центром под курсором, pinch-to-zoom, рамка `#selBox`, `dblclick`-спавн).
  - `src/ui/canvas.ts` — `CanvasView` (рендер `.node`/SVG-рёбер, `elMap`/`edgeEls`, drag, resize, линковка через `.port`, выбор/мультивыбор, крошки, эмодзи-фильтр).
  - `src/ui/panels.ts` — `PanelsView` (тулбар блока, мультивыделение, пикер эмодзи, попап линии).
  - Геометрия рёбер уже в домене: `src/domain/graph.ts` (`chooseSides`, `getPortPoint`, `computeEdgePath`).

### Task 4: Режим заметок (Page Mode) и механика меток (`°` и возврат `↩`)
- **Статус:** Done
- **Цель:** Полноэкранный редактор и интерактивные термины.
- **Шаги:**
  1. `PageEditor` с 4 темами и регулировкой шрифта.
  2. Захват выделения и кнопка `🔗 Связать`.
  3. Инъекция `.term-mark` со значком `°`.
  4. Контекстный возврат `↩` с восстановлением позиции скролла.
- **Критерии:** прохождение разделов 5 и 6 `docs/PARITY_CHECKLIST.md`.
- **Результат:**
  - `src/ui/page.ts` — `PageEditorView` (полноэкранный `contenteditable`, 4 темы, шрифт 13–28, выравнивание, счётчик симв/слов, режим страниц `---`/~1200 симв, листание заметок, `↩`-возврат).
  - `src/ui/richtext.ts` — `buildRichHtml`/`extractPlainText` (подсветка `.term-mark`, `contenteditable="false"`, `°` через CSS).
  - Метки-термины: `src/domain/termMarks.ts` (`applyTermMark`, `resolveTermTarget`); линковка и карточка метки в `src/ui/modals.ts`.

### Task 5: Мультивыделение, Поиск, Архив и Разделы
- **Статус:** Done
- **Цель:** Завершить UI-слой версии 1.9.4 перед переходом на SQLite.
- **Шаги:**
  1. Мультивыделение (`☑️`) и рамка выделения.
  2. Архив (сохранение подграфа, удаление, извлечение `⤴️`).
  3. Поиск с тремя областями видимости и фильтрами по эмодзи.
  4. Менеджер разделов (книг) со статусами.
- **Критерии:** 100% покрытие `docs/PARITY_CHECKLIST.md` на `BrowserStorageAdapter`.
- **Результат:**
  - `src/ui/modals.ts` — `ModalsView` (меню, поиск, разделы, архив, недавние, справка, линковка, метки, статистика, импорт/экспорт).
  - `src/ui/app.ts` — `App` (связка Store+вью, верхняя панель, горячие клавиши, FAB, хуки автосохранения).
  - Store расширен операциями: `src/state/store.ts` (delete/toggle/color/icon/edges/clipboard/archive/books/emoji/term-marks).
  - Мультивыделение (`☑️` + рамка), копирование/вставка (`Ctrl+C/V`, буфер `plot_blueprint_clip_v16`), архив, поиск (#42/текст/эмодзи), разделы со статусами.

---

## Следующие задачи (SQLite/FTS5 — Фаза 3)

### Task 6: `TauriStorageAdapter` (SQLite + FTS5)
- **Статус:** Done
- **Цель:** Персистентное хранилище в Rust через Tauri IPC.
- **Шаги:**
  1. Схема SQLite: `books`, `nodes`, `edges`, `term_marks`, `archive` + FTS5 `nodes_fts`.
  2. `TauriStorageAdapter` с контрактом `IStorageAdapter`.
  3. Миграция данных из `BrowserStorageAdapter` (v194 JSON).
- **Критерии:** `search()` использует FTS5; бенчмарк поиска быстрее full-scan.
- **Результат:**
  - Зависимости `src-tauri/Cargo.toml`: `tauri-plugin-sql` (sqlite), `tauri-plugin-fs`, `tauri-plugin-dialog`, `tauri-plugin-store`, `rusqlite` (bundled → FTS5).
  - Миграции: `src-tauri/migrations/001_schema.sql` — DDL из `docs/DATA_SCHEMA.md` (`books`/`nodes`/`edges`/`term_marks`/`archive_items`/`app_state`) + `nodes_fts` (external-content FTS5, `unicode61 remove_diacritics 2`) + триггеры `trg_nodes_ai/ad/au`.
  - Rust-мост: `src-tauri/src/db.rs` — команды `migrate`, `load_library`, `save_library`, `search_nodes`; `PRAGMA foreign_keys=ON` per-connection; авторитетный снимок `app_state.library_json` + нормализованная проекция (пересборка на каждом `save_library`).
  - Фронтенд: `src/storage/TauriStorageAdapter.ts` (FTS5-поиск + миграция v194 JSON из localStorage при первом запуске), `src/storage/createStorageAdapter.ts` (автовыбор среды через `isTauri()`), `src/main.ts` переведён на фабрику.
  - Capabilities: `src-tauri/capabilities/default.json` — `fs:default`, `dialog:default`, `store:default`, `sql:default`.
  - Тесты Rust (`db.rs`): 4 кейса — схема+FTS5, поиск по русскому тексту, поиск по номеру `#1`, хелперы запросов.

### Task 7: Vault (файловая система, бэкапы, экспорт/импорт)
- **Статус:** Done
- **Цель:** Папка хранилища `RizomaVault/`, авто-бэкапы с ротацией, нативный экспорт/импорт `.riz` и `.txt`/`.md`.
- **Шаги:**
  1. Управление папкой `RizomaVault/` (по умолчанию `Documents/RizomaVault`, смена через нативный диалог, путь в `tauri-plugin-store`).
  2. Rust-команды `backup_vault`, `list_backups`, `restore_backup` + ротация (последние 25 копий).
  3. Автобэкап при закрытии окна и каждые 10 минут при наличии изменений.
  4. Полный экспорт/импорт библиотеки в `.riz` (`export_full_library`/`import_full_library`) + импорт старых `.json` (v1.9.4).
  5. Экспорт раздела/заметки в `.txt`/`.md` через нативный диалог сохранения.
  6. UI управления в меню (только десктоп, не ломая веб-режим).
- **Критерии:** `cargo fmt --check`/`clippy -D warnings`/`test` и `pnpm typecheck`/`lint` зелёные; бэкапы и экспорт работают только в десктопе.
- **Результат:**
  - Rust: `src-tauri/src/vault.rs` — `vault_dir`/`ensure_vault`/`db_path` (перенос базы из `app_data_dir` при первом запуске), команды `get_vault_path`, `choose_vault_folder`, `backup_vault`, `list_backups`, `restore_backup`, `export_full_library`, `import_full_library`, `save_text_file`; `auto_backup` (DIRTY-флаг + ротация `rizoma-YYYY-MM-DD-HHmm.riz.json`, максимум 25).
  - Rust: `src-tauri/src/lib.rs` — регистрация команд, `.setup` (фоновый поток, интервал 10 мин) и `.on_window_event` (бэкап при `CloseRequested`).
  - Rust: `src-tauri/src/db.rs` — `load_library_json`/`apply_library_json` (общие хелперы), флаг `DIRTY` на `save_library`, путь БД через `vault::db_path`.
  - Зависимость `time` (feature `local-offset`) для локальной метки времени в именах файлов.
  - Frontend: `src/domain/exportText.ts` (`buildBookText`/`buildBookMarkdown`/`buildNoteText`/`buildNoteMarkdown`/`sanitizeFileName`), `src/storage/vault.ts` (инвокеры), `reload()` в `IStorageAdapter`/адаптерах + `Store.reloadFromDisk`, панель «Vault и бэкапы» в `src/ui/modals.ts` (меню, смена папки, создание бэкапа, список восстановления, экспорт/импорт `.riz`, экспорт раздела/заметки в `.txt`/`.md`).
   - Тесты: Rust `vault::tests` (ротация по имени, распаковка `.riz`, фильтр бэкапов) + `exportText.test.ts` (txt/md/заметка/санитайзер).

---

## Финальный этап перед бета-тестом

### Task 8: Стартовые шаблоны, онбординг и кроссплатформенная сборка
- **Статус:** Done
- **Цель:** Подготовить первый запуск для новых пользователей и автоматизировать сборку релизов под Windows и Linux.
- **Шаги:**
  1. Стартовые шаблоны при пустой библиотеке: «Сюжет книги», «База знаний», «Проект», «Конспект», «Пустой граф» (3–5 связанных блоков, вложенный уровень `↳`, пример метки-термина `°`, короткие подсказки внутри).
  2. Короткий онбординг из 3 шагов (`+`/`↳`/`°`) с кнопкой «Понятно, скрыть»; состояние скрытия — в `app_state`/`localStorage`.
  3. Конфигурация сборки: `bundle.targets: "all"` (Windows: `nsis`+`msi`; Linux: `deb`+`appimage`); проверка отсутствия жёстких разделителей `\` в Rust (`PathBuf::join` везде).
  4. `.github/workflows/build-release.yml` на `tauri-apps/tauri-action@v0` (Windows + `ubuntu-22.04` с зависимостями WebKitGTK/SQLite) при пуше тега `v*` и `workflow_dispatch`.
- **Критерии:** `cargo fmt --check`, `cargo clippy -- -D warnings`, `cargo test`, `pnpm typecheck`, `pnpm lint`, `pnpm build`, `pnpm test` — зелёные.
- **Результат:**
   - Домен: `src/domain/templates.ts` — `buildStartTemplate(id)` + метаданные `START_TEMPLATES` (5 шаблонов с вложенностью и метками-терминами).
   - Состояние: `Store.isLibraryEmpty()` / `Store.applyTemplate(id)`.
   - UI: `src/ui/onboarding.ts` (`OnboardingView` — баннер выбора шаблона + карточка «Быстрый старт»), разметка в `index.html`, стили `src/ui/styles/onboarding.css`.
   - Предпочтения: `src/storage/uiPrefs.ts` (флаг онбординга/шаблона через `app_state` в десктопе и `localStorage` в браузере) + Rust-команды `get_app_state`/`set_app_state` (`src-tauri/src/db.rs`).
   - CI: `.github/workflows/build-release.yml` (`tauri-action@v0`, матрица `windows-latest` + `ubuntu-22.04`).

---

## Мобильная подготовка (Android / iOS)

### Task 9: Мобильный Vault, сохранение при сворачивании, тач-жесты и адаптивный UI
- **Статус:** Done
- **Цель:** Подготовить Rizoma 2.0 к сборке под Android/iOS без регрессии desktop: Vault в sandbox приложения, сброс WAL и автобэкап при уходе в фон, нативные файловые пикеры для content/file URI, тач-жесты и адаптация интерфейса под узкие экраны, safe-area и экранную клавиатуру.
- **Шаги:**
  1. Rust: мобильный Vault в `<app_data_dir>/RizomaVault`, `resolve_default_vault_dir`, `is_mobile_platform`, `flush_vault` (WAL-checkpoint + `auto_backup`), `cfg`-гейт `choose_vault_folder` и нативные пикеры через `tauri-plugin-fs` (`read_picked_text`/`write_picked_text`, iOS security-scoped cleanup); checkpoint в `finish_close`.
  2. Frontend: `flushVault`/`isMobilePlatform` в `src/storage/vault.ts`, lifecycle-flush при `visibilitychange`/`pagehide`/`freeze` в `App` с дедупликацией параллельных вызовов.
  3. UI: `wireViewportMetrics` (`--viz-h`, `--viz-top`, `--kb-inset`), `interactive-widget=resizes-content`, touch-карта указателей и pinch поверх узлов, отмена активного жеста узла, iOS gesture-guard; нижний лист `#edgePopup`, `--tools-h`, 16px в полях на coarse-pointer, скрытие клавиатуры при закрытии модалок/редактора.
  4. CSS: safe-area со всех сторон, `max(var(--kb-inset), env(safe-area-inset-bottom))` для нижних fixed-элементов, ограничение оверлеев по visual viewport, медиа-запросы для 360–430px и `(pointer: coarse)`.
  5. Конфигурация: `tauri.android.conf.json`/`tauri.ios.conf.json` с identifier `com.wereyu.rizoma` (desktop остаётся `app.rizoma.desktop`), цель сборки Vite `["es2020", "safari14", "chrome105"]`.
- **Критерии:** `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`, `cargo fmt --check`, `cargo clippy -- -D warnings`, `cargo test` — зелёные; desktop-пути Vault и закрытие окна не изменены.
- **Результат:**
  - Rust: `src-tauri/src/vault.rs` — `is_mobile_target`, `resolve_default_vault_dir`, `vault_dir`/`db_path` (mobile sandbox), команды `is_mobile_platform`, `flush_vault`, `choose_vault_folder` (mobile — ошибка), `read_picked_text`/`write_picked_text` для `export_full_library`/`import_full_library`/`save_text_file`; `src-tauri/src/lib.rs` — регистрация команд и WAL-checkpoint в `finish_close`; тесты resolver'а.
  - Frontend: `src/storage/vault.ts` (`flushVault`, `isMobilePlatform` с fallback на UA), `src/ui/app.ts` (`flushForSuspend`, `wireLifecycleFlush`), `src/ui/viewportMetrics.ts` + `src/main.ts`, `src/ui/viewport.ts` (touch-карта/pinch/IOS gesture guard), `src/ui/canvas.ts` (`cancelActiveGesture`, единый реестр жеста), `src/ui/panels.ts` (bottom-sheet `#edgePopup`, `--tools-h`), `src/ui/page.ts` (эффективный шрифт ≥16px на coarse, blur, selection на visualViewport), `src/ui/modals.ts` (мобильное пояснение вместо смены папки, blur модалок).
  - CSS: `base.css`, `nodes.css`, `tools.css`, `modals.css`, `page.css`, `onboarding.css` — safe-area, клавиатура, узкие экраны, touch-цели.
  - Конфиг/доки: `src-tauri/tauri.android.conf.json`, `src-tauri/tauri.ios.conf.json`, `vite.config.ts`, ADR-0009, тест `tests/mobile-metrics.test.ts`.
