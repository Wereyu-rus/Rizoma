# План: полировка меню и обучения перед v1.2.1

## Факты по коду

- Главное меню строится динамически в `src/ui/modals.ts::openMenu`; в `index.html` пунктов меню нет.
- Плашка обучения в коде называется `#tutorialBanner` (`index.html:171`, `src/ui/styles/onboarding.css:203`), а не `#tourBanner`.
- Сейчас `#modalOverlay` имеет `z-index:400`, `#tutorialBanner` — `1150`, `#tourOverlay` — `1200`. При открытой модалке `onboarding.ts:1058` уже ставит `body.tour-modal`.
- В `panel.ts` блок `buildToolsHtml()` содержит все Pro-инструменты, но расположен внизу панели после настроек внешнего вида.

## 1. Главное меню `≡`

**Файлы:** `src/pro/index.ts`, `src/ui/modals.ts`, `src/ui/styles/modals.css`, `src/pro/panel.ts` (при необходимости `src/pro/pro.css`).

1. В `src/pro/index.ts` для расширений меню:
   - «Экспорт книги» — добавить `inMenu: false`.
   - «Справочник мира» — `inMenu: false`, сохранить `inPage: true`.
   - «Поиск и замена» — `inMenu: false`, сохранить `inPage: true`.
   - «Внешний вид и Pro» — оставить единственным пунктом `inMenu: true`.
   - Не менять `inPage`/`inCard` у статистики, TTS, вариантов сцены; экспорт в шторке редактора не добавлять.

2. В `openMenu()` (`src/ui/modals.ts`) собрать меню группами, сохранив `data-act` и `data-ext-idx`:
   - Верхний навигационный блок: `Разделы` первым пунктом, ниже условные `Недавние` и `Продолжить`. Затем **сильный разделитель** `<hr class="menu-sep menu-sep-strong">`.
   - Группа 1: `Вставить шаблон`, `Архив`.
   - Группа 2: `Импорт раздела`, `Экспорт текущего раздела`, `Vault и бэкапы` (только если `vault.isDesktopVault()`).
   - Группа 3: пункты `menuExtensionsFor("menu")` — после правки это только `Внешний вид и Pro`.
   - Группа 4: `Справка`, `Пройти обучение заново`, строка `Язык`.
   - Между соседними непустыми группами вставлять тонкий `<hr class="menu-sep">`; не выводить разделитель перед пустой группой (например, без Vault или без Pro-расширений).

3. В `src/ui/styles/modals.css` добавить стили:
   - `.menu-sep` — тонкая линия `1px solid var(--border)`, вертикальные отступы, без стандартной рамки `<hr>`.
   - `.menu-sep-strong` — более заметная линия (`var(--border-strong)` или `2px`), отделяющая верхний блок от функций.

4. В `src/pro/panel.ts` перенести вызов `buildToolsHtml()` в начало `buildHtml()` — сразу после `modal-header`, до темы/шрифтов/примерки. Блок уже содержит кнопки экспорта, статистики, TTS, справочника, поиска/замены и вариантов сцены; все бывшие пункты меню остаются доступны в верхнем блоке быстрого доступа. Обработчики `data-act="open-*"` не менять. При необходимости поправить отступы `.pro-tools-section` в `src/pro/pro.css`.

## 2. Перекрытие плашки обучения на модалках

**Файлы:** `src/ui/styles/tutorial.css`, при необходимости `src/ui/onboarding.ts`.

- Причина: `#tutorialBanner` (`z-index:1150`) рисуется выше `#modalOverlay` (`z-index:400`), поэтому на шаге `pick-target` перекрывает заголовок «Связать термин».
- Исправить в `tutorial.css` рядом с существующими правилами `body.tour-modal`: скрывать плашку только при открытой модалке:
  - `body.tour-modal #tutorialBanner { display: none; }`.
