# План: интерактивное обучение из 8 шагов

Исполнитель: DeepSeek (Code mode). Стек: TypeScript, Vanilla CSS, Vitest. Новых зависимостей нет, Rust не меняется, `legacy/` не трогаем.

## 0. Что показал код

План составлен по файлам `src/`. `index.html`, `tests/`, `package.json` и `docs/` по условию задачи **не читались**. Всё, что от них зависит, помечено «ПРОВЕРИТЬ» или вынесено в шаг A.

| Ожидание в задаче | Факт в коде | Решение |
|---|---|---|
| Оверлей перехватывает клики | `#tourOverlay` и `#tourSpotlight` уже `pointer-events:none`. Мешают карточка подсказки, затемнение `.75` и то, что шаги не ждут действий | `none` сохраняем, переделываем размещение карточки, затемнение и логику шагов |
| `Store`/`Canvas` дают события | Шины событий нет, есть только `onSaveError` и `onHistoryChange` | Добавляем типизированный `Emitter` (`store.events`) |
| В шапке есть стрелка «назад» | В коде холста её нет, возврат идёт через крошки. `#pageBack` относится к редактору | Подсвечиваем **кнопку родительского уровня** в `#crumbs`; новый контрол не вводим (паритет с v1.9.4) |
| «Архив шаблонов» | Это две функции: «Архив» (`archiveSelection`, **убирает блоки с холста**) и «Мои шаблоны» (`saveSelectionAsTemplate`) | Ведём к «Моим шаблонам» (`#btnMultiTemplate`); вставка заготовки и отправка в архив тоже засчитываются |
| Финальное окно предлагает «Дневник» | В `openNewBookPresetModal` есть «Роман», но нет `diary` | Добавляем карточку `diary` |
| Песочница полностью исчезает | `closeTour` вызывает `endSandbox()`, но не перерисовывает холст: блоки песочницы остаются в DOM | Исправляем в `closeTour` |

Ограничения платформ, отражённые в текстах: PDF недоступен на мобильных, TTS не работает в Android WebView (`src/pro/i18n.ts`), панель бэкапов показывается только при `vault.isDesktopVault()`.

## 1. Файлы

- [NEW] `src/state/events.ts`: `Emitter`, `AppEvent`.
- [NEW] `src/ui/tutorialLayout.ts`: чистая геометрия.
- [NEW] `src/ui/styles/tutorial.css`: все новые стили.
- [MOD] `src/ui/tutorialScene.ts`: старые сцены и слоты удалить, вместо них модель квеста.
- [MOD] `src/ui/onboarding.ts`: контроллер квеста.
- [MOD] `src/state/store.ts`, `src/ui/canvas.ts`, `src/ui/panels.ts`, `src/ui/page.ts`, `src/ui/modals.ts`, `src/ui/viewport.ts`: события и точечные правки.
- [MOD] `src/main.ts`: `import "./ui/styles/tutorial.css";` сразу после `onboarding.css`.
- [MOD] `src/i18n/ru.ts`, `src/i18n/en.ts`.
- [NEW] `tests/tutorial-layout.test.ts`, `tests/tutorial-quest.test.ts`; [MOD] существующие тесты обучения.

**Не редактировать `onboarding.css` и `tools.css`**: в них комментарии в смешанной кодировке, пересохранение может испортить файл. Переопределения пишем в `tutorial.css`.

## 2. События: `src/state/events.ts`

```ts
import type { Edge, EdgeStyle, NodeColor } from "../domain/types";

export type AppEvent =
  | { type: "nodeCreated"; nodeId: string }
  | { type: "nodesDeleted"; nodeIds: string[] }
  | { type: "nodeEdited"; nodeId: string; field: "text" | "pageTitle"; length: number }
  | { type: "nodeColored"; nodeId: string; color: NodeColor | null }
  | { type: "pathChanged"; from: string[]; to: string[] }
  | { type: "edgeCreated"; edge: Edge }
  | { type: "edgeStyled"; edge: Edge; patch: Partial<EdgeStyle> }
  | { type: "templateSaved"; templateId: string }
  | { type: "templateInserted" }
  | { type: "archived"; count: number }
  | { type: "termMarked"; nodeId: string; term: string }
  | { type: "historyRestored" }
  // события UI
  | { type: "viewChanged" }
  | { type: "selectModeChanged"; on: boolean }
  | { type: "selectionChanged"; count: number }
  | { type: "edgeSelectionChanged"; open: boolean }
  | { type: "pageVisibilityChanged"; open: boolean }
  | { type: "termSelectionChanged"; text: string }
  | { type: "modalVisibilityChanged"; open: boolean };

export class Emitter<E> {
  private readonly listeners = new Set<(event: E) => void>();

  subscribe(listener: (event: E) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emit(event: E): void {
    for (const listener of Array.from(this.listeners)) {
      try {
        listener(event);
      } catch (err) {
        console.error("[events]", err);
      }
    }
  }
}
```

В `Store`: `readonly events = new Emitter<AppEvent>();`. Все `emit` синхронные, **после** мутации и `scheduleSave()`. При раннем `return` события нет.

