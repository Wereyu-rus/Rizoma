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

---

## v1.1.0 — термины `°`, шаблон «Роман», Pro и экспорт книги

### Task 10: Термины `°`, шаблон «Роман», Pro-слой, EPUB/PDF и релиз 1.1.0
- **Статус:** Done
- **Цель:** Добавить кнопку `°` для меток-терминов, шаблон «Роман», необязательный Pro-слой (внешний вид и экспорт книги), экспорт в EPUB 3 и печать/PDF, не нарушив ядро, offline-first и паритет v1.9.4.
- **Шаги:**
  1. Термин `°`: подпись `° Связать` / `° Link`, тексты тура и примеры `Идея°`/`Герой°`.
  2. Шаблон `novel` (`src/domain/novelTemplate.ts`) на 4 уровня вложенности.
  3. Подключение шаблона: 4-я карточка, `createBookFromTemplate`, подтверждение замены библиотеки.
  4. CSS-переменные тем/шрифтов и применение оформления без изменения вида по умолчанию.
  5. Точка расширения `src/ui/extensions.ts`: `menuExtensions` в меню, `opts` у `openModal`, `uiDefaults.noteFontSize`.
  6. Доступ Pro: ECDSA P-256 ключи (`licenseKey.ts`), `access.ts`, `scripts/pro-key.mjs` (рекламная заглушка удалена в 1.2.2).
  7. Панель «Внешний вид и Pro» с примеркой и откатом без Pro.
  8. EPUB 3: `bookHtml.ts`, `epub.ts`, `zip.ts` (CRC32, ZIP STORE, `mimetype` первым), `save_binary_file` в Rust и `saveBinaryFile` в `src/storage/vault.ts`.
  9. Печать/PDF: `print.ts` (`#printRoot`, `@media print`), превью первой главы в `<iframe sandbox srcdoc>` без Pro, панель экспорта.
  10. Релиз 1.1.0: версии в `package.json`/`tauri.conf.json`/`Cargo.toml`/`Cargo.lock`, Android `versionCode +1`, документация, черновая запись в `altstore-source.json`.
- **Критерии:** `pnpm typecheck`, `pnpm lint`, `pnpm test`, `cargo fmt --check`, `cargo clippy -- -D warnings`, `cargo test` — зелёные.
- **Результат:**
  - Pro: `src/pro/{index,access,licenseKey,appearance,panel,i18n}.ts`, `src/pro/pro.css`, `scripts/pro-key.mjs`; `tests/pro-access.test.ts`, `tests/pro-appearance.test.ts`.
  - Экспорт: `src/pro/export/{bookHtml,epub,zip,print}.ts`; `save_binary_file`, `write_picked_bytes`, `write_binary_file` в `src-tauri/src/vault.rs`; `saveBinaryFile` в `src/storage/vault.ts`; панель экспорта в `src/pro/panel.ts`, пункт меню «Экспорт книги (Pro)».
  - Печать: `#printRoot` + `@media print` в `src/pro/pro.css`; превью первой главы в `<iframe sandbox srcdoc>` для не-Pro.
  - Тесты: `tests/pro-epub.test.ts` (CRC32, ZIP/EPUB-структура, экранирование XML, ссылки-термины, пустая книга, превью), Rust-тест `vault::tests::save_binary_file_accepts_only_epub_and_preserves_bytes`.
  - Документация: ADR-0010 в `docs/DECISIONS.md`, `docs/ARCHITECTURE.md`, `README.md`; версия 1.1.0 и черновик в `altstore-source.json`.

### Task 11: Сетка Pro, статистика, чтение вслух и выбор раннера iOS CI
- **Статус:** Done
- **Цель:** Показать сетку возможностей Pro, добавить статистику книги/ветки/карточки и чтение вслух (TTS) с точкой входа в шторке заметки, а также дать ручной выбор раннера iOS-сборки.
- **Шаги:**
  1. `src/pro/stats.ts`: `collectStats`, `previewNumber` + тесты.
  2. `src/pro/tts.ts`: `isTtsAvailable`, `detectSpeechLang`, `splitForSpeech`, `createTts` (очередь, поколения, пауза/продолжение, `setRate`, `stop`) + тесты.
  3. `buildFeatureGridHtml` с 6 inline SVG, сетка 3×2/2×3 над статусом Pro.
  4. Панели `openStatsPanel`, `openTtsPanel` по образцу `openExportPanel` (флаг `rendering`, класс `pro-tool-panel`, `requirePro`, `syncEditorToNode`, `tts.stop()` при закрытии).
  5. `MenuExtension.inPage`, пункты Pro в `buildPageSheet`.
  6. `.github/workflows/ios-build.yml`: `workflow_dispatch.inputs.runner` (choice) и fallback `macos-15-intel`.
