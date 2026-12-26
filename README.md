# Rizoma 1.0

**Rizoma** — offline-first приложение для сюжетного блупринта и базы знаний. Это граф блоков с вложенностью, связями, метками-терминами, архивом и полноэкранным редактором заметок. Все данные хранятся локально.

**Стек:** Tauri 2.0 + Rust + TypeScript + SQLite (FTS5). Интерфейс — Vanilla TS/CSS, без фреймворков.

## Что это

- **Граф блоков:** создавайте блоки, связывайте их стрелками и входите внутрь блока (`↳`) для вложенности любого уровня.
- **Заметки:** любой блок можно превратить в заметку или текст и открыть в полноэкранном редакторе с темами и режимом страниц.
- **Метки-термины:** выделите слово внутри заметки и свяжите его с блоком — появится подсветка `°`, а возврат к заметке работает по `↩`.
- **Поиск:** по тексту, номеру (`#42`) и эмодзи; на десктопе используется полнотекстовый поиск SQLite FTS5.
- **Архив `.riz`:** сохраняйте фрагменты графа в самодостаточные JSON-файлы и возвращайте их обратно, в том числе на другом устройстве.
- **Vault:** папка хранилища `RizomaVault/` с автоматическими резервными копиями (до 25 копий), ротацией и экспортом разделов и заметок в `.txt`/`.md`.

## Установка и запуск

Скачайте подходящий файл со страницы релизов репозитория.

| Платформа | Файл из релиза | Установка и запуск |
| --- | --- | --- |
| Windows | `*.exe` (NSIS), `*.msi` | Запустить установщик и следовать инструкциям мастера. |
| Linux | `*.AppImage`, `*.deb`, `*.rpm` | `.AppImage`: `chmod +x Rizoma_*.AppImage` и запустить; `.deb`: `sudo dpkg -i Rizoma_*.deb`; `.rpm`: `sudo rpm -i Rizoma_*.rpm`. |
| Android | `app-universal-release.apk`, `app-universal-release.aab` | Открыть APK на устройстве и разрешить установку из неизвестных источников. AAB предназначен для публикации в RuStore. |
| iOS | `Rizoma-ios-unsigned.ipa` | Установить через Sideloadly, AltStore или SideStore (бесплатный Apple ID). |

### Android

Подписанный `app-universal-release.apk` устанавливается как обычное приложение и обновляется поверх предыдущей версии без потери заметок из `RizomaVault/`. Интерфейс адаптирован под нативные системные отступы (`WindowInsets`, safe-area, edge-to-edge), поддерживает тач-управление графом и автосохранение при сворачивании приложения (`visibilitychange`).

### iOS

Неподписанный `Rizoma-ios-unsigned.ipa` собирается автоматически в GitHub Actions. Для установки на iPhone/iPad используйте Sideloadly, AltStore или SideStore — платный аккаунт Apple Developer не требуется.

#### Установка на iOS через AltStore / SideStore

1. Установите [AltStore](https://altstore.io/) или [SideStore](https://sidestore.io/) на iPhone/iPad и подключите его к компьютеру (или настройте AltServer/AltDaemon).
2. В приложении откройте вкладку **Sources** → **Add Source** и вставьте прямую raw-ссылку на источник:

   `https://raw.githubusercontent.com/Wereyu-rus/Rizoma/main/altstore-source.json`

3. В источнике **Rizoma** нажмите **Get / Install** — AltStore подпишет `Rizoma-ios-unsigned.ipa` вашим бесплатным Apple ID и установит приложение.

Прямая ссылка на AltStore-источник: [altstore-source.json](https://raw.githubusercontent.com/Wereyu-rus/Rizoma/main/altstore-source.json) (файл лежит в корне репозитория).

### Системные требования

- **Windows:** Windows 10/11 (WebView2 устанавливается автоматически).
- **Linux:** WebKitGTK 4.1 (`libwebkit2gtk-4.1`).
- **Android:** Android 8+.
- **iOS:** iOS 15+.

## Где хранятся данные и бэкапы

Приложение хранит все данные в папке `RizomaVault/`:

- **Windows:** `Документы\RizomaVault`;
- **Linux:** `~/Documents/RizomaVault` (или `~/Документы/RizomaVault`, если так настроены XDG user-dirs);
- **Android/iOS:** `RizomaVault/` во внутренней sandbox-папке приложения; данные сохраняются при обновлении приложения.

Внутри `RizomaVault/`:

- `rizoma.db` — база данных SQLite (блоки, связи, метки, полнотекстовый индекс FTS5);
- `backups/` — автоматические резервные копии при закрытии окна и по таймеру, с ротацией до 25 копий;
- `exports/` — папка по умолчанию для экспортированных файлов.

На десктопе папку хранилища можно сменить через меню ☰ → Vault и данные → Сменить папку. Экспорт и импорт `.riz` — самодостаточные JSON-файлы, которые можно копировать, переносить и импортировать на другом устройстве; на мобильных платформах они доступны через системные файловые пикеры.

## Сборка из исходников (для разработчиков)

Понадобятся Node.js 20+, pnpm и Rust (stable).

```bash
pnpm install        # установить зависимости фронтенда
pnpm typecheck      # проверка типов
pnpm lint           # линтер
pnpm test           # юнит-тесты (Vitest)
```

### Режим разработки

```bash
pnpm dev            # только веб-интерфейс (браузер, BrowserStorageAdapter, localStorage)
pnpm tauri dev      # десктоп-приложение с SQLite/FTS5
```

### Сборка десктопного релиза

```bash
pnpm tauri build    # все цели bundle.targets (Linux: deb/rpm/appimage; Windows: nsis/msi)
```

### Сборка для Android

Нужны Android SDK/NDK, JDK 17 и настроенный `ANDROID_HOME` (переменные окружения из Android Studio).

```bash
pnpm tauri android init     # создать нативный проект в src-tauri/gen/android (один раз)
pnpm tauri android build    # собрать APK и AAB
```

Готовые файлы находятся в `src-tauri/gen/android/app/build/outputs/`:

- `apk/universal/release/app-universal-release.apk` — universal release APK;
- `bundle/universalRelease/app-universal-release.aab` — AAB для RuStore.

Release-подпись настраивается локально и не попадает в репозиторий: `*.jks`, `*.keystore` и `keystore.properties` исключены через `.gitignore`.

### Сборка для iOS

Нужны macOS, Xcode и XcodeGen; на Windows сборка iOS недоступна.

```bash
pnpm tauri ios init --ci
pnpm tauri ios build --ci --no-sign --target aarch64
```

Неподписанный `.ipa` упаковывается Tauri CLI (`Payload/Rizoma.app`). В CI тот же шаг выполняет workflow `.github/workflows/ios-build.yml` (запуск вручную или по тегу `v*`) и публикует артефакт `Rizoma-ios-unsigned.ipa`.

### Системные зависимости для Linux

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

### Проверки Rust

```bash
cargo fmt --check
cargo clippy -- -D warnings
cargo test
```

## Обратная связь

О найденных проблемах и предложениях сообщайте в GitHub Issues репозитория Rizoma.

## Лицензия

Проект распространяется под лицензией [Apache License 2.0](LICENSE). Copyright © 2026 Wereyu-rus.