| Метод `Store` | Событие |
|---|---|
| `createNode`, `createTargetNode` | `nodeCreated` |
| `deleteNodes` (при `removed > 0`) | `nodesDeleted` |
| `recordEdit` | `nodeEdited`, `length = (node[field] ?? "").length` |
| `setNodeColor` | `nodeColored` |
| `navigateTo` | `pathChanged`; `from = this.path.slice()` снять до изменения. `enterNode` вызывает `navigateTo`, второй emit не нужен |
| `addEdge`, `setEdgeStyle` | `edgeCreated`, `edgeStyled` |
| `saveSelectionAsTemplate`, `saveTextAsTemplate` | `templateSaved` |
| `insertUserTemplate`, `applySnippetToCurrentGraph` | `templateInserted` |
| `archiveSelection` | `archived` |
| `applyTermMark` | `termMarked` |
| `restoreSnapshot` (успех) | `historyRestored` |

| Место в UI | Событие |
|---|---|
| `Viewport.applyView` (в конце) | `viewChanged` |
| `CanvasView.setSelectMode` (в конце, после фактической смены) | `selectModeChanged` |
| `PanelsView.updateMultiTools` (в конце) | `selectionChanged` |
| `CanvasView.selectEdge` / `deselectEdge` (в конце, после ранних return) | `edgeSelectionChanged` |
| `PageEditorView.openPageMode` / `closePageMode` / `goToMarkTarget` (после скрытия) / `hidePageModeAfterHistory` | `pageVisibilityChanged` |
| `PageEditorView.updateSelectionBar` (`txt` или `""`) | `termSelectionChanged` |
| `ModalsView.openModal` / `closeModal` | `modalVisibilityChanged` |

Во views использовать `this.ctx.store.events.emit(...)`.

**Важно:** `store.createNode` эмитит до `addNodeEl`, а `enterNode` до `render()`. Поэтому слушатель обучения не читает DOM синхронно, а откладывает синхронизацию через `queueMicrotask`.

## 3. Модель квеста: `src/ui/tutorialScene.ts`

```ts
export const TUTORIAL_STEP_IDS = [
  "welcome", "create", "nesting", "back", "link", "templates", "terms", "compare",
] as const;
export type TutorialStepId = (typeof TUTORIAL_STEP_IDS)[number];

export type TutorialPhase =
  | "welcome" | "create" | "type" | "enter" | "back" | "link" | "color"
  | "select-mode" | "select-nodes" | "save-template"
  | "open-page" | "select-word" | "link-word" | "pick-target" | "compare";

export interface QuestRefs {
  nodeId: string | null;
  secondId: string | null;
  pageId: string | null;
  /** Храним id, а не ссылку: undo пересоздаёт объекты. */
  edge: { from: string; to: string } | null;
}

export interface QuestSnapshot {
  nodeExists: boolean;
  edgeExists: boolean;
  selectMode: boolean;
  selectedCount: number;
  pageOpen: boolean;
  termSelected: boolean;
  modalOpen: boolean;
}

export type Completion = "none" | "ready" | "auto";

export function phaseFor(step: TutorialStepId, s: QuestSnapshot): TutorialPhase;
export function completionFor(step: TutorialStepId, ev: AppEvent, refs: QuestRefs): Completion;
export const AUTO_ADVANCE_MS: Record<TutorialStepId, number>;
```

`phaseFor`:
- `welcome` и `compare`: одноимённые фазы.
- `create`: `nodeExists ? "type" : "create"`; `nesting`: `"enter"`; `back`: `"back"`.
- `link`: `edgeExists ? "color" : "link"`.
- `templates`: `!selectMode` → `"select-mode"`; `selectedCount === 0` → `"select-nodes"`; иначе `"save-template"`.
- `terms`: `!pageOpen` → `"open-page"`; `modalOpen` → `"pick-target"`; `termSelected` → `"link-word"`; иначе `"select-word"`.

`completionFor`:

| Шаг | Событие | Результат |
|---|---|---|
| create | `nodeEdited`, `field: "text"`, `nodeId === refs.nodeId`, `length >= 3` | `ready`: кнопка загорается, печать не прерывается |
| nesting | `pathChanged`, `to.length > from.length` | `auto` |
| back | `pathChanged`, `to.length < from.length` | `auto` |
| link | `edgeStyled` с непустым `patch.color` **или** `nodeColored` с `color !== null`; только если `refs.edge` задан | `auto` |
| templates | `templateSaved`, `templateInserted`, `archived` | `auto` |
| terms | `termMarked` | `auto` |

Для `create` есть и второй путь: `focusout` из textarea созданного блока (раздел 5.1), результат `auto`.

`AUTO_ADVANCE_MS`: create 500, nesting 600, back 600, link 1000, templates 1000, terms 1400; welcome и compare 0 (не используются).

Удалить: `TUTORIAL_LAYOUT`, `TutorialRect`, `TutorialScene`, `getTutorialSlots`, `tutorialSlot`, `buildTutorialScene`, `applyTutorialScene`, `TUTORIAL_BOOK_ID`. В `canvas.createNodeAt` удалить блок `if (this.ctx.store.isSandbox) {...}` целиком: положение блока больше не подменяется, вместо этого двигается камера.

## 4. Геометрия и камера

### 4.1 `src/ui/tutorialLayout.ts` (без DOM)