- **Критерии:** `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build` зелёные; ru/en; 360px и десктоп; ручной запуск iOS workflow до тега.
- **Результат:**
  - Логика: `src/pro/stats.ts`, `src/pro/tts.ts`; тесты `tests/pro-stats.test.ts`, `tests/pro-tts.test.ts`, `tests/pro-features.test.ts`.
  - UI: сетка `.pro-feature-grid` в панели внешнего вида, панели статистики и TTS в `src/pro/panel.ts`, стили в `src/pro/pro.css`, ключи ru/en в `src/pro/i18n.ts`, пункты меню/шторки в `src/pro/index.ts` и `src/ui/page.ts`.
  - CI: выбор раннера `macos-15-intel`/`macos-15`/`macos-26` в `ios-build.yml`.
  - Документация: ADR-0011 в `docs/DECISIONS.md`.

### Task 12: Групповое выделение, «Роман» 2.0, 6 тем с OFL-шрифтами, точечный TTS
- **Статус:** Done
- **Цель:** Завершить UX мультивыбора и группового перетаскивания, переработать шаблон «Роман», добавить темы с SVG-паттернами и локальные шрифты, ограничить TTS выделением/заметкой/карточкой.
- **Шаги:**
  1. `nodesInRect`, `Store.moveNodes` (без save), `Store.deleteNodes` (одно сохранение); capture-жест на `.node` с порогом 4 px, групповая рамка Shift/☑️, `body.select-mode`, `#btnMultiDelete` + подтверждение.
  2. «Роман»: логлайн-`page` с 3 метками в центре, 4 ветки звездой, живые карточки-примеры, лимит строк; чистка ключей ru/en.
  3. Темы: удалить `oled`/`forest`, добавить `bamboo`/`polyhedra`/`topography` с SVG-паттернами; локальные `Caveat`, `Lora`, `JetBrains Mono`, `Patrick Hand` + OFL.
  4. TTS: `cleanForSpeech`, `speechParagraphs`, язык по абзацу, `onParagraph`, панель абзацев с `.is-reading` без полного `render()`; источник выделение → заметка → карточка; 🔊 через `inCard`.
  5. Тесты: `tests/selection.test.ts`, обновления novel/templates/pro-appearance/pro-tts/pro-features.
- **Критерии:** `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build` зелёные; ru/en; проверка рамки при zoom 0.5/2, тач-перенос, pinch, офлайн-шрифты.
- **Результат:**
  - Домен/состояние: `src/domain/graph.ts`, `src/state/store.ts`, `src/domain/novelTemplate.ts`.
  - UI: `src/ui/{canvas,viewport,app,panels,page,extensions}.ts`, `index.html`, `src/ui/styles/nodes.css`.
  - Pro: `src/pro/{appearance,tts,panel,index,i18n}.ts`, `src/pro/pro.css`, `public/fonts/*`.
  - Тесты: `tests/selection.test.ts` + обновлённые `tests/{novel-template,templates,pro-appearance,pro-tts,pro-features}.test.ts`.
  - Документация: ADR-0012 в `docs/DECISIONS.md`.

### Task 13: Исправления #25–#30 (экспорт, темы, `<select>`, автобэкап, диалоги, меню)
- **Статус:** Done
- **Цель:** Убрать дублирование заголовка в экспорте, сделать цвета тем контрастными и осознанными, починить `<select>` в тёмных темах, исключить пустые автобэкапы, привязать файловые диалоги к окну и вернуть «Экспорт книги» в главное меню.
- **Шаги:**
  1. `bookHtml.ts`: `titleIsFirstLine`/`nodeBody` не повторяют первую строку как заголовок; заголовок рендерится через `renderInline`, чтобы сохранить ссылки-термины.
  2. Токены `--bg-accent-soft`, `--text-accent-soft`, `--text-accent`, `--bg-warn-soft`, `--text-warn`, `--bg-danger-soft`, `--text-link`, `--outline-sel`, `--edge-sel` во всех 6 темах и `:root`; замена жёстких цветов в CSS и `index.html`.
  3. `color-scheme` для тёмных/светлых тем и единые стили `<select>`/`option`/`optgroup`.
  4. `backup_fingerprint` + `auto_backup_to_vault` в `vault.rs`: автобэкап пропускает совпадающий снимок без волатильных полей.
  5. `file_dialog` с `set_parent` для всех пяти нативных диалогов.
  6. Удалён `inMenu:false` у пункта «Экспорт книги».
