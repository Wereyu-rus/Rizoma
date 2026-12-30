# Архитектура Rizoma 2.0

## 1. Концепция и архитектурные принципы

Rizoma 2.0 — десктопное приложение для нелинейного мышления, сценарного планирования и управления базами знаний. Строится по принципу **Offline-First**, с четким разделением ответственности между слоями.

```
[UI: Vanilla TypeScript + DOM/SVG] --> [Domain: Graph/Models/Coords/TermMarks]
        --> [StorageAdapter: IStorageAdapter]
              --> BrowserStorageAdapter (localStorage, v1.9.4 JSON)
              --> TauriStorageAdapter (IPC -> Rust)
                    --> SQLite (books/nodes/edges/term_marks/archive)
                    --> SQLite FTS5 (nodes_fts)
```

### Ключевые ограничения стека (AGENTS.md)
- **Frontend:** TypeScript, Vite, Vanilla CSS. Запрещены React/Vue/Svelte/Tailwind и тяжелые UI-библиотеки.
- **Backend/Desktop:** Tauri 2.0 (Rust) + SQLite (FTS5). Rust — только для файловой системы (Vault), бэкапов, нативных диалогов и моста к SQLite.
- **Без серверного бэкенда:** строго offline-first, никаких внешних серверов/облаков по умолчанию.

---

## 2. Слои приложения

### 2.1. Слой UI (`src/ui/`)
Только рендеринг, слушатели событий и трансляция действий в вызовы доменного слоя.

- `Viewport/Canvas`: матрица трансформации `translate(x,y) scale(z)`, Pointer Events (мышь/перо/тач), рамка мультивыделения (`#selBox`).
- `NodesView`: генерация DOM-узлов (`.node`), пул соответствия ID → DOM (`elMap`), автоподгонка `textarea`, бейджи (иконка, номер `#N`, `↳`/`⤢`, порт `.port`).
- `EdgesView`: SVG-контейнер с кубическими кривыми Безье, hit-области (`pointer-events: stroke`), стили линий и толщина.
- `PageEditorView`: полноэкранный `contenteditable`, мониторинг выделения (`selectionchange`), плашка `🔗 Связать`, инъекция `.term-mark` с `°`, режим страниц.
- `ModalsView`: меню, разделы, поиск, архив, недавние, справка, настройка связей.

### 2.2. Доменный слой (`src/domain/`)
Изолированная бизнес-логика без привязки к платформе и рендеру.

- `GraphEngine`: рекурсивный обход вложенных графов, проверка пересечений/`findFreePosition`, стыковка ребер (`chooseSides`, `getPortPoint`), клонирование фрагментов с регенерацией ID (`cloneGraphFragment`).
- `RenumberingService`: детерминированная перенумерация блоков книги без пропусков.
- `TermMarksService`: поиск вхождений терминов, валидация смещений, разрешение целей, навигация с контекстом возврата (`↩`).
- `History/Recent`: недавние блоки и `lastEdited`.

### 2.3. Слой адаптеров хранилища (`src/storage/`)

```typescript
export interface IStorageAdapter {
  init(): Promise<void>;
  loadLibrary(): Promise<LibraryData>;
  saveLibrary(lib: LibraryData): Promise<void>;
  saveNode(bookId: string, path: string[], node: NodeData): Promise<void>;
  deleteNode(bookId: string, nodeId: string): Promise<void>;
  search(query: SearchQuery): Promise<SearchResult[]>;
  exportBook(bookId: string): Promise<string>;
  importBook(jsonData: string): Promise<BookData>;
}
```

Реализации:
1. `BrowserStorageAdapter` — `localStorage` по ключам `plot_blueprint_v194` / `plot_blueprint_clip_v16`; 100% обратная совместимость с `rizoma-v1.9.4.html` (включая миграцию ключей v12–v193).
2. `TauriStorageAdapter` — `invoke` в Rust, таблицы SQLite + FTS5.

### 2.4. Pro-слой и расширения (`src/pro/`, `src/ui/extensions.ts`)
Необязательный слой, подключаемый только из `main.ts` (`installPro(app)`); ядро о нём не знает. Точка расширения — `menuExtensions` (пункты в меню) и `uiDefaults` (`noteFontSize`).

