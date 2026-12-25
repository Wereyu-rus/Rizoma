# План: подготовка Rizoma 2.0 (34f084f) к Android / iOS без регрессии desktop

## 1. Цель и границы

- Добавить мобильный режим работы `RizomaVault/` (sandbox `app_data_dir`), сохранение при усыплении приложения, тач-жесты/безопасные зоны/клавиатуру и конфигурацию под `tauri android init`.
- Desktop (Windows/Linux) сохраняет текущие пути по умолчанию (`Documents/RizomaVault`), нативный выбор папки, поведение `flush-and-close` и все существующие тесты (`cargo test`, `pnpm.cmd test`).
- Не менять `legacy/`, `BrowserStorageAdapter`, контракт `IStorageAdapter`, 400 мс debounce в `Store` (на него опираются тесты `tests/store-flush.test.ts`).

### Что уже есть в коде (проверено)

- `index.html:5` уже содержит `viewport-fit=cover`.
- `base.css:15-17`, `modals.css:5`, `tools.css`, `page.css`, `onboarding.css` частично используют `env(safe-area-inset-*)`.
- `viewport.ts:76-224` уже реализует Pointer Events pan/pinch, `base.css:42-45` — `touch-action:none` на `#viewport`.
- `app.ts:223-227` уже слушает `visibilitychange`/`pagehide`/`beforeunload`, но вызывает только `store.saveNow()` — без Rust WAL-checkpoint/автобэкапа.
- **Критично для mobile:** `vault.rs:181` вызывает `.blocking_pick_folder()`, который в `tauri-plugin-dialog` помечен `#[cfg(desktop)]` — без правки mobile-цель не скомпилируется. `export_full_library`/`import_full_library`/`save_text_file` используют `picked.into_path()`, который на Android/iOS падает для `content://`/`file://` URL из нативных пикеров.
- `default_vault_dir` (`vault.rs:81`) на mobile уходит в `Documents`/`home`; `vault_dir` (`vault.rs:112`) может вернуть сохранённый в store путь, недоступный в mobile-песочнице.

## 2. Принятые решения

1. **Identifier:** desktop остаётся `app.rizoma.desktop`; для Android/iOS добавляются платформенные override-файлы Tauri (`tauri.android.conf.json`, `tauri.ios.conf.json`) с `identifier: "com.wereyu.rizoma"`. Это не меняет `app_data_dir`/WebView-профиль/`settings.json` существующих desktop-пользователей.
2. **Vault на mobile:** всегда `<app_data_dir>/RizomaVault` (`{db,backups,exports}`). Сохранённый в store путь на mobile игнорируется; выбор папки недоступен.
3. **Сохранение при сворачивании:** фронтенд делает `store.saveNow()` (IPC `save_library`), затем вызывает новую Rust-команду `flush_vault` = `PRAGMA wal_checkpoint(TRUNCATE)` + `auto_backup` (только если есть `DIRTY`). Процесс не завершается.
4. **Нативные файлы на mobile:** чтение/запись выбранного файла через Rust API `tauri-plugin-fs` (`FsExt::fs()`, `FilePath`, `OpenOptions`) уже подключённого плагина; desktop-ветка с `to_fs_path` сохраняется. Новых зависимостей нет.
5. **Клавиатура/узкие экраны:** без новых библиотек; модуль на `window.visualViewport` выставляет CSS-переменные, в `index.html` добавляется `interactive-widget=resizes-content`.
6. **Никаких изменений в существующих тестах/интерфейсах**, от которых они зависят; новые unit-тесты только для чистых функций мобильного пути/метрик (опционально).

## 3. Пошаговый план по файлам

### Этап A. Rust: мобильный Vault, WAL-checkpoint, нативные файлы