```ts
export interface ScreenRect { left: number; top: number; width: number; height: number }
export interface WorldRect { x: number; y: number; w: number; h: number }
export type Dock = "top" | "bottom";

export interface LayoutInput {
  viz: ScreenRect;     // видимая область с учётом visualViewport
  topInset: number;    // client Y: нижний край шапки и бейджа
  bottomInset: number; // client Y: верх нижних панелей либо низ viz
  panelW: number;
  panelH: number;
}

export function intersects(a: ScreenRect, b: ScreenRect): boolean;
export function unionRects(rects: ScreenRect[]): ScreenRect | null;
export function chooseDock(target: ScreenRect | null, viz: ScreenRect): Dock;
export function placePanel(dock: Dock, i: LayoutInput): ScreenRect;
export function freeRect(dock: Dock, panel: ScreenRect, i: LayoutInput): ScreenRect;
export function resolvePanel(
  target: ScreenRect | null,
  i: LayoutInput,
): { dock: Dock; panel: ScreenRect; overlaps: boolean };
export function fitCamera(
  world: WorldRect,
  free: ScreenRect,
  vp: { left: number; top: number },
  opts?: { minZ?: number; maxZ?: number; pad?: number },
): { x: number; y: number; z: number };
```

- `chooseDock`: центр цели выше `viz.top + 0.4 * viz.height` → `"bottom"`; центр экрана, низ или `null` → `"top"`.
- `placePanel`: по горизонтали по центру `viz`; `top = topInset + 8` либо `bottomInset - 8 - panelH`.
- `freeRect`: док `top` → от `panel.bottom + 8` до `bottomInset - 8`; док `bottom` → от `topInset + 8` до `panel.top - 8`. Размеры не меньше 1.
- `resolvePanel`: сначала предпочтительный док; при пересечении с целью другой; если пересекаются оба, вернуть вариант с меньшей площадью пересечения и `overlaps: true`.
- `fitCamera`: по умолчанию `minZ 0.4`, `maxZ 1.1`, `pad 16`;
  `z = clamp(min((free.width - 2*pad) / w, (free.height - 2*pad) / h), minZ, maxZ)`;
  `x = free.left - vp.left + free.width / 2 - (world.x + w / 2) * z`, `y` аналогично.

### 4.2 `src/ui/viewport.ts`

Заменить `focusRect` (в `src/` её вызывает только обучение) на:

```ts
focusRectIn(
  world: WorldRect,
  free: ScreenRect,
  opts?: { minZ?: number; maxZ?: number; pad?: number },
): void
```

Метод берёт `viewportEl.getBoundingClientRect()`, вызывает `fitCamera`, пишет `store.view.x/y/z` и вызывает `applyView()`.

### 4.3 Измерения в `onboarding.ts`

- `viz`: `visualViewport` (`offsetLeft`, `offsetTop`, `width`, `height`), иначе `innerWidth/innerHeight`.
- `topInset`: максимум `bottom` у `#tutorialBanner` и `#bar`; при открытом редакторе вместо `#bar` брать `#pageTop`.
- `bottomInset`: минимум `top` у видимых `#blockTools`, `#multiTools`, `#edgePopup.bottom-sheet.visible` и низа `viz`. Элементы с нулевой высотой пропускать. При открытом редакторе или модалке брать только низ `viz`.
- Мировой прямоугольник блока: `n.w || NODE_W`, `n.h || 90`, расширить на 20 со всех сторон (бейдж и порт выступают наружу).
- Порядок: отрисовать карточку → измерить → `resolvePanel` → `freeRect` → `focusRectIn` → обновить вырезку. Для фаз с камерой передавать в `resolvePanel` `null` (док `top`): блок сам приедет в свободную половину, цикла зависимостей нет.
- Если `overlaps` или `freeRect.height < 120`: добавить карточке класс `compact`, измерить и посчитать заново.

Камера двигается **только при входе в фазу** `type`, `enter`, `link`, `select-nodes`, `open-page` и при `visualViewport.resize`/`orientationchange` в этих фазах. Панорамирование пользователя не отменяем.

### 4.4 Вырезка

`#tourSpotlight` остаётся одним элементом с `box-shadow`. `#tourPulse` создавать из кода внутри `#tourOverlay`, чтобы не менять `index.html`.

`schedulePosition()` объединяет вызовы в один `requestAnimationFrame` (запасной вариант `setTimeout(..., 16)`). Постоянный цикл rAF не запускать. Источники:
- `viewChanged` и остальные события шины;
- `ResizeObserver` (если есть) на цели и карточке, переподписка при смене цели;
- `window`: `resize`, `orientationchange`, `scroll` (capture), `pointermove` (capture, passive), `transitionend` (capture);
- `visualViewport`: `resize`, `scroll`.

Все подписки складывать в `private disposers: Array<() => void>` и снимать в `closeTour`.

## 5. Контроллер: `src/ui/onboarding.ts`

Сохранить: обработчики `templateOverlay` и `desktopOnboardingBanner` в конструкторе, `maybeShow`, `restartTour`, `isTutorialActive`, `captureEmptyStarter`, `pruneEmptyStarterSection`, ПК-плашку, `openTemplateChooser`, `TourController`.

```ts
export interface TourStep { id: TutorialStepId }
export function getTutorialSteps(): TourStep[]; // тексты берутся через t() при рендере

private refs: QuestRefs;
private phase: TutorialPhase | null = null;
private done = false;
private seeding = false;
private syncQueued = false;
private advanceTimer: number | null = null;
private disposers: Array<() => void> = [];

private enterStep(): void;
private leaveStep(): void;
private onEvent(ev: AppEvent): void;
private scheduleSync(): void;
private sync(force?: boolean): void;
private schedulePosition(): void;
private snapshot(): QuestSnapshot;
private markDone(mode: "ready" | "auto"): void;
private advance(fromIndex: number): void;
private renderPanel(): void;
private targetsFor(phase: TutorialPhase): { hole: ScreenRect | null; pulse: ScreenRect | null };
private focusCamera(phase: TutorialPhase): void;
private ensureRoot(): void;
private ensureNode(): string;
private ensureSecond(): string;
private ensurePage(): string;
private openEdgeMenu(): void;
```