- **Критерии:** `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`, `cargo fmt --check`, `cargo clippy -- -D warnings`, `cargo test` — зелёные.
- **Результат:**
  - Экспорт: `src/pro/export/bookHtml.ts`, тесты в `tests/pro-epub.test.ts`.
  - Темы: `src/pro/appearance.ts`, `src/pro/pro.css`, `src/ui/styles/*.css`, `index.html`, тесты в `tests/pro-appearance.test.ts`.
  - Rust: `src-tauri/src/vault.rs`, тесты в `src-tauri/tests/windows_audit.rs`.
  - Меню: `src/pro/index.ts`, тест в `tests/pro-features.test.ts`.

## v1.2.0 — цвет связей, пользовательские шаблоны и обучение в песочнице

### Task 14: Цвет связей, пользовательские шаблоны и обучение в песочнице
- **Статус:** Done
- **Цель:** Добавить выбор цвета линии, сохранение своих шаблонов из блоков/текста и интерактивное обучение в изолированной песочнице без записи в БД и бэкапы.
- **Шаги:**
  1. `edges.color` в SQLite (`001_schema.sql`, `migrate_soft_links`, `ALTER TABLE` для старых баз, запись в `insert_edges`).
  2. 6 цветов + сброс в `#edgePopup`; `applyEdgeStyle` задаёт `path.style.stroke` (неизвестный ключ — цвет по умолчанию), выделение линии остаётся заметным.
  3. `Library.userTemplates`, нормализация не-массива в `[]`, кнопки «В шаблоны» в тулбарах и модалка ввода имени, вкладка «Мои» в панели заготовок (вставка, удаление с подтверждением, пустое состояние).
  4. Песочница `Store`: `beginSandbox`/`endSandbox`/`isSandbox`, блокировка записи, буфера и `reloadFromDisk`, отказ при несохранённых изменениях.
  5. Обучение: общие 5 шагов для ПК и смартфона, сцена `tutorialScene.ts` с фиксированными координатами и слотами, `Viewport.focusRect`, плашка `#tutorialBanner`, Pro одной строкой на шаге 5, блокировка импорта/восстановления/смены Vault.
  6. ПК-плашка «Пройти обучение / Справка / Пропустить», смартфон — сразу шаг 1; финал и пропуск ведут к выбору каркаса нового раздела с удалением пустого стартового раздела.
- **Критерии:** `pnpm typecheck`, `pnpm lint`, `pnpm test`, `cargo fmt --check`, `cargo clippy -- -D warnings`, `cargo test` — зелёные; старая БД мигрирует дважды; цвет переживает перезапуск, undo и копирование; закрытие/сворачивание во время обучения не меняет БД и бэкапы; смена языка сохраняет шаг.
- **Результат:**
  - Домен/хранение: `src/domain/{types,constants,library}.ts`, `src/storage/libraryNormalize.ts`, `src-tauri/migrations/001_schema.sql`, `src-tauri/src/db.rs`, `docs/DATA_SCHEMA.md` (`edges.color`, миграция, проекция, тесты).
  - Состояние: `src/state/store.ts` (`setEdgeStyle`, шаблоны, песочница, блокировка `scheduleSave`/`doSave`/`persistClipboard`/`reloadFromDisk`).
  - UI: `src/ui/{canvas,panels,modals,page,viewport,onboarding,tutorialScene,app}.ts`, `index.html`, `src/ui/styles/{base,tools,onboarding}.css`, `src/i18n/{ru,en}.ts`.
  - Закрытие: `src-tauri/src/lib.rs` (`finish_close` с `skip_backup` для обучения) и `src/ui/app.ts` (пропуск `flushVault` и бэкапа в песочнице).
  - Тесты: `tests/{edge-color,user-templates,tutorial-sandbox,tutorial-flow}.test.ts`, обновлён `tests/onboarding.test.ts`.