1. **`src-tauri/src/vault.rs`**
   - Ввести helper `pub fn is_mobile_target() -> bool { cfg!(any(target_os = "android", target_os = "ios")) }`.
   - Вынести чистую функцию выбора пути (удобно тестировать):
     - `resolve_default_vault_dir(is_mobile, app_data_dir, document_dir, home_dir) -> Result<PathBuf, String>`.
     - mobile: только `app_data_dir()/RizomaVault` (ошибка, если `app_data_dir` недоступен).
     - desktop: текущая логика без изменений (`Documents/RizomaVault` → `~/Documents/RizomaVault` → `~/RizomaVault` → `app_data_dir/RizomaVault`).
   - `default_vault_dir(app)` вызывает helper; `vault_dir(app)` на mobile возвращает `default_vault_dir(app)` **до** чтения `stored_vault_dir`.
   - `db_path`: на mobile не пытаться мигрировать legacy `app_data_dir/rizoma.db` (не нужно, путь новый); desktop-миграцию не трогать.
   - `choose_vault_folder`: обернуть desktop-код (`blocking_pick_folder`) в `#[cfg(not(any(target_os = "android", target_os = "ios")))]`; mobile-ветка возвращает `Err("Смена папки хранилища недоступна на мобильных устройствах".into())`. Имя команды и desktop-сигнатура сохраняются.
   - Добавить команду `#[tauri::command] pub async fn is_mobile_platform() -> bool` (возвращает `is_mobile_target()`), чтобы UI не угадывал платформу по UA.
   - Добавить команду `flush_vault(app)`:
     - `spawn_blocking`: `let path = db_path(&app)?; db::checkpoint_db_file(&path)?; auto_backup(&app); Ok(())`.
     - Команда не закрывает окно/процесс.
   - Нативные пикеры (mobile):
     - Добавить helpers `read_picked_text(app, picked: FilePath) -> Result<String, String>` и `write_picked_text(app, picked: FilePath, content: &str) -> Result<(), String>`:
       - desktop (`#[cfg(not(any(android, ios)))]`): `picked.into_path()` + `read_utf8_file`/`write_utf8_file` (сохраняет `to_fs_path` для длинных Windows-путей).
       - mobile: `let mut opts = tauri_plugin_fs::OpenOptions::new(); opts.read(true)` (чтение) / `opts.write(true).truncate(true).create(true)` (запись); `app.fs().open(picked.clone(), opts)` → `read_to_string`/`Write::write_all`; после операции на iOS вызвать `stop_accessing_security_scoped_resource(picked.clone())` под `#[cfg(target_os = "ios")]`. Для чтения можно использовать `app.fs().read_to_string(picked.clone())` с тем же освобождением iOS-ресурса.
       - Возвращать для toast строку `picked.to_string()` (на mobile это URI).
     - Перевести на helpers: `export_full_library` (запись `.riz`), `import_full_library` (чтение выбранного `.riz`/`.json`), `save_text_file` (запись txt/md/json). `restore_backup` читает внутренний путь Vault — оставить `read_utf8_file`.
     - `set_directory(...)` на mobile не критичен (SAF может игнорировать), оставить как есть.
   - Добавить unit-тесты в `vault::tests`:
     - mobile resolver игнорирует `documents_dir`/`home_dir` и даёт `app_data/RizomaVault`;
     - desktop resolver сохраняет все текущие fallback-ветки;
     - (опционально) `checkpoint_db_file` на временной БД после записи в WAL.

2. **`src-tauri/src/db.rs`**
   - Функциональных изменений не требуется (`checkpoint_db_file` уже `pub`, использует `WRITE_LOCK` и `wal_checkpoint(TRUNCATE)`). При желании вынести `pub fn checkpoint_vault_db(app)` для переиспользования в `finish_close`/`flush_vault`, но не менять существующие публичные функции и SQL.