`takeTutorialSlot`, `getMobileTourSteps` и `MOBILE_TOUR_STEPS` удалить (последняя фиксирует язык при импорте). Сначала найти их использования в `tests/` и поправить.

### 5.1 Поток

- `onEvent`: выйти, если тур неактивен или `seeding`. `viewChanged` → только `schedulePosition()`. Для `nodeCreated` на шаге `create`, когда `refs.nodeId` пуст или блок удалён, записать id. Для `edgeCreated` на шаге `link` записать `refs.edge` и запланировать `openEdgeMenu`. Затем `completionFor` → `markDone`, в конце `scheduleSync()`.
- `sync`: снимок → `phaseFor`. При смене фазы (или `force`): классы `body`, `renderPanel()`, док, камера. Затем `schedulePosition()`.
- `markDone("ready")`: показать «Отлично, далее →». `markDone("auto")`: то же и таймер `advance(index)` на `AUTO_ADVANCE_MS`. Если `renderPanel()` сработал после выполнения, кнопка сразу видима (`done === true`).
- `advance(fromIndex)`: выйти, если `tour.index !== fromIndex` (защита от двойного перехода по таймеру и клику). Иначе очистить таймер, `leaveStep()`, `tour.next()`, `enterStep()`.
- `enterStep`: `done = false`, `phase = null`; подготовка сцены под `seeding = true` в `try/finally`; затем `sync(true)`.
- `leaveStep` тоже выполнять под `seeding = true`, чтобы закрытие панелей не засчиталось как действие.
- «Пропустить шаг» вызывает `advance`. Нужную сцену готовит `enterStep` следующего шага, поэтому пропустить можно любой шаг.
- `historyRestored` и `nodesDeleted`: если шаг не выполнен и нужный блок пропал, снова вызвать `enterStep()`. Для `create` достаточно обнулить `refs.nodeId`.

**Кнопки карточки.** На `pointerdown` и `mousedown` по `#tourTooltip button` вызывать `preventDefault()`: иначе textarea теряет фокус до клика, а в редакторе пропадает выделение. Кнопка «Отлично» есть в разметке с начала фазы с атрибутом `hidden`; `markDone` только снимает `hidden` и не пересоздаёт `innerHTML`, иначе клик потеряется.

**Снятие фокуса.** `document.addEventListener("focusout", ...)`: шаг `create`, цель `textarea` внутри `.node` с `dataset.id === refs.nodeId`, `document.visibilityState === "visible"` → `markDone("auto")`.

### 5.2 Шаги

| # | Подготовка в `enterStep` | Фаза → вырезка (пульс) | `leaveStep` |
|---|---|---|---|
| 1 welcome | Ничего: холст пуст после `beginSandbox()` | Карточка по центру, лёгкое затемнение (`dim`) | — |
| 2 create | `ensureRoot` | `create`: на coarse → `#fab`; на ПК → виртуальный прямоугольник 280×120 в центре свободной зоны (пульс `#fab`). `type`: созданный блок | `blur()` textarea |
| 3 nesting | `ensureRoot`, `ensureNode` | `enter`: `.badge` блока `refs.nodeId` | — |
| 4 back | Если `path` пуст: `canvas.enterNode(ensureNode())` | `back`: `[data-tour="crumb-parent"]`, док снизу | — |
| 5 link | `ensureRoot`, `ensureNode`, `ensureSecond` | `link`: объединение двух блоков (пульс `.port` первого). `color`: видимый `#edgePopup`, иначе `hit` линии | `canvas.deselectEdge()` |
| 6 templates | `ensureRoot`, `ensureNode`, `setSelectMode(false)` | `select-mode`: `#btnSelectMode`, док снизу. `select-nodes`: объединение блоков квеста. `save-template`: `#btnMultiTemplate` (пульс `#btnSnippets`, если видим) | Закрыть модалку, `setSelectMode(false)` |
| 7 terms | `ensureRoot`, `ensurePage` | `open-page`: карточка заметки (пульс её `.badge`). `select-word`: `#pageEditor`, обрезанный по `#pageScrollWrap`. `link-word`: `#pageLinkSelectionBtn`. `pick-target`: без вырезки | Закрыть модалку, `page.closePageMode()` |
| 8 compare | `ensureRoot` | Широкое окно по центру, `dim` | — |