- Класс `tour-modal` уже синхронизируется в `onboarding.ts:1058` по событию `modalVisibilityChanged`; после закрытия модалки плашка вернётся автоматически. `z-index` модалки и `#tourOverlay` не поднимать, чтобы подсказка обучения оставалась поверх модального окна.
- Изменений в `index.html` не требуется; проверить, что используется фактический id `#tutorialBanner`, а не `#tourBanner`.

## 3. Шаг 8 обучения: «Бесплатно навсегда»

**Файлы:** `src/i18n/ru.ts`, `src/i18n/en.ts`, `src/ui/onboarding.ts`.

1. Расширить список до 9 пунктов, сохранив существующие ключи и добавив 5 новых в оба файла:

| Ключ | RU | EN |
|---|---|---|
| `tour.free.graphs` | Безлимитные графы, разделы и вложенные матрёшки (↳) | Unlimited graphs, sections and nested levels (↳) |
| `tour.free.edges` | Связи между блоками и 6 цветов оформления карточек и линий | Links between blocks and 6 colors for cards and lines |
| `tour.free.editor` | Полноэкранный редактор и живые термины (Слово°) с возвратом (↩) | Full-screen editor and live terms (Word°) with backlinks (↩) |
| `tour.free.templates` | Встроенные шаблоны проектов, вставка заготовок и свой Архив шаблонов | Built-in project templates, ready-made snippets and your own Template Archive |
| `tour.free.search` | Мгновенный поиск по всей книге, номерам #N и вложенным уровням | Instant search across the whole book, #N numbers and nested levels |
| `tour.free.history` | Умная отмена и повтор действий (Undo / Redo) и групповое выделение | Smart undo and redo (Undo / Redo) and multi-select |
| `tour.free.local` | Полностью офлайн-работа без регистрации, рекламы и подписок | Fully offline: no sign-up, ads or subscriptions |
| `tour.free.json` | Экспорт/импорт файлов .json | Import and export of .json files |
| `tour.free.backups` | Автоматические локальные бэкапы | Automatic local backups |

2. В `renderPanel()` (`src/ui/onboarding.ts`) для `isCompare` собирать левую колонку из массива этих 9 ключей вместо четырёх захардкоженных `<li>`. Порядок пунктов — как в таблице; правая колонка Pro остаётся без изменений.

3. Убрать дубль `RU | EN` на Шаге 8: в `renderPanel()` не выводить `langSwitchHtml(true, "tour-lang")` в `.tour-head`, когда `isCompare === true`. Переключатель в верхней плашке `#tutorialBanner` остаётся, поэтому на Шаге 8 виден ровно один переключатель. На остальных шагах переключатель в карточке сохранить — он нужен, когда модалка скрывает плашку по п.2.

## 4. Тесты и проверка

- `tests/pro-features.test.ts`: обновить ожидание меню Pro с `["🎨","📚","📖","🔁"]` на `["🎨"]`; проверить, что экспорт/справочник/поиск имеют `inMenu: false`, а `page`/`card` остаются прежними.
- `tests/tutorial-quest.test.ts`: на Шаге 8 проверять 9 пунктов `.tour-compare section.free li` и наличие новых текстов; проверить отсутствие переключателя языка внутри `.tour-head` на `compare` (и ровно один видимый переключатель с учётом плашки). Существующий тест смены языка на шагах 2/5/7 должен остаться зелёным.
- `tests/tutorial-flow.test.ts` или `tests/tutorial-quest.test.ts`: добавить проверку, что при открытой модалке у `body` есть `tour-modal`, а CSS содержит правило скрытия `#tutorialBanner`.
- `tests/ui-interaction.test.ts`: расширить тест меню проверкой разделителей/групп и отсутствия дублей Pro-пунктов; существующий порядок `Разделы → Недавние → Продолжить` сохраняется.
- `tests/i18n.test.ts`: существующая проверка симметрии ключей `ru.ts`/`en.ts` должна проходить без изменений; новые ключи добавлять одновременно в оба файла.
- После реализации прогнать целевые тесты, затем `pnpm typecheck` и `pnpm lint` по правилам проекта.