3. **`src-tauri/src/lib.rs`**
   - В `invoke_handler!` добавить `vault::flush_vault`, `vault::is_mobile_platform`.
   - `finish_close`: перед `auto_backup` выполнить `db::checkpoint_db_file(&vault::db_path(&backup_app)?)` (в том же `spawn_blocking`), затем `destroy()` — поведение закрытия desktop не меняется, WAL гарантированно слит перед бэкапом.
   - `setup` (фоновый поток бэкапа раз в 10 мин) и `on_window_event(CloseRequested)` оставить; после мобильной сборки вручную проверить, что системная кнопка «Назад» на Android не ломает сохранение (если `CloseRequested` не приходит, сработает `visibilitychange`/`pagehide`; при необходимости — отдельно обработать lifecycle, не трогая desktop-ветку).

### Этап B. Frontend: flush при сворачивании

4. **`src/storage/vault.ts`**
   - Добавить `export async function flushVault(): Promise<void> { return invoke("flush_vault"); }`.
   - Добавить `export async function isMobilePlatform(): Promise<boolean>`: `invoke<boolean>("is_mobile_platform")` с fallback на UA-регэксп при ошибке; кэшировать промис. `isDesktopVault()` не менять.

5. **`src/ui/app.ts`**
   - Вынести lifecycle-обработчики из `wireTopBar()` в `private wireLifecycleFlush()` и вызывать из `init()`.
   - Реализовать `private flushForSuspend(): Promise<void>` с защитой от параллельного дубля (один активный промис):
     1. `await this.store.saveNow()` (ошибку залогировать, не пробрасывать unhandled rejection);
     2. если `isTauri()` — `await vault.flushVault()` (ошибку залогировать).
   - Подписки:
     - `document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") void this.flushForSuspend(); })`;
     - `window.addEventListener("pagehide", () => void this.flushForSuspend());`;
     - `beforeunload` оставить с `void store.saveNow()` (await в unload ненадёжен);
     - опционально `document.addEventListener("freeze", () => void this.flushForSuspend())`.
   - `wireCloseFlush` (`flush-and-close` → `saveNow` → `finish_close`) не менять; для desktop он остаётся основным путём закрытия.

### Этап C. Мобильный UI, тач, safe-area, клавиатура

6. **`index.html`**
   - Оставить `viewport-fit=cover`; дополнить meta viewport атрибутом `interactive-widget=resizes-content` (без `maximum-scale`/`user-scalable=no`).
   - Разметку панелей/модалок не менять (кроме опциональных data-атрибутов для CSS, если понадобятся).

7. **`src/ui/viewportMetrics.ts` (новый файл)**
   - `export function wireViewportMetrics(): void`:
     - слушать `window.visualViewport` (`resize`, `scroll`), `window.resize`, `orientationchange`;
     - вычислять и писать на `document.documentElement.style`:
       - `--viz-h` = `visualViewport.height` (px),
       - `--viz-top` = `visualViewport.offsetTop` (px),
       - `--kb-inset` = `max(0, window.innerHeight - (vv.height + vv.offsetTop))` (px);
     - без `visualViewport` оставлять пустые значения — CSS fallback `100dvh`/`100%`.
   - `focusin`: если цель — input/textarea/contenteditable внутри `#modalOverlay`, `#pageMode`, `#iconPicker`, через `setTimeout(..., 150)` вызывать `scrollIntoView({ block: "nearest" })`, чтобы поле не уходило под клавиатуру.
   - Экспортировать чистую функцию `computeViewportMetrics(...)` для опционального Vitest-теста без DOM.

8. **`src/main.ts`**
   - В `bootstrap()` до `new App()`/`app.init()` вызвать `wireViewportMetrics()`.