Детали:
- `coarse` определять тем же `matchMedia("(pointer: coarse)")`, что и `Viewport.wireGestures`, а не `detectDeviceMode()`: двойной клик подключён именно по этому признаку.
- `ensureRoot`: закрыть редактор и модалку, при непустом `path` вызвать `canvas.navigateTo([])`.
- `ensureNode`: вернуть `refs.nodeId`, если блок есть в корне и не `type: "page"`; иначе создать через `store.createNode`, задать `text = t("tour.scene.first")`, вызвать `canvas.render()`.
- `ensureSecond`: переиспользовать `refs.secondId`, только если блок жив и связи с первым нет (на дубль `addEdge` вернёт `null`, и шаг застрянет). Иначе создать новый с `text = t("tour.scene.second")`. При `free.width < free.height * 1.2` ставить ниже (`x`, `y + h + 100`), иначе правее (`x + w + 120`, `y`). Сбросить `refs.edge`, выключить режим выделения (в нём порт не работает).
- `ensurePage`: `store.createNode(x, y, "page")` под существующими блоками, `pageTitle = t("tour.scene.noteTitle")`, `text = t("tour.scene.noteText")`, `canvas.render()`.
- `openEdgeMenu`: после `edgeCreated` вызывать через `setTimeout(..., 60)`. `click` после жеста доходит до обработчика `document` в `panels.ts` и сразу закрыл бы попап. Проверить, что шаг не сменился, найти ребро по `refs.edge` в `currentGraph()`, вызвать `canvas.selectEdge(edge, freeCenterX, freeBottom)`. Если появился `bottom-sheet`, повторить `focusCamera("link")` с новым `bottomInset`.
- Крошки: в `updateCrumbs` кнопке родителя поставить `dataset.tour = "crumb-parent"` (при `path.length === 1` это `bookBtn`, иначе кнопка с `i === path.length - 2`). `updateCrumbs` прокручивает крошки вправо, поэтому в фазе `back` прокрутить `#crumbs` так, чтобы родитель был виден, и обрезать вырезку по `#crumbs`.

### 5.3 Модалки и редактор поверх обучения

- При `modals.isOpen()`: вырезку скрыть, карточка `compact` внизу, `body.tour-modal`, `--tour-dock-h` = высота карточки + 16px.
- При открытом редакторе: `body.tour-page`, карточка `compact` под бейджем, `--tour-page-reserve` = `panel.bottom - pageTop.bottom + 8`px.
- CSS резервирует место, поэтому карточка не закрывает содержимое.

### 5.4 Завершение

`closeTour(markDone)`, строго в этом порядке:
1. Очистить таймер, снять `disposers`, сделать тур неактивным, скрыть оверлей и бейдж.
2. Закрыть модалку; вызвать `page.closePageMode()` **до** `endSandbox()`, иначе редактор запланирует запись уже в настоящую библиотеку.
3. `page.resetTransient()`: новый публичный метод, обнуляет `returnCtx`, `lastNote`, `lastSelectedTerm` и прячет `#btnReturnPage`.
4. `canvas.setSelectMode(false)`, `canvas.deselectEdge()`, убрать классы `body` и CSS-переменные.
5. Если `store.isSandbox`: `store.endSandbox()`, затем `viewport.applyView()`, `canvas.render()`, `panels.updatePinnedUI()`, `panels.updatePasteBtn()`, `panels.updateEmojiFilterPill()`.

Шаги 2–4 выполнять, только если тур был активен или `store.isSandbox`: `closeTour(false)` вызывается и вне обучения (`applyTemplate`, начало `startTutorial`).

`finishTutorial()` без изменений: `closeTour(false)` → `setOnboardingDone(true)` → `captureEmptyStarter()` → `openNewBookPresetModal()`. Его вызывают «Начать работу» и «Завершить обучение».

`refreshLocale`: только `sync(true)` без повторного `enterStep`. `canvas.render()` из `App.applyLocale` сбросит выделение, и фаза сама вернётся к `select-nodes`.

### 5.5 `openNewBookPresetModal` (`src/ui/modals.ts`)

Порядок карточек: пустой раздел, `novel`, `diary`, затем `WRITER_PRESETS`. Карточки `novel` и `diary` строить циклом по `START_TEMPLATES`. В обработчике заменить проверку `=== "novel"` на `if (card.dataset.template)` и `store.createBookFromTemplate(card.dataset.template as StartTemplateId)`, импортировав тип.

## 6. Разметка карточки

```html
<div class="tour-head">[индикатор шага] [langSwitchHtml(true, "tour-lang")]</div>
<h3 id="tourTooltipTitle">...</h3>
<p class="tour-text" aria-live="polite">...</p>
<div class="tour-actions">
  <button type="button" class="tour-btn primary" data-tour-act="next" hidden>tour.done</button>
  <button type="button" class="tour-btn" data-tour-act="skip-step">tour.skipStep</button>
  <button type="button" class="tour-link" data-tour-act="finish">tour.finish</button>
</div>
```

- Шаг 1: `next` виден сразу с текстом `tour.try`; «Пропустить шаг» не нужен, он делал бы то же самое.
- Шаг 8: основная кнопка `data-tour-act="finish"` с текстом `tour.startWork`. Класс карточки `compare`, внутри `.tour-compare` с двумя `<section>` (`free` и `pro`): заголовок `<h4>` и `<ul>`, ниже примечание `.tour-note`.
- Кнопку «Назад» убрать: выполненные действия она не отменяет.
- Все строки через `escapeHtml(t(...))`.

## 7. `src/ui/styles/tutorial.css`

