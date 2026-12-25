# Rizoma 1.0

Rizoma - offline-first приложение для сюжетного блупринта и базы знаний. Это граф блоков с вложенностью (матрёшкой `↳`), связями, метками-терминами (`°` с возвратом `↩`), мультивыделением, архивом и полноэкранным редактором заметок. Все данные хранятся локально.

Стек: Tauri 2.0 (Rust) + TypeScript + SQLite (FTS5). Весь UI - Vanilla TS/CSS, без фреймворков.

---

* Что это

- Граф блоков: создавайте блоки, связывайте их стрелками, входите внутрь блока (`↳`) для вложенности любого уровня.
- Заметки: любой блок можно сделать заметкой/текстом и открыть в полноэкранном редакторе с темами и режимом страниц.
- Метки-термины: внутри заметки выделите слово и свяжите его с блоком - появится подсветка `°`, возврат к заметке по `↩`.
- Поиск: по тексту, номеру (`#42`) и эмодзи; на десктопе - через SQLite FTS5.
- Архив: сохраняйте фрагменты графа и возвращайте их обратно.
- Vault: папка хранилища, резервные копии с ротацией, экспорт/импорт `.riz`, экспорт разделов и заметок в `.txt`/`.md`.

---

* Установка и запуск

* Готовые артефакты

Скачайте артефакт нужной платформы со страницы релиза репозитория.

Linux

| Файл | Как запустить |
| --- | --- |
| `Rizoma_*.AppImage` | `chmod +x Rizoma_*.AppImage` и запустить. |
| `*.deb` | `sudo dpkg -i Rizoma_*.deb` (или через менеджер пакетов). |
| `*.rpm` | `sudo rpm -i Rizoma_*.rpm`. |

Windows

| Файл | Как запустить |
| --- | --- |
| NSIS `*.exe` | Запустить установщик. |
| MSI `*.msi` | Запустить MSI-инсталлятор. |

Android

| Файл | Как установить |
| --- | --- |
| `Rizoma-2.0.3-android-universal.apk` | Установить подписанный APK на устройство (разрешить установку из неизвестных источников). Обновление поверх установленной версии сохраняет заметки из `RizomaVault/`. |
| `*.aab` | Android App Bundle для публикации в RuStore. |

iOS

| Файл | Как установить |
| --- | --- |
| `Rizoma-ios-unsigned.ipa` | Неподписанный IPA из GitHub Actions; установка на iPhone/iPad через Sideloadly или AltStore без платного аккаунта Apple Developer. |

### Поддерживаемые платформы

| Платформа | Артефакты |
| --- | --- |
| Windows | `.exe` (NSIS), `.msi` |
| Linux | `.AppImage`, `.deb`, `.rpm` |
| Android | `.apk` (подписанный), `.aab` (для RuStore) |
| iOS | `.ipa` (неподписанный, облачная сборка GitHub Actions) |

### Требования

- Windows: Windows 10/11 (WebView2 устанавливается автоматически).
- Linux: WebKitGTK 4.1 (`libwebkit2gtk-4.1`).
- Android: Android 8+ (минимальная версия задаётся нативным проектом).
- iOS: iOS 15+.

---

* Мобильные версии Rizoma 2.0 (Android & iOS)

### Android

- Установка через подписанный `.apk`; обновление поверх установленной версии не удаляет заметки из `RizomaVault/`.
- Подготовка `.aab` (Android App Bundle) для публикации в RuStore.
- Адаптация под нативные системные отступы (`WindowInsets`, safe-area, edge-to-edge), тач-управление графом (перетаскивание, pinch-zoom, нижние панели инструментов).
- Автосохранение и сброс WAL/резервная копия при сворачивании приложения через `visibilitychange`/`pagehide`/`freeze`.

### iOS

- Автоматическая облачная сборка неподписанного `.ipa` через GitHub Actions: workflow `.github/workflows/ios-build.yml` запускается вручную (`workflow_dispatch`) или при пуше тегов `v*`.
- Артефакт `Rizoma-ios-unsigned.ipa` собирается на macOS-раннере и публикуется в артефактах workflow.
- Установка на iPhone/iPad через Sideloadly или AltStore — платный аккаунт Apple Developer не требуется.

---

* Где хранятся данные и бэкапы

Приложение хранит всё в папке `RizomaVault/` внутри каталога «Документы» (с учётом XDG user-dirs):

- Linux: `~/Documents/RizomaVault` (или `~/Документы/RizomaVault`, если так настроены user-dirs);
- Windows: `Документы\RizomaVault`;
- Android/iOS: `RizomaVault/` во внутренней sandbox-папке приложения; данные сохраняются при обновлении приложения, экспорт/импорт `.riz` доступен через системные файловые пикеры.

Внутри папки:

- `rizoma.db` - база данных SQLite (блоки, связи, метки, полнотекстовый индекс FTS5);
- `backups/` - резервные копии (автоматически при закрытии окна и по таймеру, до 25 копий);
- `exports/` - папка по умолчанию для нативных экспортов.

Папку хранилища можно сменить через меню ☰ → Vault и данные → Сменить папку.

Резервные копии и экспорт `.riz` - это самодостаточные JSON-файлы: их можно копировать, переносить и импортировать на другой машине.

---

* Сборка из исходников

Нужны Node.js 20+ и pnpm, а также Rust (stable).

```bash
pnpm install        # установить зависимости фронтенда
pnpm typecheck      # проверка типов
pnpm lint           # линтер
pnpm test           # юнит-тесты (Vitest)
```

### Режим разработки

```bash
pnpm dev            # только веб-интерфейс (браузер, BrowserStorageAdapter)
pnpm tauri dev      # десктоп-приложение с SQLite/FTS5
```

### Сборка релиза

```bash
pnpm tauri build    # соберёт все цели bundle.targets (Linux: deb/rpm/appimage; Windows: nsis/msi)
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

Неподписанный `.ipa` упаковывается Tauri CLI (`Payload/Rizoma.app`). В CI тот же шаг выполняет workflow `.github/workflows/ios-build.yml` и публикует артефакт `Rizoma-ios-unsigned.ipa`.

* Системные зависимости для Linux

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

* Проверки Rust

```bash
cargo fmt --check
cargo clippy -- -D warnings
cargo test
```

---

* Известные ограничения беты

- Текущая версия — `v2.0.3`: возможны расхождения UX с legacy-эталоном и неожиданные ошибки.
- Автообновление пока не настроено — новые версии ставятся вручную поверх старых (данные в `RizomaVault/` при этом сохраняются).
- Нативный экспорт `.txt`/`.md`, смена папки и диалоги импорта/экспорта доступны только в десктопе; веб-режим (`pnpm dev`) работает через `localStorage` и браузерные скачивания.

О найденных проблемах сообщайте в GitHub Issues репозитория Rizoma.