9. **`src/ui/viewport.ts`**
   - Сохранить текущие pan/zoom/selection-box жесты; усилить тач-ветку:
     - вести отдельную карту всех активных touch-pointer'ов в capture-фазе (`pointerdown` на `viewportEl` с `{ capture: true }`), чтобы ловить второй палец даже если он начал на узле;
     - при появлении второго touch-pointer вызвать отмену активного жеста узла (`ctx.canvas.cancelActiveGesture?.()`), затем строить `pinchState` по двум touch-точкам; после окончания pinch при оставшемся одном пальце не начинать случайный drag узла/pan до снятия всех пальцев;
     - при старте pan/выделения с фона для `pointerType === "touch"` вызывать `e.preventDefault()`;
     - на iOS добавить защитный `gesturestart`/`gesturechange` `preventDefault()` на `viewportEl` (кроме целей внутри `textarea`, `input`, `[contenteditable]`), чтобы системный pinch не перехватывал зум канваса;
     - `wheel`, `contextmenu`, `dblclick`-логику не менять (dblclick уже отключён на `pointer: coarse`).
   - Учесть `visualViewport` при позиционировании? Для `toWorld`/`worldCenter` `getBoundingClientRect` остаётся корректным; менять не нужно.

10. **`src/ui/canvas.ts`**
    - В `startDrag`/`startResize`/`startLink` вести единый `activeGesture` (pointerId + cleanup/cancel) и добавить публичный `cancelActiveGesture()`: снимает listeners, удаляет временную линию (`tmp`), не сохраняет незавершённое перемещение (или сохраняет текущую позицию через `scheduleSave`, если жест уже двигал узел — зафиксировать текущее состояние).
    - В `pointerdown` на `.grip`, `.port`, `.resize-handle` проверять `e.isPrimary`/`pointerType`: второй палец не должен запускать второй параллельный drag.
    - В `pointerdown` на `textarea` не начинать drag (уже `stopPropagation`), сохранить поведение выбора/редактирования.
    - Опционально: увеличить зону захвата на coarse-pointer только через CSS (см. ниже), логику координат не менять.

11. **`src/ui/panels.ts`**
    - `showEdgePopup`: для узких/тач-экранов (`window.innerWidth <= 480` или `(pointer: coarse)`) позиционировать попап как нижний лист: `left/right: 12px`, `top: auto`, `bottom: calc(12px + max(var(--kb-inset, 0px), env(safe-area-inset-bottom)))`, сбросить inline `left/top`; для desktop оставить текущее позиционирование у линии. При `resize`/`orientationchange` пересчитывать/скрывать попап, чтобы он не оставался за экраном.
    - `showBlockTools`/`hideBlockTools`/`updateMultiTools`: для корректного отступа FAB измерять высоту нижней панели и выставлять CSS-переменную `--tools-h` на `document.documentElement` (или использовать CSS-медиа-фолбэк); не менять DOM-структуру.
    - `updatePasteBtn`, пикер эмодзи, пилюли — без изменений логики.

12. **`src/ui/page.ts`**
    - На coarse-pointer ограничивать эффективный размер шрифта редактора/просмотра заметки минимумом 16px (чтобы iOS не зумил при фокусе), не меняя сохранённую настройку `pageFontSize`; проще всего выставлять CSS-переменную `--page-font-size` на `#pageMode` и использовать её в CSS, либо вычислять `effectiveSize` в `renderEditorContent`/`openPageMode`.
    - `closePageMode()`: снимать фокус с активного элемента (`blur()`), чтобы экранная клавиатура закрывалась.
    - Учесть, что `#pageScrollWrap` и `#pageSelectionBar` позиционируются CSS-переменными из `viewportMetrics.ts`; в JS дополнительно вызывать `updateSelectionBar()` при `visualViewport` resize (через экспортированный callback/подписку или собственный listener).

13. **`src/ui/modals.ts`**
    - В `openVaultPanel`/`render`: `const mobile = await vault.isMobilePlatform();` — при `mobile` не рендерить кнопку `data-act="choose-vault"`, вместо неё показать пояснение «Хранилище расположено во внутренней папке приложения». Остальные действия (бэкап, восстановление, экспорт/импорт, экспорт раздела/заметки) оставить доступными.
    - `closeModal()`: снять фокус с активного элемента (`blur()`), чтобы клавиатура закрывалась; при необходимости сбрасывать фокус и при переходах между модалками.
    - `handleVaultAction` для `choose-vault` оставить обработку ошибки (на случай вызова из старого UI/консоли).