```css
#tourSpotlight { transition:none; box-shadow:0 0 0 9999px rgba(0,0,0,.45); }
#tourOverlay.dim { background:rgba(0,0,0,.45); }
#tourPulse {
  display:none; position:fixed; z-index:1; pointer-events:none;
  border:2px solid var(--accent); border-radius:999px;
  animation:tourPulse 1.4s ease-out infinite;
}
#tourPulse.visible { display:block; }
@keyframes tourPulse {
  0% { box-shadow:0 0 0 0 rgba(76,175,80,.6); }
  100% { box-shadow:0 0 0 14px rgba(76,175,80,0); }
}
#tourTooltip {
  width:min(340px, calc(100vw - 24px));
  max-height:calc(var(--viz-h, 100vh) * .42);
}
#tourTooltip [hidden] { display:none; }
#tourTooltip.compact { padding:8px 12px; }
#tourTooltip.compact .tour-head { display:none; }
#tourTooltip.compact h3 { font-size:13px; margin:0 0 4px; }
#tourTooltip.compact .tour-text { font-size:12px; margin:0 0 6px; }
#tourTooltip.compact .tour-btn { min-height:36px; padding:5px 10px; }

#tourTooltip.compare {
  width:min(720px, calc(100vw - 24px)); max-width:none;
  max-height:calc(var(--viz-h, 100vh) - 120px);
}
.tour-compare {
  display:grid; grid-template-columns:1fr 1fr; gap:12px; margin-bottom:12px;
}
.tour-compare section {
  background:var(--bg-panel); border:1px solid var(--border-strong);
  border-radius:12px; padding:12px;
}
.tour-compare section.free { border-color:var(--accent); }
.tour-compare section.pro { border-color:var(--accent-2); }
.tour-compare h4 { margin:0 0 8px; font-size:14px; }
.tour-compare ul { margin:0; padding-left:18px; font-size:13px; line-height:1.5; }
.tour-note { margin:0 0 12px; font-size:11.5px; color:var(--text-muted); }

body.tour-modal #modalOverlay { padding-bottom:calc(24px + var(--tour-dock-h, 0px)); }
body.tour-modal #modalContent {
  max-height:calc(var(--viz-h, 100vh) - 80px - var(--tour-dock-h, 0px));
}
body.tour-page #pageBody { padding-top:var(--tour-page-reserve, 0px); }
body.tour-typing #blockTools { display:none; }

@media (max-width:560px) { .tour-compare { grid-template-columns:1fr; } }
@media (pointer:coarse) { #tourTooltip .tour-link { min-height:40px; } }
@media (prefers-reduced-motion:reduce) { #tourPulse { animation:none; } }
```

`body.tour-typing` ставить только в фазе `type` при coarse pointer: с открытой клавиатурой панель блока занимает почти всё свободное место.

## 8. i18n

Тип словаря выводится из `ru.ts`, поэтому каждый ключ добавлять и удалять сразу в обоих файлах.

**Изменить:**

| Ключ | RU | EN |
|---|---|---|
| `tutorial.banner` | 🎓 Режим обучения: изменения не сохраняются | 🎓 Tutorial mode: changes are not saved |
| `tour.scene.first` | Моя первая мысль | My first thought |
| `tour.scene.noteTitle` | Заметка о герое | Note about the hero |
| `tour.scene.noteText` | Герой отправляется в путь и встречает наставника. | The hero sets off and meets a mentor. |

**Добавить:**