- `access.ts` + `licenseKey.ts` + `trial.ts`: ECDSA P-256 проверка офлайн-ключа `RZM1.<payload>.<signature>` через WebCrypto (публичный ключ в коде), `readLicenseKey` разбирает `plan`/`exp` (месяц/год/бессрочный, без `exp` — бессрочный), `verifyLicenseKey` — обёртка. Пробный период 24 ч (`trial_24h`) хранится в `app_state["pro_trial_v1"] = {startedAt,lastSeen}` и нативной метке (`trial_read`/`trial_claim` в Rust); приоритет — действующий ключ, затем пробный срок; часы назад >5 мин выключают Pro; рекламы и рекламного SDK нет. Настройки — через `uiPrefs.ts` (`app_state`/`localStorage`).
- `appearance.ts`: темы (`data-theme` + CSS-переменные), шрифты интерфейса/заметок, размер заметок 13–28px, примерка с откатом без Pro.
- Rust `trial.rs`: Windows/macOS/iOS — системный `keyring` (`com.wereyu.rizoma.trial`/`v1`), Linux — атомарный файл в `$XDG_STATE_HOME/rizoma/`, Android — `unavailable` до проверки гипотезы с `/sdcard/Download/rizoma-trial.txt`.
- `export/`: `zip.ts` (ZIP STORE + CRC32), `bookHtml.ts` (XML-экранирование, главы, ссылки-термины, превью первой главы), `epub.ts` (`buildEpub` — EPUB 3 с `mimetype` первым, `container.xml`, `content.opf`, вложенным `nav.xhtml` и XHTML на корневой блок), `print.ts` (`#printRoot` + `@media print` → `window.print()`).
- `panel.ts`: модальные панели «Внешний вид и Pro» и «Экспорт книги (Pro)» (EPUB/PDF для Pro; без Pro — превью первой главы в `<iframe sandbox srcdoc>` и кнопка разблокировки).
- Rust: `vault::save_binary_file` (только `epub`) использует общий `write_picked_bytes`; на десктопе — `write_binary_file` (`to_fs_path`), на мобильных — `tauri-plugin-fs`; в вебе EPUB скачивается через Blob.

---

## 3. Поток данных (пример)

1. `PageEditorView` перехватывает выделение → сигнал `TermSelected(text, offsets)`.
2. `ModalsView` открывает поиск целей через `StorageAdapter.search(text)`.
3. Выбор цели: `GraphEngine.createNode()` или выбор существующего узла; `TermMarksService.addMark()` обновляет `node.termMarks`.
4. `StorageAdapter.saveNode()` фиксирует изменение.
5. `PageEditorView.renderRichText()` подсвечивает термин и добавляет значок `°`.

---

## 4. Дорожная карта миграции

1. **Фаза 1:** Vite + Tauri 2.0, перенос Vanilla CSS, `BrowserStorageAdapter`.
2. **Фаза 2:** Domain + Canvas UI, полная проверка по `docs/PARITY_CHECKLIST.md`.
3. **Фаза 3:** SQLite + FTS5 в Rust, `TauriStorageAdapter`, бенчмарк поиска.
4. **Фаза 4:** Vault: папка `RizomaVault/` (по умолчанию `Documents/RizomaVault`) с `rizoma.db`, `backups/` и `exports/`; авто-бэкапы `rizoma-YYYY-MM-DD-HHmm.riz.json` с ротацией (25 шт.) при закрытии окна и раз в 10 минут; полный экспорт/импорт `.riz` и экспорт раздела/заметки в `.txt`/`.md` через нативные диалоги (`src-tauri/src/vault.rs`).
5. **Фаза 5 (бета):** стартовые шаблоны первого запуска (`src/domain/templates.ts`) и онбординг (`src/ui/onboarding.ts`) с UI-флагами в `app_state`/`localStorage` (`src/storage/uiPrefs.ts`); кроссплатформенная сборка релизов через `.github/workflows/build-release.yml`.
6. **Фаза 6 (v1.1.0):** термины `°`, шаблон «Роман» (`src/domain/novelTemplate.ts`), Pro-слой (`src/pro/`): ECDSA-ключи, темы/шрифты с примеркой, экспорт EPUB 3 и печать/PDF с превью без Pro; `save_binary_file` в `src-tauri/src/vault.rs`; версии 1.1.0.
7. **Фаза 7 (v1.2.2):** сворачиваемые бэкапы с удалением и очисткой, подменю «Импорт / Экспорт», фиксация блоков `Node.locked` в `library_json`, массовые цвет/метка/замок, шаг 4 обучения с поиском в песочнице, удаление рекламной заглушки, пробный Pro 24 ч (`src-tauri/src/trial.rs`) и сроки ключей (`plan`/`exp`); версии 1.2.2.