14. **CSS (`src/ui/styles/base.css`, `nodes.css`, `tools.css`, `modals.css`, `page.css`, `onboarding.css`)**
    - **Safe-area все стороны:**
      - `base.css`: `#bar` — `padding` с `env(safe-area-inset-left/right)` и верхним inset; `html { -webkit-text-size-adjust:100%; }`.
      - `tools.css`: `#blockTools`, `#multiTools` — левый/правый inset; `#fab`, `#pinnedPopup`, `#emojiFilterPill`, `#toast` — правый/левый/верхний inset.
      - `modals.css`: `#modalOverlay` — все 4 inset.
      - `page.css`: `#pageTop`, `#pageScrollWrap`, `#pageQuickScroll`, `#pageMenuBtn` — левый/правый inset; `#pageSheet` — боковые inset.
      - `onboarding.css`: `#templateOverlay`, `#quickStart`, `#templateBox` — боковые inset.
    - **Клавиатура:** для всех bottom-fixed элементов использовать `max(var(--kb-inset, 0px), env(safe-area-inset-bottom, 0px))` вместо голого `env(safe-area-inset-bottom)`, чтобы не было двойного отступа; `#pageMode`/`#modalOverlay`/`#templateOverlay` ограничивать по `height: var(--viz-h, 100dvh)` (и `top: var(--viz-top, 0)`/`max-height`), контент модалок — `overflow-y:auto`, `overscroll-behavior:contain`.
    - **Узкие экраны 360–430px:**
      - `modals.css`: `@media (max-width:480px)` — `#modalOverlay { padding: calc(8px + safe-top) calc(8px + safe-left) calc(8px + safe-bottom) calc(8px + safe-right); }`, `#modalContent { max-width:none; width:100%; border-radius:14px; padding:14px; max-height: calc(var(--viz-h, 100dvh) - 16px); overflow-y:auto; }`; кнопки/инпуты — минимальная высота ~40px на coarse-pointer; `.h-search` и все `input/select/textarea` — `font-size:16px` на `(pointer: coarse)` (против iOS auto-zoom).
      - `tools.css`: `#blockTools`/`#multiTools` — `max-height:45vh; overflow-y:auto`, компактные, но с тач-целями ≥40px на coarse-pointer; `.color-dot` 32px; `#iconPicker` — `max-height: calc(var(--viz-h, 100dvh) - 96px); overflow-y:auto`; `#edgePopup` — media-query для bottom-sheet на `max-width:480px` (в паре с `panels.ts`), `max-width: calc(100vw - 24px)`; `#edgePopup .btn-row button` min-height 40px на coarse-pointer; `body.tools-visible #fab` — учитывать `--tools-h`/увеличенный отступ, чтобы FAB не перекрывал панель в 2 строки.
      - `page.css`: `@media (max-width:430px)` — уменьшить горизонтальные padding `#pageTop`/`#pageScrollWrap` (14px + safe inset), gap; `#pageSheetGrid` — 4 колонки при <360px или уменьшенный gap; `#pageSheet` — `max-height: 60vh; overflow-y:auto`; `#pageSelectionBar` — `bottom: calc(12px + max(var(--kb-inset, 0px), env(safe-area-inset-bottom, 0px)))`, при необходимости сузить `#pageSelectionText`.
      - `nodes.css`: `@media (pointer: coarse)` — `.grip` высота 28px, `.badge` 36×36px, `.port` 32×32px с соответствующими offset, `.resize-handle` 32×28px; `.node textarea { font-size:16px; touch-action:pan-y; }` (скролл многострочного текста внутри узла, но без прокрутки страницы); `-webkit-user-drag:none` на `.node` и `#world`; `.node .grip`, `.port`, `.resize-handle` сохраняют `touch-action:none`.
      - `base.css`: на `(pointer: coarse)` `.tool` — минимальная тач-цель ~40px (высота бара скорректировать), `touch-action: manipulation` для кнопок/инпутов; `#viewport` и `#world` — `-webkit-user-drag:none`.
      - `onboarding.css`: `#quickStart` учитывает safe-area слева/справа и не перекрывается нижними панелями (`body.tools-visible #quickStart { display:none; }` или сдвиг вверх по `--tools-h`).
    - **Проверить, что desktop-правила вне media/safe-area не меняются визуально** (кроме добавления left/right inset, которое на desktop = 0).