## v1.2.1 — 8-шаговый квест обучения, структурированное меню и три новых Pro-инструмента

### Task 15: Три Pro-функции (Справочник мира, Поиск и замена, Варианты сцены) и подшаг обучения 7.1
- **Статус:** Done
- **Цель:** Добавить в Pro справочник терминов с упоминаниями, поиск и замену по книге с предпросмотром и одним Undo, именованные варианты блока/ветки, а также исправить шаг 7 обучения (обычный блок → 📄 → заметка) и блокировку кнопок на шаге 6.
- **Шаги:**
  1. Общая основа: `Node.sceneVersions`, `Store.applyBatch` и `versionCache` вне истории, `cloneGraphFragment(..., keepVersions)`, нормализация `libraryNormalize.ts`, переназначение id снимков/меток в `bookIO.ts`, `textMatch.ts`, `toolModal.ts` с двойным гейтом `isProActive()`.
  2. `wiki.ts` / `wikiPanel.ts`: `termKey`, `collectWiki`, `filterWiki`, `createTermCard` (перепривязка меток одним Undo), панель с фильтром, вкладками, цитатами и переходом к блоку.
  3. `findReplace.ts` / `findReplacePanel.ts`: предпросмотр по вложенным блокам, исключения, `pageTitle`, `updateTerms`, один Undo/Redo, закрытие окна после замены.
  4. `sceneVersions.ts` / `scenePanel.ts`: снимки `node`/`branch` без `sceneVersions` и `view`, лимит 20, сохранение id/координат/рёбер, новый id при конфликте, возврат вариантов из кэша после Undo/архива.
  5. Обучение: фаза `convert-page` (подшаг 7.1), `pageReady`, подсветка `#btnPageToggle`, `tour-lock-tools` и перехват кликов на шаге 6, ключи ru/en.
  6. Интеграция: сетка Pro 3×3 (`panel.ts`), меню/шторка/карточка (`index.ts`), сравнение в обучении, ключи `src/pro/i18n.ts`, стили `src/pro/pro.css`.
  7. Тесты: `tests/{pro-text-match,pro-wiki,pro-find-replace,pro-scene-versions,pro-tools-ui}.test.ts`, обновлены `tests/{import-ids,pro-features,tutorial-layout,tutorial-quest}.test.ts`, Rust-тест round-trip `sceneVersions` в `db.rs`.
- **Критерии:** `pnpm typecheck`, `pnpm lint`, `pnpm test`, `cargo fmt --check`, `cargo clippy -- -D warnings`, `cargo test` — зелёные; ru/en; ядро не импортирует `src/pro`; старый JSON без поля не меняется; варианты переживают перезапуск, Undo и архив.
- **Результат:**
  - Домен/состояние: `src/domain/{types,graph}.ts`, `src/state/{events,store}.ts`, `src/storage/{libraryNormalize,bookIO}.ts`, `src-tauri/src/db.rs` (`mod tests`).
  - Pro: `src/pro/{textMatch,wiki,wikiPanel,findReplace,findReplacePanel,sceneVersions,scenePanel,toolModal,panel,index,i18n}.ts`, `src/pro/pro.css`.
  - Обучение/UI: `src/ui/{tutorialScene,onboarding,canvas}.ts`, `src/ui/styles/tutorial.css`, `src/i18n/{ru,en}.ts`.
  - Тесты: `tests/{pro-text-match,pro-wiki,pro-find-replace,pro-scene-versions,pro-tools-ui}.test.ts`, обновлены `tests/{import-ids,pro-features,tutorial-layout,tutorial-quest}.test.ts`.
  - Документация: `docs/DATA_SCHEMA.md`, ADR-0014 в `docs/DECISIONS.md`, эта задача в `docs/TASKS.md`.

## v1.2.2 — бэкапы, меню, обучение, фиксация блоков и пробный Pro

### Task 16: Сворачиваемые резервные копии и подменю «Импорт / Экспорт»
- **Статус:** Done
- **Цель:** Сделать длинный список из 25 бэкапов управляемым, объединить импорт/экспорт в подменю и обновить справку.
- **Результат:**
  - Rust: `vault.rs` — `delete_backup_in`, `prune_backups_in`, команды `delete_backup`/`prune_backups` (только имя файла, защита от путей, `keep == 0` — ошибка); `lib.rs` регистрирует команды.
  - UI: `src/ui/backupGroups.ts` (группировка по дням), `src/storage/vault.ts` (`deleteBackup`, `pruneBackups`), `src/ui/modals.ts` — внешний `<details>` «Резервные копии (N)», дни, удаление и «Удалить старые» через `confirmDialog`; в меню пункт `io` с подменю `import`/`export`.
  - Тесты: `tests/backup-groups.test.ts`, `tests/vault-panel.test.ts`, обновлён `tests/ui-interaction.test.ts`; Rust-тесты удаления/очистки.

