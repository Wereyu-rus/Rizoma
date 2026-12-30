# Rizoma 1.2.2

[English](#english) | [Русский](#русский)

---

## English

**Rizoma** is an offline-first application for plot blueprints, a personal knowledge base and notes. It is a graph of blocks with arbitrary nesting, links, term marks, an archive and a full-screen note editor. All data is stored locally on your device.

**Stack:** Tauri 2.0 + Rust + TypeScript + SQLite (FTS5). The UI is built with Vanilla TS/CSS and no UI frameworks.

### What's new in 1.2.2

- **Pro trial and key terms:** a 24-hour Pro trial once per device (with confirmation, no payment or sign-up) and offline license keys with month/year/lifetime plans and real expiry; an active key takes priority over the trial. No ads and no mandatory subscriptions.
- **Collapsible backups:** the backup list is grouped by day and collapsed by default, with per-copy deletion and "Delete old" (keep 3/5/10) actions; import and export are grouped in a submenu.
- **Block locking:** lock blocks against dragging and manual resize (text editing, colors, links and deletion remain available), plus bulk color/emoji/lock actions for selected blocks.
- **Tutorial step 4:** nested blocks and sandbox search are explained in substeps 4.1–4.5 without touching real notes.

### What's new in 1.2.1

- **Interactive 8-step tutorial quest:** real actions in an isolated in-memory sandbox (create and type a block, nesting, breadcrumbs, links, edge color, templates, `°` terms), substep 7.1 for turning a block into a note, and a final "Free vs Pro" comparison.
- **Structured main menu:** "Sections" at the top, navigation, recent, and continue items grouped separately, and Pro items removed from the main menu; all Pro tools are available at the top of the "Appearance & Pro" panel.
- **Three new Pro tools:** World guide with `°`-term backlinks and mentions, Find and replace across the whole book with preview and one undo step, and Scene versions (up to 20 block/branch snapshots with one-click restore).

### What's new in 1.2.0

- **Edge colors:** 6 colors plus reset for graph links, preserved across undo, copy/paste and restart.
- **User templates:** save selected blocks or text as custom templates and insert/delete them from the "Mine" tab.
- **Sandbox onboarding:** 5 interactive tutorial steps in an isolated in-memory library that never touches SQLite, Vault backups or the clipboard.
- **Unified icons:** Rizoma logo on `#1B1F26` for Android (adaptive/round/legacy), iOS and desktop.

### What's new in 1.1.1

- **Undo / Redo:** toolbar buttons `↶`/`↷` and `Ctrl/⌘+Z`, `Ctrl/⌘+Shift+Z`, `Ctrl+Y` for text, geometry, blocks, edges, sections, archive and term marks (40-step history).
- **UX polish:** card resize is clamped to safe minimums with contained text and non-overlapping controls, the block menu order is fixed, and the application icon is refreshed.
- **Reliability:** 2000-node stress tests, import ID collision protection, and jsdom interactive UI tests.

### What's new in 1.1.0

- **`°` term button:** selecting a word in a note shows the `° Link` button (examples: `Идея°`, `Герой°`); linked terms stay highlighted and `↩` returns to the note.
- **Novel template:** a new ready-made «Novel» section with characters, world/locations, main plot line and chapters/scenes nested up to four levels.
- **Pro (optional):** appearance themes/fonts/note size with try-before-activate, offline ECDSA license key, and book export to **EPUB 3** or **Print / PDF**.
- **Book export:** EPUB 3 (a chapter XHTML per root block, nested navigation, term marks as links) and printing via the system print dialog; without Pro, a preview of the first chapter is shown in a sandboxed iframe. PDF printing is hidden on mobile in favour of EPUB.

### Features

- **Block graph:** create blocks, link them with edges and enter a block (`↳`) for nesting of any depth.
- **Notes:** turn any block into a note or text and open it in a full-screen editor with themes and a page mode.
- **Term marks:** select a word inside a note and link it to a block — the `°` highlight appears, and `↩` returns you to the note.
- **Search:** by text, block number (`#42`) and emoji; desktop builds use SQLite FTS5 full-text search.
- **Templates and snippets:** start with a ready-made project or insert writing/everyday snippets into an existing section without overlapping existing notes.
- **Archive `.riz`:** save graph fragments as self-contained JSON files and restore them later, including on another device.
- **Vault:** `RizomaVault/` storage folder with automatic backups (up to 25 copies), rotation, and section/note export to `.txt`/`.md`.
- **Book export (Pro):** `☰ → Appearance & Pro → Book export` builds an EPUB 3 file or opens the print / PDF dialog; without Pro you can preview the first chapter.

### Installation

Download the appropriate file from the repository's Releases page.

| Platform | Release file | Install and run |
| --- | --- | --- |
| Windows | `*.exe` (NSIS), `*.msi` | Run the installer and follow the setup wizard. |
| Linux | `*.AppImage`, `*.deb`, `*.rpm` | `.AppImage`: `chmod +x Rizoma_*.AppImage` and run it; `.deb`: `sudo dpkg -i Rizoma_*.deb`; `.rpm`: `sudo rpm -i Rizoma_*.rpm`. |
| Android | `app-universal-release.apk`, `app-universal-release.aab` | Open the APK on the device and allow installation from unknown sources. The AAB is intended for RuStore publishing. |
| iOS | `Rizoma-ios-unsigned.ipa` | Install via Sideloadly, AltStore or SideStore (free Apple ID). |

#### Android

The signed `app-universal-release.apk` installs as a regular app and updates over a previous version without losing notes from `RizomaVault/`. The UI respects native system insets (`WindowInsets`, safe areas, edge-to-edge), supports touch graph gestures and saves automatically when the app is backgrounded (`visibilitychange`).

#### iOS

The unsigned `Rizoma-ios-unsigned.ipa` is built automatically in GitHub Actions. To install it on iPhone/iPad, use Sideloadly, AltStore or SideStore — a paid Apple Developer account is not required.

##### Installing on iOS via AltStore / SideStore

1. Install [AltStore](https://altstore.io/) or [SideStore](https://sidestore.io/) on your iPhone/iPad and connect it to your computer (or configure AltServer/AltDaemon).
2. In the app, open the **Sources** tab → **Add Source** and paste the direct raw source URL:

   `https://raw.githubusercontent.com/Wereyu-rus/Rizoma/main/altstore-source.json`

3. In the **Rizoma** source, tap **Get / Install** — AltStore signs `Rizoma-ios-unsigned.ipa` with your free Apple ID and installs the app.

Direct AltStore source link: [altstore-source.json](https://raw.githubusercontent.com/Wereyu-rus/Rizoma/main/altstore-source.json) (the file lives in the repository root).

#### System requirements

- **Windows:** Windows 10/11 (WebView2 is installed automatically).
- **Linux:** WebKitGTK 4.1 (`libwebkit2gtk-4.1`).
- **Android:** Android 8+.
- **iOS:** iOS 15+.

### Where data and backups are stored

All data is stored in the `RizomaVault/` folder:

- **Windows:** `Documents\RizomaVault`;
- **Linux:** `~/Documents/RizomaVault` (or the localized Documents folder configured in XDG user-dirs);
- **Android/iOS:** `RizomaVault/` inside the app's internal sandbox folder; data is preserved when the app is updated.

Inside `RizomaVault/`:

- `rizoma.db` — SQLite database (blocks, links, marks, FTS5 full-text index);
- `backups/` — automatic backups on window close and on a timer, rotated up to 25 copies;
- `exports/` — default folder for exported files.

On desktop, the storage folder can be changed via menu ☰ → Vault and data → Change folder. `.riz` export/import produces self-contained JSON files that can be copied, moved and imported on another device; on mobile platforms they are available through the system file pickers.

### Building from source (developers)

You will need Node.js 20+, pnpm and Rust (stable).

```bash
pnpm install        # install frontend dependencies
pnpm typecheck      # type checking
pnpm lint           # linter
pnpm test           # unit tests (Vitest)
```

#### Development mode

```bash
pnpm dev            # web UI only (browser, BrowserStorageAdapter, localStorage)
pnpm tauri dev      # desktop app with SQLite/FTS5
```

#### Desktop release build

```bash
pnpm tauri build    # all bundle.targets (Linux: deb/rpm/appimage; Windows: nsis/msi)
```

#### Android build

You need Android SDK/NDK, JDK 17 and a configured `ANDROID_HOME` (environment variables from Android Studio).

```bash
pnpm tauri android init     # create the native project in src-tauri/gen/android (once)
pnpm tauri android build    # build APK and AAB
```

The output files are located in `src-tauri/gen/android/app/build/outputs/`:

- `apk/universal/release/app-universal-release.apk` — universal release APK;
- `bundle/universalRelease/app-universal-release.aab` — AAB for RuStore.

Release signing is configured locally and is not committed to the repository: `*.jks`, `*.keystore` and `keystore.properties` are excluded via `.gitignore`.

#### iOS build

You need macOS, Xcode and XcodeGen; iOS builds are not available on Windows.

```bash
pnpm tauri ios init --ci
pnpm tauri ios build --ci --no-sign --target aarch64
```

The unsigned `.ipa` is packaged by Tauri CLI (`Payload/Rizoma.app`). In CI the same step is performed by `.github/workflows/ios-build.yml` (manual dispatch or a tag matching `v*`) and publishes the `Rizoma-ios-unsigned.ipa` artifact.

#### Linux system dependencies

On Ubuntu/Debian, install:

```bash
sudo apt-get install -y \
  libwebkit2gtk-4.1-dev \
  build-essential \
  curl wget file \
  libxdo-dev libssl-dev \
  libayatana-appindicator3-dev \
  librsvg2-dev libsqlite3-dev \
  patchelf
```

#### Rust checks

```bash
cargo fmt --check
cargo clippy -- -D warnings
cargo test
```

### Feedback

Report issues and suggestions via GitHub Issues of the Rizoma repository.

### License

The open core of Rizoma is licensed under the [Apache License 2.0](LICENSE). Copyright © 2026 Wereyu-rus.

The contents of the `src/pro/` directory are a proprietary extension of the author and are NOT covered by Apache License 2.0. They are licensed under the terms in [`src/pro/LICENSE`](src/pro/LICENSE); copying, modification, and distribution in third-party builds or commercial products without the author's written permission are prohibited.

---

## Русский

**Rizoma** — offline-first приложение для сюжетного блупринта, базы знаний и личных заметок. Это граф блоков с вложенностью любого уровня, связями, метками-терминами, архивом и полноэкранным редактором заметок. Все данные хранятся локально.

**Стек:** Tauri 2.0 + Rust + TypeScript + SQLite (FTS5). Интерфейс — Vanilla TS/CSS, без фреймворков.

### Что нового в 1.2.2

- **Пробный Pro и сроки ключей:** пробный период Pro на 24 часа один раз на устройство (с подтверждением, без оплаты и регистрации) и офлайн-ключи с тарифами месяц/год/бессрочный и реальным сроком действия; действующий ключ важнее пробного периода. Без рекламы и обязательных подписок.
- **Сворачиваемые бэкапы:** список резервных копий сгруппирован по дням и свёрнут по умолчанию, добавлены удаление одной копии и «Удалить старые» (оставить 3/5/10); импорт и экспорт объединены в подменю.
- **Фиксация блоков:** замок запрещает перетаскивание и ручной ресайз (текст, цвет, связи и удаление доступны), плюс массовые цвет/метка/замок для выделенных блоков.
- **Шаг 4 обучения:** вложенный блок и поиск в песочнице разобраны в подшагах 4.1–4.5 без затрагивания реальных заметок.

### Что нового в 1.2.1

- **Интерактивный 8-шаговый квест обучения:** реальные действия в изолированной песочнице в памяти (создание и ввод блока, вложенность, крошки, связь, цвет линии, шаблоны, термины `°`), подшаг 7.1 с превращением блока в заметку и финальное сравнение «Бесплатно vs Pro».
- **Структурированное главное меню:** «Разделы» наверху, навигация, «Недавние» и «Продолжить» в отдельном блоке, Pro-пункты убраны из главного меню; все инструменты Pro доступны в верхнем блоке панели «Внешний вид и Pro».
- **Три новых инструмента Pro:** Справочник мира с бэклинками `°`-терминов и упоминаниями, Поиск и замена по всей книге с предпросмотром и одним Undo, Варианты сцены (до 20 снимков блока/ветки с восстановлением в один клик).

### Что нового в 1.2.0

- **Цвет связей:** 6 цветов и сброс для линий графа; сохраняются в undo, копировании/вставке и после перезапуска.
- **Пользовательские шаблоны:** сохранение выделенных блоков или текста в свои шаблоны, вставка и удаление во вкладке «Мои».
- **Обучение в песочнице:** 5 интерактивных шагов в изолированной библиотеке в памяти, не затрагивающих SQLite, бэкапы Vault и буфер обмена.
- **Единые иконки:** логотип Rizoma на фоне `#1B1F26` для Android (adaptive/round/legacy), iOS и desktop.

### Что нового в 1.1.1

- **Undo / Redo:** кнопки `↶`/`↷` на панели и `Ctrl/⌘+Z`, `Ctrl/⌘+Shift+Z`, `Ctrl+Y` для текста, геометрии, блоков, рёбер, разделов, архива и меток (история до 40 шагов).
- **UX-полировка:** ресайз карточек зажат безопасным минимумом, текст не вылезает, кнопки не накладываются; исправлен порядок пунктов меню блока; обновлена иконка приложения.
- **Надёжность:** стресс-тесты на 2000 узлов, защита от коллизий ID при импорте и интерактивные UI-тесты на jsdom.

### Что нового в 1.1.0

- **Кнопка `°` для терминов:** при выделении слова в заметке появляется кнопка `° Связать` (примеры: `Идея°`, `Герой°`); связанный термин подсвечивается, а `↩` возвращает к заметке.
- **Шаблон «Роман»:** готовый раздел с персонажами, миром и локациями, основной сюжетной линией и главами/сценами с вложенностью до четырёх уровней.
- **Pro (необязательно):** темы/шрифты/размер заметок с примеркой до активации, офлайн-ключ ECDSA и экспорт книги в **EPUB 3** или **Печать / PDF**.
- **Экспорт книги:** EPUB 3 (XHTML на каждый корневой блок, вложенная навигация, метки-термины как ссылки) и печать через системный диалог; без Pro показывается превью первой главы в песочнице `<iframe sandbox srcdoc>`. На мобильных печать PDF скрыта в пользу EPUB.

### Что это

- **Граф блоков:** создавайте блоки, связывайте их стрелками и входите внутрь блока (`↳`) для вложенности любого уровня.
- **Заметки:** любой блок можно превратить в заметку или текст и открыть в полноэкранном редакторе с темами и режимом страниц.
- **Метки-термины:** выделите слово внутри заметки и свяжите его с блоком — появится подсветка `°`, а возврат к заметке работает по `↩`.
- **Поиск:** по тексту, номеру (`#42`) и эмодзи; на десктопе используется полнотекстовый поиск SQLite FTS5.
- **Шаблоны и заготовки:** начните с готового проекта или вставьте писательскую/повседневную заготовку в текущий раздел без перекрытия существующих заметок.
- **Архив `.riz`:** сохраняйте фрагменты графа в самодостаточные JSON-файлы и возвращайте их обратно, в том числе на другом устройстве.
- **Vault:** папка хранилища `RizomaVault/` с автоматическими резервными копиями (до 25 копий), ротацией и экспортом разделов и заметок в `.txt`/`.md`.
- **Экспорт книги (Pro):** `☰ → Внешний вид и Pro → Экспорт книги` собирает EPUB 3 или открывает диалог печати/PDF; без Pro доступно превью первой главы.

### Установка и запуск

Скачайте подходящий файл со страницы релизов репозитория.

| Платформа | Файл из релиза | Установка и запуск |
| --- | --- | --- |
| Windows | `*.exe` (NSIS), `*.msi` | Запустить установщик и следовать инструкциям мастера. |
| Linux | `*.AppImage`, `*.deb`, `*.rpm` | `.AppImage`: `chmod +x Rizoma_*.AppImage` и запустить; `.deb`: `sudo dpkg -i Rizoma_*.deb`; `.rpm`: `sudo rpm -i Rizoma_*.rpm`. |
| Android | `app-universal-release.apk`, `app-universal-release.aab` | Открыть APK на устройстве и разрешить установку из неизвестных источников. AAB предназначен для публикации в RuStore. |
| iOS | `Rizoma-ios-unsigned.ipa` | Установить через Sideloadly, AltStore или SideStore (бесплатный Apple ID). |

#### Android

Подписанный `app-universal-release.apk` устанавливается как обычное приложение и обновляется поверх предыдущей версии без потери заметок из `RizomaVault/`. Интерфейс адаптирован под нативные системные отступы (`WindowInsets`, safe-area, edge-to-edge), поддерживает тач-управление графом и автосохранение при сворачивании приложения (`visibilitychange`).

#### iOS

Неподписанный `Rizoma-ios-unsigned.ipa` собирается автоматически в GitHub Actions. Для установки на iPhone/iPad используйте Sideloadly, AltStore или SideStore — платный аккаунт Apple Developer не требуется.

##### Установка на iOS через AltStore / SideStore

1. Установите [AltStore](https://altstore.io/) или [SideStore](https://sidestore.io/) на iPhone/iPad и подключите его к компьютеру (или настройте AltServer/AltDaemon).
2. В приложении откройте вкладку **Sources** → **Add Source** и вставьте прямую raw-ссылку на источник:

   `https://raw.githubusercontent.com/Wereyu-rus/Rizoma/main/altstore-source.json`

3. В источнике **Rizoma** нажмите **Get / Install** — AltStore подпишет `Rizoma-ios-unsigned.ipa` вашим бесплатным Apple ID и установит приложение.

Прямая ссылка на AltStore-источник: [altstore-source.json](https://raw.githubusercontent.com/Wereyu-rus/Rizoma/main/altstore-source.json) (файл лежит в корне репозитория).

#### Системные требования

- **Windows:** Windows 10/11 (WebView2 устанавливается автоматически).
- **Linux:** WebKitGTK 4.1 (`libwebkit2gtk-4.1`).
- **Android:** Android 8+.
- **iOS:** iOS 15+.

### Где хранятся данные и бэкапы

Приложение хранит все данные в папке `RizomaVault/`:

- **Windows:** `Документы\RizomaVault`;
- **Linux:** `~/Documents/RizomaVault` (или `~/Документы/RizomaVault`, если так настроены XDG user-dirs);
- **Android/iOS:** `RizomaVault/` во внутренней sandbox-папке приложения; данные сохраняются при обновлении приложения.

Внутри `RizomaVault/`:

- `rizoma.db` — база данных SQLite (блоки, связи, метки, полнотекстовый индекс FTS5);
- `backups/` — автоматические резервные копии при закрытии окна и по таймеру, с ротацией до 25 копий;
- `exports/` — папка по умолчанию для экспортированных файлов.

На десктопе папку хранилища можно сменить через меню ☰ → Vault и данные → Сменить папку. Экспорт и импорт `.riz` — самодостаточные JSON-файлы, которые можно копировать, переносить и импортировать на другом устройстве; на мобильных платформах они доступны через системные файловые пикеры.

### Сборка из исходников (для разработчиков)

Понадобятся Node.js 20+, pnpm и Rust (stable).

```bash
pnpm install        # установить зависимости фронтенда
pnpm typecheck      # проверка типов
pnpm lint           # линтер
pnpm test           # юнит-тесты (Vitest)
```

#### Режим разработки

```bash
pnpm dev            # только веб-интерфейс (браузер, BrowserStorageAdapter, localStorage)
pnpm tauri dev      # десктоп-приложение с SQLite/FTS5
```

#### Сборка десктопного релиза

```bash
pnpm tauri build    # все цели bundle.targets (Linux: deb/rpm/appimage; Windows: nsis/msi)
```

#### Сборка для Android

Нужны Android SDK/NDK, JDK 17 и настроенный `ANDROID_HOME` (переменные окружения из Android Studio).

```bash
pnpm tauri android init     # создать нативный проект в src-tauri/gen/android (один раз)
pnpm tauri android build    # собрать APK и AAB
```

Готовые файлы находятся в `src-tauri/gen/android/app/build/outputs/`:

- `apk/universal/release/app-universal-release.apk` — universal release APK;
- `bundle/universalRelease/app-universal-release.aab` — AAB для RuStore.

Release-подпись настраивается локально и не попадает в репозиторий: `*.jks`, `*.keystore` и `keystore.properties` исключены через `.gitignore`.

#### Сборка для iOS

Нужны macOS, Xcode и XcodeGen; на Windows сборка iOS недоступна.

```bash
pnpm tauri ios init --ci
pnpm tauri ios build --ci --no-sign --target aarch64
```

Неподписанный `.ipa` упаковывается Tauri CLI (`Payload/Rizoma.app`). В CI тот же шаг выполняет workflow `.github/workflows/ios-build.yml` (запуск вручную или по тегу `v*`) и публикует артефакт `Rizoma-ios-unsigned.ipa`.

#### Системные зависимости для Linux

При сборке на Ubuntu/Debian установите:

```bash
sudo apt-get install -y \
  libwebkit2gtk-4.1-dev \
  build-essential \
  curl wget file \
  libxdo-dev libssl-dev \
  libayatana-appindicator3-dev \
  librsvg2-dev libsqlite3-dev \
  patchelf
```

#### Проверки Rust

```bash
cargo fmt --check
cargo clippy -- -D warnings
cargo test
```

### Обратная связь

О найденных проблемах и предложениях сообщайте в GitHub Issues репозитория Rizoma.

### Лицензия

Открытое ядро Rizoma распространяется под лицензией [Apache License 2.0](LICENSE). Copyright © 2026 Wereyu-rus.

Содержимое директории `src/pro/` является проприетарным расширением автора и НЕ покрывается Apache License 2.0. Оно распространяется на условиях файла [`src/pro/LICENSE`](src/pro/LICENSE): копирование, модификация и распространение в сторонних сборках или коммерческих продуктах без письменного разрешения автора запрещены.