### Этап D. Конфигурация Tauri и подготовка Android/iOS

15. **`src-tauri/tauri.conf.json`** — оставить как есть по идентичности desktop; проверить:
    - `productName`, версия, `bundle.icon` (32/128/128@2x/icns/ico) и наличие `icons/icon.png` (для Android/iOS mipmaps); при необходимости перегенерировать `pnpm.cmd tauri icon src-tauri/icons/source.png`.
    - `bundle.targets: "all"` не мешает mobile-сборкам; `app.security.csp: null` ок для offline.
    - **Новое:** `src-tauri/tauri.android.conf.json` и `src-tauri/tauri.ios.conf.json` с `{ "$schema": "https://schema.tauri.app/config/2", "identifier": "com.wereyu.rizoma" }`. Tauri CLI мержит платформенный конфиг поверх основного; desktop не затрагивается. (Альтернатива: сменить identifier глобально — не рекомендуется: меняет desktop `app_data_dir`/WebView-профиль и теряет `settings.json` с пользовательским путём Vault.)

16. **`src-tauri/capabilities/default.json`**
    - Проверить, что `core:default`, `fs:default`, `dialog:default`, `store:default`, `sql:default` валидны для mobile (файл применяется ко всем платформам; `$schema` на desktop-схему не влияет на сборку). Если `tauri-plugin-sql` будет удалён (см. п. 17) — убрать `sql:default` и плагин из `lib.rs`.
    - Новые JS-разрешения не требуются: нативные пикеры/файлы идут через Rust API `tauri-plugin-fs`/`dialog`.

17. **`src-tauri/Cargo.toml` / `src-tauri/src/lib.rs` / `docs/DECISIONS.md`** (опциональная оптимизация, не обязательна для первого прохода)
    - `tauri-plugin-sql` нигде не используется во фронтенде и дублирует SQLite-стек; при проблемах mobile-сборки/размера удалить зависимость, `.plugin(tauri_plugin_sql...)`, `sql:default` и зафиксировать ADR. Если мобильная сборка с ним проходит — оставить, чтобы не расширять диф.
    - Любое изменение `Cargo.toml`/`package.json` сопровождать записью ADR-0009 в `docs/DECISIONS.md` (мобильная стратегия: identifier-override, Vault в `app_data_dir`, `flush_vault`, FsExt для URI) и обновлением `docs/TASKS.md` (Task 9 Mobile). Зависимости `package.json` не меняются.

18. **`vite.config.ts`**
    - Для iOS WKWebView расширить `build.target`: например `["es2020", "safari14", "chrome105"]` вместо только `"chrome105"` (desktop-сборка не ломается, тесты не затрагиваются).

19. **`.gitignore` и Android init**
    - Сейчас `src-tauri/gen` целиком игнорируется. Если планируется версионировать `gen/android` (кастомизация `AndroidManifest.xml`, `build.gradle`, подпись) — добавить исключение/убрать `src-tauri/gen` из ignore после `init`; если проект пересоздаётся в CI — оставить как есть и документировать шаг `init` в CI.
    - Подготовка окружения к запуску:
      1. Установить Rust-таргеты: `aarch64-linux-android`, `armv7-linux-androideabi`, `i686-linux-android`, `x86_64-linux-android`.
      2. Проверить `ANDROID_HOME`, `NDK_HOME`, `JAVA_HOME`, Node/pnpm; выполнить `pnpm.cmd tauri info` (или `doctor`) до init.
      3. Запустить `pnpm.cmd tauri android init` (скрипт `tauri` в `package.json` уже есть); проверить, что package/applicationId = `com.wereyu.rizoma` (из `tauri.android.conf.json`), и что `src-tauri/gen/android` создан.
      4. Для iOS: `tauri ios init` выполняется только на macOS с Xcode; на Windows/IOS-часть ограничивается конфигом `tauri.ios.conf.json` и планом проверки на macOS.