### Task 17: Фиксация блоков, массовые действия и шаг 4 обучения
- **Статус:** Done
- **Цель:** Добавить замок блока, массовые цвет/метку/замок и обучение вложенному блоку с поиском, не меняя формат JSON.
- **Результат:**
  - Домен/состояние: `Node.locked?: boolean` (только `true`, нормализация в `libraryNormalize.ts`), `Store.moveNodes` пропускает зафиксированные, `setNodesLocked/Color/Icon` через `applyBatch` (один Undo).
  - UI: рамка/бейдж замка и панорама за `.grip` зафиксированного блока (`nodes.css`, `viewport.ts`, `canvas.ts`), `#btnLock`, шесть цветов и кнопки метки/замка в `#multiTools`, общий `targetIds()`.
  - Обучение: подшаги 4.1–4.5 (`inner-create`, `inner-mark`, `back`, `search-open`, `search-find`), поиск в песочнице через `domain/search.ts` без реальной библиотеки, `searchCompleted`.
  - Тесты: `tests/node-lock.test.ts`, `tests/bulk-actions.test.ts`, обновлены `tests/tutorial-*.test.ts`; ADR-0015 фиксирует отличия от legacy.

### Task 18: Удаление рекламы, пробный Pro 24 часа, сроки ключей и релиз 1.2.2
- **Статус:** Done
- **Цель:** Убрать рекламную заглушку, дать честный офлайн-пробный период, ввести сроки ключей и выпустить 1.2.2.
- **Результат:**
  - Реклама: удалён `src/pro/rewarded.ts` и все упоминания (`unlockByAd`, `adAvailable`, `PRO_REWARDED_*`, `ad.*`, `pro.activeAd`, `.pro-ad-btn`).
  - Пробный период: `src/pro/trial.ts` (`TrialMarker`, `TrialMarkerStore`, `parseTrialRecord`, `PRO_TRIAL_MS`), `access.ts` (`activateTrial`, `getTrialState`, `touch`, приоритет ключа, защита от часов назад), UI-кнопка с `confirmDialog` и состояниями.
  - Rust: `src-tauri/src/trial.rs` (`trial_read`/`trial_claim`, `keyring` для Windows/macOS/iOS, XDG-файл для Linux, Android `unavailable`), тесты файловой метки.
  - Ключи: `readLicenseKey` + `plan`/`exp` в payload, `verifyLicenseKey` — обёртка, `scripts/pro-key.mjs sign --plan month|year|lifetime`, `scheduleExpiry` для любого `expiresAt`, отдельное сообщение для истёкшего ключа.
  - Документы/релиз: ADR-0015, `ARCHITECTURE.md`, `DATA_SCHEMA.md`, `PARITY_CHECKLIST.md`, `PRIVACY.md`, `.kilocode/skills/rizoma-guard/SKILL.md`, `README.md`, версии 1.2.2; запись IPA в `altstore-source.json` — после публикации.
  - Тесты: `tests/pro-trial.test.ts`, обновлены `tests/pro-access.test.ts`, `tests/pro-tools-ui.test.ts`.

---

## Ближайшие фиксы / UX-полировка

- [x] **Баг вёрстки при изменении размера узла (ПК и телефон):**
  - При уменьшении высоты карточки узла текст вылезает за нижнюю границу блока, а боковые кнопки управления (`↳` и кнопка действий справа) наезжают друг на друга и выходят за рамку узла.
  - Ограничить минимальную высоту узла при ресайзе (или подстраивать `min-height` под высоту текста и кнопок), добавить корректное обрезание/переполнение текста (`overflow: hidden` / `text-overflow`) и адаптировать позиционирование/размер боковых кнопок при малой высоте карточки.
  - **Результат:** `src/ui/nodeLayout.ts` (минимумы ПК `78px` / touch `90px`, высота `textarea`), `src/ui/canvas.ts` (клэмп ресайза и `sizeNode`), `src/ui/styles/nodes.css` (`min-height`, `overflow:hidden`), тест `tests/node-resize.test.ts`.