| Ключ | RU | EN |
|---|---|---|
| `tour.scene.second` | Вторая мысль | Second thought |
| `tour.try` | Попробовать на практике | Try it yourself |
| `tour.done` | Отлично, далее → | Great, next → |
| `tour.skipStep` | Пропустить шаг | Skip step |
| `tour.startWork` | Начать работу | Start working |
| `tour.welcome.title` | Добро пожаловать в Rizoma! | Welcome to Rizoma! |
| `tour.welcome.text` | Это чистая песочница. Попробуйте основные действия сами: ваши разделы не изменятся. | This is a clean sandbox. Try the main actions yourself: your sections will not change. |
| `tour.create.title` | Создайте первый блок | Create your first block |
| `tour.create.textTouch` | Нажмите синюю кнопку +. | Tap the blue + button. |
| `tour.create.textMouse` | Дважды щёлкните по выделенной области или нажмите +. | Double-click the highlighted area or press +. |
| `tour.type.title` | Запишите мысль | Write a thought |
| `tour.type.text` | Введите несколько символов прямо в блоке. | Type a few characters right in the block. |
| `tour.enter.title` | Загляните внутрь блока | Go inside the block |
| `tour.enter.text` | Нажмите ↳. Внутри каждого блока есть свой холст, как в матрёшке. | Press ↳. Every block holds its own canvas, like a nesting doll. |
| `tour.back.title` | Вернитесь на уровень выше | Go back up a level |
| `tour.back.text` | Вы внутри блока. Нажмите выделенное название слева в шапке. | You are inside the block. Press the highlighted name on the left of the top bar. |
| `tour.link.title` | Свяжите два блока | Link two blocks |
| `tour.link.text` | Потяните за кружок справа от первого блока и отпустите на втором. | Drag the circle on the right of the first block and drop it on the second. |
| `tour.color.title` | Выберите цвет | Pick a color |
| `tour.color.text` | Задайте цвет линии в этом меню. Если меню закрылось, нажмите на линию. | Set the line color in this menu. If it closed, press the line. |
| `tour.selectMode.title` | Включите выделение | Turn on selection |
| `tour.selectMode.textTouch` | Нажмите ☑ в верхней панели. | Tap ☑ in the top bar. |
| `tour.selectMode.textMouse` | Нажмите ☑ или обведите блоки рамкой с зажатой клавишей Shift. | Press ☑ or hold Shift and draw a frame around the blocks. |
| `tour.selectNodes.title` | Выделите блоки | Select blocks |
| `tour.selectNodes.text` | Нажмите на один или несколько блоков. | Press one or more blocks. |
| `tour.saveTemplate.title` | Сохраните свой шаблон | Save your own template |
| `tour.saveTemplate.text` | Нажмите выделенную кнопку и задайте имя. Шаблон появится в каталоге на вкладке «Мои». Можно также вставить готовую заготовку из каталога. | Press the highlighted button and enter a name. The template will appear in the catalog among your own. You can also insert a ready-made one from the catalog. |
| `tour.openPage.title` | Откройте заметку | Open the note |
| `tour.openPage.text` | Нажмите на карточку, чтобы открыть полноэкранный редактор. | Press the card to open the full-screen editor. |
| `tour.selectWord.title` | Выделите слово | Select a word |
| `tour.selectWord.textTouch` | Удерживайте палец на слове «Герой». | Press and hold the word "hero". |
| `tour.selectWord.textMouse` | Дважды щёлкните по слову «Герой». | Double-click the word "hero". |
| `tour.linkWord.title` | Превратите слово в термин | Turn the word into a term |
| `tour.linkWord.text` | Нажмите выделенную кнопку со знаком °. | Press the highlighted button with the ° sign. |
| `tour.pickTarget.title` | Выберите, куда ведёт термин | Choose where the term leads |
| `tour.pickTarget.text` | Выберите блок из списка или создайте новый. Слово получит знак °. | Pick a block from the list or create a new one. The word will get a ° mark. |
| `tour.compare.title` | Бесплатно и Rizoma Pro | Free and Rizoma Pro |
| `tour.compare.text` | Ваши разделы хранятся на этом устройстве. | Your sections are stored on this device. |
| `tour.free.title` | Бесплатно навсегда | Free forever |
| `tour.free.graphs` | Безлимитные графы и вложенные матрёшки | Unlimited graphs and nested levels |
| `tour.free.local` | Локальное хранение без интернета | Local storage, no internet needed |
| `tour.free.json` | Экспорт и импорт файлов .json | Export and import of .json files |
| `tour.free.backups` | Автоматические локальные бэкапы в приложении | Automatic local backups in the app |
| `tour.pro.title` | Rizoma Pro: дополнительные возможности | Rizoma Pro: extra features |
| `tour.pro.export` | Экспорт всей книги или ветки в PDF и EPUB 3 | Export a whole book or branch to PDF and EPUB 3 |
| `tour.pro.themes` | 6 дизайнерских тем оформления | 6 designer themes |
| `tour.pro.tts` | Точечная озвучка текста (TTS) | Read selected text aloud (TTS) |
| `tour.pro.stats` | Точная статистика слов и времени чтения | Accurate word count and reading time |
| `tour.pro.note` | PDF доступен на компьютере. Озвучка зависит от устройства и не работает в Android-версии. | PDF is available on desktop. Read-aloud depends on the device and does not work in the Android version. |

ПРОВЕРИТЬ по `src/pro/export/`: выгружается ли отдельная ветка. В просмотренных строках интерфейса упоминается только экспорт книги. Если ветки нет, написать «Экспорт всей книги в PDF и EPUB 3» / "Export a whole book to PDF and EPUB 3" и сообщить об этом владельцу.

**Удалить** после поиска использований в `src/`, `tests/` и `index.html`: `tour.step.*`, `tour.scene.welcome|parent|child|term|idea`, `tour.demoCard`, `tour.demoTerm`, `tour.start`, `tour.chooseTemplate`, `tour.closeSkip`, `tour.prev`, `tour.next`, `tour.skip`. Оставить `tour.stepIndicator`, `tour.finish`, `tutorial.*`, `onboarding.*`.

## 9. Порядок работы

- [ ] **A. Проверки.** Прочитать `docs/TASKS.md`, `docs/ARCHITECTURE.md`, `docs/DATA_SCHEMA.md`, `index.html`, `package.json` и тесты `onboarding`, `tutorial-flow`, `tutorial-sandbox`, `ui-interaction`, `i18n`. Убедиться, что есть id: `tourOverlay`, `tourSpotlight`, `tourTooltip`, `tutorialBanner`, `fab`, `btnSelectMode`, `btnMultiTemplate`, `btnSnippets`, `edgePopup`, `pageTop`, `pageBody`, `pageLinkSelectionBtn`. Проверить, что бейдж использует `data-i18n="tutorial.banner"`. Запустить тесты и записать исходный результат.
- [ ] **B.** `events.ts` и emit в `Store`, unit-тесты событий.
- [ ] **C.** Emit в UI-классах, `crumb-parent`, `page.resetTransient()`.
- [ ] **D.** `tutorialLayout.ts` с тестами, `Viewport.focusRectIn`.
- [ ] **E.** Новые ключи i18n в обоих словарях (старые пока оставить).
- [ ] **F.** `tutorialScene.ts`, `onboarding.ts`, `tutorial.css`, импорт в `main.ts`, удаление слотов из `canvas.ts`.
- [ ] **G.** Карточка `diary` в `openNewBookPresetModal`.
- [ ] **H.** Удалить старые ключи и экспорты, обновить старые тесты под новое поведение. Тесты не удалять без замены.
- [ ] **I.** Интеграционные тесты, `pnpm typecheck`, `pnpm lint`, полный прогон Vitest, ручная проверка, отметка в `docs/TASKS.md`.

## 10. Тесты