## 4. Валидация

### Desktop / регрессия (обязательно)

- `pnpm.cmd typecheck`
- `pnpm.cmd lint`
- `pnpm.cmd test` — все 87 существующих тестов зелёные (+ новые, если добавлены; существующие файлы не менять).
- `pnpm.cmd build`
- `cd src-tauri; cargo fmt --check; cargo clippy -- -D warnings; cargo test`
- Ручной smoke desktop (Windows/Linux): первый запуск/путь Vault `Documents/RizomaVault`, смена папки, закрытие окна (`flush-and-close`), бэкапы, экспорт/импорт, создание/перетаскивание узлов, зум колесом.

### Mobile (после `tauri android dev`/`build`)

- Первый запуск: нет диалога выбора папки; файлы создаются в `<app_data_dir>/RizomaVault/{rizoma.db,backups,exports}`; в панели Vault нет кнопки смены папки.
- Свернуть приложение (Home/свайп) после правки: `save_library` → `flush_vault`; `rizoma.db-wal` уменьшен/слит, в `backups/` появилась свежая копия; после возврата данные на месте.
- Тач: pan одним пальцем по фону, pinch двумя пальцами (включая старт одного пальца на узле), drag узла за grip, resize, линковка от порта; страница не скроллится/не зумится браузером; узлы не «уезжают» при втором пальце; двойной тап по FAB не конфликтует.
- UI 360–430px: модалки/поиск/Vault/редактор заметки/инспектор блока помещаются, скроллятся, кнопки нажимаются; safe-area в портрете/ландшафте; клавиатура не закрывает поле и нижние панели; закрытие модалки/редактора убирает клавиатуру.
- Экспорт/импорт `.riz` и экспорт `.txt/.md` на Android через SAF: файл читается/пишется (content URI), на iOS — через security-scoped URL (проверка на macOS).
- Регрессия desktop после изменений CSS/JS: визуально те же отступы (safe-area = 0), закрытие окна и 10-минутный автобэкап работают.

## 5. Риски и примечания

- **Главный риск desktop-регрессии** — глобальная смена `identifier`; поэтому используется только платформенный override. Если команда всё же решит сменить identifier глобально, потребуется отдельная миграция `app_data_dir`/`settings.json` от `app.rizoma.desktop`, иначе пользователи потеряют сохранённый путь Vault и локальные флаги WebView.
- `blocking_pick_folder` отсутствует на mobile — без `cfg`-гейта mobile-сборка не стартует; `into_path()` для content URI — без FsExt-хелперов сломаются экспорт/импорт на Android.
- `visibilitychange`/`pagehide` не гарантируют выполнение async-IPC при жёстком убийстве процесса ОС; смягчение — WAL + периодический `auto_backup`/debounce 400 мс + `flush_vault` на каждом hidden/pagehide. Не снижать debounce, чтобы не ломать `tests/store-flush.test.ts`.
- CSS-переменные `viewportMetrics.ts` должны иметь безопасные fallback (`100dvh`, `env(...)`) на случай отсутствия `visualViewport`/старых WebView.
- Не добавлять `maximum-scale=1`/`user-scalable=no` в viewport (доступность); против iOS auto-zoom использовать `font-size:16px` на инпутах.
- `tauri-plugin-sql` может увеличить время/риск мобильной сборки; удаление — только при необходимости и с ADR.