- [x] **Порядок пунктов в меню блока (☰):**
  - Поменять местами «Разделы» и «Продолжить» в `ModalsView.openMenu`.
  - **Результат:** `src/ui/modals.ts` — «Разделы» теперь первый пункт, «Продолжить» ниже «Недавних блоков».
- [x] **Иконка окна и приложения на ПК (Windows):**
  - Проверить `src-tauri/icons/source.png` и `tauri.conf.json` → `bundle.icon`, перегенерировать десктопные иконки и синхронизировать `icon.ico`.
  - **Результат:** иконки перегенерированы через `pnpm.cmd tauri icon src-tauri/icons/source.png`; `bundle.icon` ссылается на `icons/icon.ico` и PNG/ICNS.
- [x] **Иконка Android и iOS (логотип Rizoma вместо заглушки Tauri):**
  - Причина: `source.png` и все PNG в `icons/android`, `icons/ios`, `gen/android/.../mipmap-*` содержали зелёно-жёлтый placeholder Tauri; в `gen/android/.../res` оставались дефолтные векторные `drawable/ic_launcher_background.xml` и `drawable-v24/ic_launcher_foreground.xml`.
  - **Результат:** логотип Rizoma извлечён из `docs/store/social-preview.svg`, на тёмном фоне `#1B1F26` перегенерированы `src-tauri/icons/source.png`, десктопные PNG/ICO/ICNS, все Android `mipmap-*` (legacy, round, transparent foreground) и все iOS PNG (квадратные, без альфа-канала, `Format24bppRgb`); PNG синхронизированы с `src-tauri/gen/android/app/src/main/res/`; дефолтные векторные drawable удалены; `mipmap-anydpi-v26/ic_launcher*.xml` ссылаются на `@mipmap/ic_launcher_foreground` и `@color/ic_launcher_background` (`#1B1F26`); `docs/store/icon.png` обновлён тем же логотипом; `src-tauri/gen` остаётся в `.gitignore`, поэтому актуальные исходники лежат в `src-tauri/icons/`.
- [x] **Undo / Redo:**
  - Добавить откат/повтор текста, геометрии, узлов, рёбер, разделов, архива и меток: стек снимков до 40 шагов, coalesce ввода 600 мс, кнопки `↶`/`↷` и `Ctrl/⌘+Z`, `Ctrl/⌘+Shift+Z`, `Ctrl+Y`.
  - **Результат:** `src/state/history.ts` (`HistoryStack`), `src/state/{store,index}.ts` (снимки, API, сброс), `src/ui/{app,canvas,page,panels,modals}.ts`, `index.html`, `src/ui/styles/base.css`, `src/i18n/{ru,en}.ts`, тест `tests/history.test.ts`.
- [x] **Полная переработка интерактивного обучения (8-шаговый квест):**
  - Заменить фиксированную сцену с подсказками на 8-шаговый интерактивный квест с реальными действиями (создание и ввод блока, вложенность, возврат по крошкам, связь, цвет, шаблоны, термины `°`) и финальным сравнением «Бесплатно / Pro».
  - Добавить шину событий приложения, перерасчёт геометрии карточки и камеры, адаптивные вырезки, автопереходы и возможность пропустить шаг или завершить обучение на любом шаге.
  - **Результат:** `src/state/events.ts` (`Emitter`, `AppEvent`), `src/ui/tutorialLayout.ts`, `src/ui/tutorialScene.ts`, `src/ui/onboarding.ts`, `src/ui/styles/tutorial.css`, `src/main.ts`, события в `src/state/store.ts` и `src/ui/{canvas,panels,page,modals,viewport}.ts`, ключи в `src/i18n/{ru,en}.ts`; тесты `tests/tutorial-layout.test.ts`, `tests/tutorial-quest.test.ts` и обновлённые тесты обучения.
- [ ] **Естественные голоса TTS на ПК и качественный голос на телефоне:**
  - Добавить выбор из нескольких более естественных (менее роботизированных) голосов озвучки (TTS) на ПК.
  - Обеспечить минимум 1 рабочий качественный голос озвучки на телефоне.
- [ ] **Новые темы оформления (+4):**
  - Добавить 4 новые темы оформления, включая неоновую тему с геометрическими фигурами.