### `tests/tutorial-layout.test.ts`

- [ ] `chooseDock`: цель вверху → `bottom`; в центре, внизу, `null` → `top`.
- [ ] Для экранов 360×640, 390×844, 768×1024, 1280×720 карточка не пересекает прямоугольники `#fab`, крошки и `#btnSelectMode`.
- [ ] Если не помещается ни один док, `overlaps === true` и выбрано меньшее пересечение.
- [ ] `fitCamera`: спроецированный блок целиком внутри `freeRect`; два блока помещаются на 360×640; `z` в пределах `minZ..maxZ`; учитывается сдвиг `vp`.

### `tests/tutorial-quest.test.ts`

Среду и загрузку DOM взять из `tests/tutorial-flow.test.ts`. Заглушки, если их нет в среде: `ResizeObserver`, `matchMedia`, `requestAnimationFrame`, `document.elementFromPoint`, `PointerEvent` (`MouseEvent` с `pointerId`, `pointerType`, `isPrimary`). После каждого действия `await Promise.resolve()`, затем `vi.advanceTimersByTime(...)`.

Модель и `Store`:
- [ ] Каждый метод из таблицы раздела 2 эмитит своё событие один раз; отказ (дубль ребра, пустое выделение) не эмитит ничего; после отписки событий нет.
- [ ] Таблицы `phaseFor` и `completionFor`, включая случай «ребра нет, но цвет сменили» → `none`.

Сквозной сценарий через реальный DOM:
1. [ ] Старт: блоков 0, бейдж виден, активен шаг 1. Клик `next` → шаг 2.
2. [ ] Клик `#fab` → один блок, фаза `type`. Ввод «абв» → кнопка видна, шаг **не** сменился; клик по ней → шаг 3. Отдельный тест: `focusout` → автопереход.
3. [ ] Клик `.badge` → `store.path.length === 1`, затем шаг 4.
4. [ ] `crumb-parent` стоит на кнопке раздела; клик → `store.path.length === 0`, затем шаг 5.
5. [ ] На холсте два блока. `pointerdown` на `.port`, `pointermove`, `pointerup` над вторым → одно ребро, через 60 мс виден `#edgePopup`. Клик по `.color-dot` в `#edgeColorRow` → `edge.style.color` задан, шаг 6.
6. [ ] `#btnSelectMode` → выделение блока → `#btnMultiTemplate` → имя → `#templateSaveApply`: `userTemplates.length === 1`, шаг 7. Отдельные тесты: вставка заготовки и `#btnMultiArchive` тоже завершают шаг.
7. [ ] Клик `.page-preview` → редактор открыт. Выделить слово через `Range`, вызвать `selectionchange`, нажать `#pageLinkSelectionBtn`, затем `#btnCreateTargetBlock` → `termMarks.length === 1`, шаг 8.
8. [ ] В окне два блока `free` и `pro`. Клик «Начать работу» → `isSandbox === false`, исходная библиотека не изменилась, в DOM нет блоков песочницы, открыта модалка с карточками `empty`, `novel`, `diary`.

Граничные случаи:
- [ ] «Пропустить шаг» проходит обучение от шага 2 до 8 без единого действия и без ошибок.
- [ ] «Завершить обучение» на каждом шаге, в том числе при открытых редакторе и модалке: `adapter.saveLibrary` ни разу не получил раздел песочницы.
- [ ] Клик «Отлично» во время ожидания автоперехода сдвигает ровно на один шаг.
- [ ] Undo после создания блока возвращает фазу `create`; undo связи возвращает `link`.
- [ ] Смена RU/EN на шагах 2, 5, 7 меняет текст и не меняет номер шага и число блоков.
- [ ] После завершения события шины не вызывают код обучения; повторный запуск работает.
- [ ] Карточка `diary` создаёт раздел и удаляет пустой стартовый.
- [ ] Наборы ключей `ru` и `en` совпадают, пустых значений нет.

Ручная проверка (jsdom не считает раскладку): Android и iOS в портретной ориентации с открытой клавиатурой, планшет, ПК 1280×720 и узкое окно. На каждом шаге карточка не закрывает цель, а цель нажимается и перетаскивается.

## 11. Риски

| Риск | Защита |
|---|---|
| Данные песочницы попадут в библиотеку | Порядок `closeTour` из 5.4 и тест на `saveLibrary` |
| Перерисовка съест клик или выделение | `preventDefault` на `pointerdown`/`mousedown`, смена `hidden` вместо `innerHTML` |
| Программные действия засчитаются как действия пользователя | Флаг `seeding` |
| Попап линии закроется сразу после жеста | Задержка 60 мс и возврат к вырезке на линии |
| `resize` прячет `#edgePopup` (`panels.ts`) | Цель фазы `color` переключается на линию, текст это объясняет |

## 12. Вне объёма

- Изменение ПК-плашки: на ПК «Пройти обучение заново» по-прежнему сначала показывает её.
- Поиск внутри песочницы: `store.search` обращается к адаптеру, то есть к сохранённой библиотеке. Это существующее поведение.
- Новая кнопка «назад» на холсте.

## 13. Готово, когда

- Все 8 шагов проходятся реальными действиями, каждый можно пропустить, обучение можно завершить в любой момент.
- После выхода нет следов песочницы в `Store`, DOM и сохранениях, открыто окно нового раздела.
- `pnpm typecheck`, `pnpm lint` и все тесты Vitest проходят.
