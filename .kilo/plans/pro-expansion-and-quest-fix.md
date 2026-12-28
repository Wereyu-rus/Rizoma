# План: UX-фиксы обучения + три Pro-функции (Справочник мира, Поиск и замена, Варианты сцены)

Исполнитель: Code-агент (DeepSeek). Выполнять этапы строго по порядку. После каждого этапа: `pnpm typecheck; pnpm lint; pnpm test`.

## 0. Что показал код (расхождения с постановкой) и принятые решения

| Постановка | Факт в репозитории | Решение |
|---|---|---|
| `isProUnlocked()` | Такой функции нет. Есть `ProAccessProvider.isProActive()` и `requirePro()` в `src/pro/access.ts` | Использовать `access.isProActive()`. Второй алиас не заводить. В тестах «`isProUnlocked() === false`» = `isProActive() === false` |
| «Web Lite» | Отдельной сборки или флага нет, `installPro(app)` вызывается всегда | Один гейт для всех: нет активного Pro → превью-замок |
| Все ключи в `src/i18n/ru.ts`/`en.ts` | Строки Pro живут в `src/pro/i18n.ts` (`tPro`), ядро не должно зависеть от Pro | Ключи обучения → `src/i18n/*`; ключи панелей → `src/pro/i18n.ts` (симметрию гарантирует `Record<ProTranslationKey, string>`) |
| Термин `Слово°` в тексте | Символа `°` в тексте нет: это CSS `.term-mark::after`. Термин = запись `node.termMarks[]` | Источник терминов — `termMarks`. Символ `°`, набранный вручную, термином не считается |
| «Сиротский» термин | Метка всегда создаётся с целью; цель может быть позже удалена | Сирота = ни одна метка термина не разрешается через `resolveTermTarget(...).exists` |
| SQLite | `app_state.library_json` — авторитетный полный JSON, таблицы — лишь проекция | Миграция и изменения Rust-кода не нужны, только Rust-тест round-trip |

Жёсткие правила:
- Ядро (`src/**` вне `src/pro`) **не импортирует** `src/pro` (есть тест в `tests/pro-appearance.test.ts`). Исключение — `main.ts`.
- Не трогать `legacy/`, `package.json`, `Cargo.toml`, `001_schema.sql`.
- Не использовать lookbehind `(?<!…)` в regex: падает на iOS < 16.4.
- `src/ui/styles/onboarding.css` содержит битую кодировку в комментариях: **не редактировать**. Новый CSS — в `tutorial.css` и `pro.css`.
- В `en.ts` не должно быть кириллицы (есть тест).
- В новых файлах `src/pro/*` первая строка: `// Copyright (c) 2026 Wereyu-rus. All rights reserved. Proprietary — see src/pro/LICENSE`.

### Файлы
- `[MOD]` `src/ui/tutorialScene.ts`, `src/ui/onboarding.ts`, `src/ui/canvas.ts`, `src/ui/styles/tutorial.css`
- `[MOD]` `src/state/events.ts`, `src/state/store.ts`
- `[MOD]` `src/domain/types.ts`, `src/domain/graph.ts`
- `[MOD]` `src/storage/libraryNormalize.ts`, `src/storage/bookIO.ts`
- `[MOD]` `src/i18n/ru.ts`, `src/i18n/en.ts`
- `[MOD]` `src/pro/{index,panel,i18n}.ts`, `src/pro/pro.css`
- `[NEW]` `src/pro/{textMatch,wiki,wikiPanel,findReplace,findReplacePanel,sceneVersions,scenePanel,toolModal}.ts`
- `[NEW]` `tests/{pro-text-match,pro-wiki,pro-find-replace,pro-scene-versions,pro-tools-ui}.test.ts`
- `[MOD]` `tests/{tutorial-quest,tutorial-layout,pro-features,import-ids}.test.ts`
- `[MOD]` `src-tauri/src/db.rs` (только `mod tests`)
- `[MOD]` `docs/{DATA_SCHEMA,DECISIONS,TASKS}.md`

---

## Этап 1. Подшаг 7.1 «превратить блок в заметку»

Кнопка «пустой белый лист» — `#btnPageToggle` (📄) в `#blockTools`; она вызывает `store.togglePageType()`.
Сейчас шаг 7 сразу создаёт готовую `page`-карточку. Нужно создавать **обычный** блок и дать пользователю нажать 📄.

### 1.1 `src/state/events.ts`
Добавить в `AppEvent`:
```ts
| { type: "nodeTypeChanged"; nodeId: string; isPage: boolean }
| { type: "nodeSelectionChanged"; nodeId: string | null }
```

### 1.2 Эмиссия
- `store.togglePageType`: после `scheduleSave()` → `this.events.emit({ type: "nodeTypeChanged", nodeId: id, isPage: n.type === "page" })`, затем прежний `return`.
- `canvas.selectNode`: последней строкой (после if/else) → `store.events.emit({ type: "nodeSelectionChanged", nodeId: id })`. При раннем `return` в select-mode не эмитить.

### 1.3 `src/ui/tutorialScene.ts`
- `TutorialPhase`: добавить `"convert-page"` перед `"open-page"`.
- `QuestSnapshot`: добавить `pageReady: boolean` (блок `refs.pageId` существует и имеет `type === "page"`).
- `phaseFor`, ветка `terms`:
```ts
if (!s.pageOpen) return s.pageReady ? "open-page" : "convert-page";
if (s.modalOpen) return "pick-target";
if (s.termSelected) return "link-word";
return "select-word";
```
- `completionFor` и `AUTO_ADVANCE_MS` не менять. Список из 8 шагов не менять: 7.1 — фаза, а не новый шаг.

### 1.4 `src/ui/onboarding.ts`
1. `CAMERA_PHASES`: добавить `"convert-page"`.
2. `snapshot()`: `pageReady: !!this.refs.pageId && g.nodes[this.refs.pageId]?.type === "page"`.
3. `ensurePage()` → переименовать в `ensurePageCandidate()`:
   - если `refs.pageId` существует в графе — вернуть его **независимо от типа**;
   - `store.createNode(x, y)` без `"page"`; затем `pageTitle`, `text` как сейчас;
   - сразу после присвоения текста вызвать `store.recordHistory()`. Иначе Undo после 📄 вернёт блок с пустым текстом и слова «Герой» не будет;
   - `canvas.render()`.
4. `enterStep`, `case "terms"`:
```ts
this.ensureRoot();
this.ensureNode();
this.ctx.canvas.setSelectMode(false);
{
  const id = this.ensurePageCandidate();
  this.ctx.canvas.render();
  this.ctx.canvas.selectNode(id); // показывает #blockTools с 📄
}
break;
```
5. `recoverStructure`, ветка `terms`: `const pageOk = !!pageNode;` (убрать проверку типа). Повторное нажатие 📄 или Undo должны вернуть фазу `convert-page`, а не пересоздать шаг.
6. `panelCopy`: `case "convert-page"` → `tour.convertPage.title` / `tour.convertPage.text`.
7. `cameraWorldFor`: условие `phase === "open-page" || phase === "convert-page"`.
8. `targetsFor`:
```ts
case "convert-page": {
  const btn = this.rectOf(document.getElementById("btnPageToggle"), 6);
  // Панель скрыта (снято выделение) → подсветить сам блок.
  return btn
    ? { hole: btn, pulse: btn }
    : { hole: this.nodeScreenRect(this.refs.pageId, 20), pulse: null };
}
```
9. `targetElementFor`: для `convert-page` вернуть `document.getElementById("btnPageToggle")`.
10. `renderPanel`: индикатор для фазы `convert-page` дополнить: `t("tour.stepIndicator", …) + " · " + t("tour.subStep", { sub: tour.stepNumber + ".1" })`. Результат: «Шаг 7 из 8 · Подшаг 7.1». Подстрока «Шаг 7 из 8» сохраняется для тестов.

`onEvent` дополнять не надо: он уже вызывает `scheduleSync()` для любого события, а `sync()` пересчитает фазу и позицию.

### 1.5 Ключи `src/i18n`
| Ключ | RU | EN |
|---|---|---|
| `tour.subStep` | `Подшаг {sub}` | `Substep {sub}` |
| `tour.convertPage.title` | `Превратите блок в заметку` | `Turn the block into a note` |
| `tour.convertPage.text` | `Нажмите значок белого листа 📄 на нижней панели. Обычный блок станет заметкой для длинного текста. Если панель скрылась, нажмите на блок.` | `Press the white sheet icon 📄 in the bottom bar. The regular block will become a note for long text. If the bar is hidden, press the block.` |

---

## Этап 2. Блокировка посторонних кнопок на шаге 6

CSS один не закрывает клавиатуру (Enter по кнопке в фокусе), поэтому класс + перехват `click`.

### 2.1 `tutorialScene.ts`
```ts
/** Элементы, недоступные на шаге выделения. */
export const SELECTION_LOCKED_IDS = [
  "btnMenu", "btnUndo", "btnRedo", "crumbs", "btnReturnPage", "btnPinned",
  "btnSearch", "btnPaste", "fab", "btnMultiCopy", "btnMultiDelete",
] as const;
```
Остаются доступными: `btnSelectMode`, холст, `btnSnippets`, `btnSnippetsFab`, `btnMultiArchive`, `btnMultiTemplate`, `btnMultiCancel`, панель тура и переключатель языка.

### 2.2 `onboarding.ts`
- `enterStep()` сразу после `const step = tour.current.id`:
  `document.body.classList.toggle("tour-lock-tools", step === "templates");`
- `closeTour()`: **безусловно** `document.body.classList.remove("tour-lock-tools")` (рядом со сбросом `tourOverlay`).
- `bindTourListeners()`:
```ts
const lockSelector = SELECTION_LOCKED_IDS.map((id) => "#" + id).join(",");
const onLockedClick = (ev: MouseEvent): void => {
  if (this.tour?.current.id !== "templates" || !this.tour.active) return;
  if (!(ev.target instanceof Element) || !ev.target.closest(lockSelector)) return;
  ev.preventDefault();
  ev.stopImmediatePropagation();
};
document.addEventListener("click", onLockedClick, true);
this.disposers.push(() => document.removeEventListener("click", onLockedClick, true));
```
Без toast: случайное касание не должно отвлекать.

### 2.3 `tutorial.css`
```css
body.tour-lock-tools :is(#btnMenu, #btnUndo, #btnRedo, #crumbs, #btnReturnPage, #btnPinned,
  #btnSearch, #btnPaste, #fab, #btnMultiCopy, #btnMultiDelete) {
  pointer-events:none; opacity:.35; filter:grayscale(1);
}
```

### 2.4 Правки существующих тестов
`tests/tutorial-layout.test.ts`: в `snap()` добавить `pageReady: true`; добавить проверку `phaseFor("terms", snap({ pageReady: false })) === "convert-page"`.

`tests/tutorial-quest.test.ts`:
- основной сценарий: при входе в шаг 7 ждать «Превратите блок в заметку»; клик `#btnPageToggle`, `settle()`, затем «Откройте заметку» и прежний код;
- «Завершить обучение при открытых редакторе…»: после `reachStep(6)` сначала клик `#btnPageToggle` + `settle()`;
- RU/EN на шаге 7: ждать `Turn the block into a note` вместо `Open the note`.

Новые тесты там же:
1. Шаг 7: блок обычный, `#blockTools` видим, индикатор содержит «7.1»; после 📄 `type === "page"`, «7.1» исчезает.
2. Undo после 📄 → снова фаза 7.1, `text` блока содержит «Герой».
3. Двойное нажатие 📄 → снова 7.1, id блока прежний.
4. Шаг 6: `body.tour-lock-tools` есть; `#btnSearch.click()` не открывает `#modalOverlay`; `#btnMenu` тоже; `#btnSelectMode.click()` включает режим.
5. После перехода на шаг 7 и после «Завершить обучение» с шага 6 класса нет, `#btnSearch.click()` открывает поиск.

---

## Этап 3. Общая основа для Pro-функций

### 3.1 `src/domain/types.ts`
```ts
export type SceneVersionScope = "node" | "branch";

/** Именованный снимок блока. Массив версий иммутабелен: заменять, не мутировать. */
export interface SceneVersion {
  id: string;
  name: string;
  createdAt: number;
  scope: SceneVersionScope;
  words: number;
  nodes: number;
  preview: string;
  /** Без sceneVersions и view на любом уровне; для scope "node" — без child. */
  snapshot: Node;
}
// в interface Node:
sceneVersions?: SceneVersion[] | null;
```
Поле необязательное, `library.version` остаётся `194`. Версия 1.2.0 читает такой JSON: незнакомое поле переживает load/save.

### 3.2 `src/state/store.ts`

**Пакетное изменение (один шаг Undo):**
```ts
/** Выполнить изменение одним шагом истории. mutate возвращает false, если менять нечего. */
applyBatch(mutate: () => boolean): boolean {
  if (!this.currentBook()) return false;
  this.flushHistory();
  this.recordHistory();           // зафиксировать состояние «до»
  if (!mutate()) return false;
  this.recordHistory();           // единый снимок «после»
  this.scheduleSave();
  return true;
}
```

**Версии вне Undo.** Если хранить `sceneVersions` в снимках истории, несколько `Ctrl+Z` и новая правка навсегда удалят сохранённый вариант, а 41 снимок раздует память. Поэтому, как и `userTemplates`, версии в историю не входят:
```ts
private readonly versionCache = new Map<string, SceneVersion[]>(); // объявить ДО history

private takeSnapshot(): string {
  const snapshot: HistorySnapshot = { books: this.library.books, archive: this.library.archive };
  const cache = this.versionCache;
  return JSON.stringify(snapshot, function (this: unknown, key: string, value: unknown) {
    if (key === "view") return undefined;
    if (key === "sceneVersions") {
      const id = (this as { id?: unknown }).id;
      if (typeof id === "string" && Array.isArray(value)) cache.set(id, value as SceneVersion[]);
      return undefined;
    }
    return value;
  });
}

sceneVersionsOf(nodeId: string): SceneVersion[] { return this.versionCache.get(nodeId) ?? []; }
```
- `resetHistory()`: `this.versionCache.clear()` **перед** `this.history.reset()` (reset сам вызовет `takeSnapshot` и заполнит кэш).
- `restoreSnapshot()`: сразу после присвоения `books` и `archive` обойти `traverseGraph` все `book.root` и `archive[].fragment`; если `versionCache.get(node.id)?.length` — `node.sceneVersions = …`. Для фрагментов проверять, что `fragment?.nodes` существует.
- При удалении последней версии ставить `[]`, а не `delete`: иначе кэш вернёт старый список.

### 3.3 Клонирование: `src/domain/graph.ts` и `store.ts`
- `cloneGraphFragment(g, ids, genNum, keepVersions = false)`; если `keepVersions && n.sceneVersions?.length` → `copy.sceneVersions = JSON.parse(JSON.stringify(n.sceneVersions))`; передать флаг в рекурсию.
- `archiveSelection` → `true`. Копирование и шаблоны → `false` (не раздувать буфер).
- `insertGraph`: перенести `oldN.sceneVersions` (глубокая копия, если непусто), вложенному `cloneGraphFragment` передать `true`. Так архив → восстановление не теряет варианты.

### 3.4 Нормализация: `libraryNormalize.ts`
В цикле `normalizeGraph` после `node.id`:
```ts
if (node.sceneVersions !== undefined) normalizeSceneVersions(node);
```
`normalizeSceneVersions(node: Node): void`: не массив → `delete node.sceneVersions`. Оставить элементы-объекты со строковыми `id`, `name` и объектом `snapshot`. Для каждого: `ensureNodeShape(snapshot)`; `snapshot.id = node.id`; `delete snapshot.sceneVersions`; `scope` = `"branch"`, если равно ему, иначе `"node"`; для `"node"` удалить `snapshot.child`; иначе при наличии `child` вызвать `normalizeGraph`; нечисловые `createdAt`, `words`, `nodes` → `0`; нестроковый `preview` → `""`.

### 3.5 Импорт: `bookIO.ts`
Импорт перевыпускает id. Снимки должны перейти на те же новые id, иначе после восстановления сломаются ссылки на вложенные блоки.
- `remapSceneVersions(graph: unknown, nodeMap: Map<string, string>, used: Set<string>): void`: рекурсивно по узлам. Для каждой версии со снимком-объектом: `snapshot.id = node.id`; для `snapshot.child` пересобрать `nodes` с ключами `nodeMap.get(old) ?? freshNodeId(used)` (новый id записать в `nodeMap`), обновить `node.id`, перевести `edges.from/to` по карте, повторить для вложенных `child`.
- Вызвать в `regenerateIds` в первом цикле, сразу после `regenerateGraph(entry.book.root, …)`.
- `remapGraphMarks`: для каждого узла дополнительно обойти `sceneVersions[].snapshot` вызовом `remapGraphMarks({ nodes: { s: snapshot } }, visit)`.
- Экспорт менять не надо: `serializeBookExport` пишет `root` целиком.

### 3.6 `src-tauri/src/db.rs`, `mod tests`
Тест `scene_versions_survive_json_and_do_not_pollute_projection`: взять `sample_library()`, добавить `n1.sceneVersions` со снимком и вложенным узлом с текстом `уникальныйвариант`; `write_library`; прочитать `library_json` из `app_state` и сравнить поле; `count(nodes) == 1`; `run_search("уникальныйвариант")` пуст.

### 3.7 `src/pro/textMatch.ts`
```ts
export interface MatchOptions { caseSensitive: boolean; wholeWord: boolean }
export interface TextMatch { start: number; end: number }
export interface Quote { before: string; hit: string; after: string }

export function findMatches(text: string, query: string, opts: MatchOptions): TextMatch[];
export function replaceMatches(text: string, query: string, replacement: string, opts: MatchOptions): { text: string; count: number };
export function quoteAround(text: string, m: TextMatch, radius?: number): Quote; // radius = 40
export function quoteHtml(q: Quote): string; // escapeHtml + <mark>
```
Реализация `findMatches`:
- пустой `query` → `[]`; экранирование `query.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")`; `new RegExp(escaped, caseSensitive ? "gu" : "giu")`. Не использовать `toLowerCase()+indexOf`: длина строки может измениться и сдвинуть индексы.
- `wholeWord`: символ слова — `[\p{L}\p{N}\p{M}_]`. Проверить `text.slice(Math.max(0, start - 2), start)` регуляркой с `$` и `text.slice(end, end + 2)` регуляркой с `^`, обе с флагом `u`. При отказе сдвинуть `lastIndex = start + длина первого кодпоинта`.
- `replaceMatches` собирает строку через `slice`. **Не** `String.replace(re, str)`: `$&` и `$1` в замене должны остаться текстом.
- `quoteAround`: пробелы и переносы схлопнуть, при обрезке добавить `…`.

### 3.8 `src/pro/toolModal.ts`
```ts
export interface ToolModal { render(): void; content(): HTMLElement | null }
export function openToolModal(app: App, opts: {
  build(): string;
  wire(content: HTMLElement): void;
  wide?: boolean;
}): ToolModal;
export function toolHeader(title: string): string;
export function toolFooter(): string;
export function lockedHtml(hint: string, teaser?: string): string;
```
- Повторить паттерн `openStatsPanel` (флаг `rendering`, `openModal(html, { onClose, refresh: render })`, класс `pro-tool-panel`, при `wide` ещё `pro-tool-wide`).
- `onClose` при `!rendering`: снять классы и обнулить `content.oninput`, `content.onkeydown`. `closeModal()` сбрасывает только `onclick` и `onchange`.
- `lockedHtml`: блок `.pro-lock` с 🔒, подсказка, необязательный тизер, кнопка `data-act="unlock"` (`tPro("lock.unlock")`). Обработчик: `closeModal()` → `deps.openUnlock()`.

**Гейт дважды:** в `build()` и в начале **каждого** действия (24-часовой доступ может истечь при открытой панели): `if (!access.isProActive()) { modal.render(); return; }`.

---

## Этап 4. «Справочник мира»

### 4.1 `src/pro/wiki.ts`
```ts
export interface NodeLoc { bookId: string; path: string[]; nodeId: string }
export interface WikiMention {
  loc: NodeLoc; num: number; title: string; count: number;
  quotes: Quote[];     // не более 3
  marked: boolean;     // в блоке есть метка этого термина
}
export interface WikiEntry {
  key: string; term: string;
  mentionCount: number;
  target: NodeLoc | null;   // null = сирота
  mentions: WikiMention[];
}
export type WikiFilter = "all" | "linked" | "orphan";

export function termKey(term: string): string; // trim → NFC → toLowerCase
export function collectWiki(library: Library, book: Book): WikiEntry[];
export function filterWiki(entries: WikiEntry[], filter: WikiFilter, query: string): WikiEntry[];
export function createTermCard(store: Store, entry: WikiEntry): Node | null;
```
Алгоритм `collectWiki`:
1. Один `traverseGraph(book.root)`: список `{node, path}` и `Map<nodeId, path>`.
2. Собрать `termMarks` по `termKey`; пустые пропустить. `term` — первое встреченное написание.
3. `target`: цели в этой книге искать в Map, в другой — `resolveTermTarget`. Среди существующих выбрать самую частую, при равенстве первую.
4. Для каждого термина пройти узлы: `findMatches` по `text` и `pageTitle` (`caseSensitive: false, wholeWord: true`). Карточку-цель исключить, чтобы она не считала сама себя.
5. Блок с меткой, но без слова в тексте добавить с `count: 0`, `marked: true`.
6. Сортировка `localeCompare` по `term`.

`createTermCard`: внутри `store.applyBatch` создать узел `createNode(store.currentGraph(), book, 0, 0)` из `domain/graph`, `text = entry.term`; во всей книге перенаправить **только неразрешённые** метки с этим ключом на новый узел (`targetBookId`, `targetPath = store.path.slice()`, `targetNodeId`). Создание карточки и перепривязка — один Undo. Если `entry.target` не `null` — вернуть `null`.

### 4.2 `src/pro/wikiPanel.ts`
`export function openWikiPanel(deps: ExportPanelDeps): void`
- Перед сбором: `app.page.syncEditorToNode()`. `collectWiki` вызывать при открытии и после изменений, **не** при вводе фильтра.
- UI: поле фильтра, вкладки «Все / С описанием / Без описания», список `.wiki-term` (`<button aria-expanded>`): термин + `°`, счётчик, статус. Раскрыт один термин.
- Раскрытие: блоки `.wiki-mention` с `pathStringFromIds`, `#num`, цитатами и кнопкой «Перейти». Для связанного термина — «Открыть описание», для сироты — «Создать карточку описания».
- Ввод фильтра обновляет только `#wikiList.innerHTML`, чтобы не терять фокус и IME.
- Показывать до 100 упоминаний, далее «Показать ещё».
- Переход: `closeModal()` → если `app.page.isVisible()`, `app.page.closePageMode()` → `app.canvas.jumpToRef(loc, false)`.
- После создания карточки: `app.refreshAfterHistory(null)`, пересбор, `render()`, toast.
- Без Pro: `lockedHtml(tPro("wiki.locked"), tPro("wiki.teaser", { count }))`; сами термины не показывать.

---

## Этап 5. «Поиск и замена»

### 5.1 `src/pro/findReplace.ts`
```ts
export interface ReplaceOptions extends MatchOptions { updateTerms: boolean }
export interface ReplaceHit {
  nodeId: string; path: string[]; num: number; title: string;
  count: number; quotes: Quote[]; // не более 3
}
export interface ReplacePreview { hits: ReplaceHit[]; total: number; blocks: number }

export function previewReplace(book: Book, query: string, opts: MatchOptions): ReplacePreview;
export function applyReplace(
  store: Store, query: string, replacement: string,
  opts: ReplaceOptions, nodeIds: ReadonlySet<string>,
): { replaced: number; blocks: number };
```
Правила:
- Область: `text` и `pageTitle` всех узлов текущей книги с вложенными. Архив, другие книги и `sceneVersions` не затрагиваются.
- `query` не обрезать (пробелы значимы). `replacement` может быть пустым.
- `applyReplace` работает внутри `store.applyBatch`, заново ищет совпадения и меняет только `nodeIds`. Если `replaced === 0` — вернуть `false` из `mutate`. При `query === replacement` ничего не делать.
- `updateTerms`: в выбранных узлах применить `replaceMatches` к `mark.term` с теми же опциями. Цель метки не менять. Если термин стал пустым — удалить метку; если совпал по `termKey` с другой меткой узла — оставить первую.
- `updateTerms: false`: метки не трогать. Подсветка `°` в изменённом тексте пропадёт — пояснить подсказкой.

### 5.2 `src/pro/findReplacePanel.ts`
`export function openFindReplacePanel(deps: ExportPanelDeps): void`
- Перед открытием `app.page.syncEditorToNode()`.
- Поля `#frQuery`, `#frReplacement`; чекбоксы `caseSensitive` (выкл), `wholeWord` (выкл), `updateTerms` (вкл).
- Каркас рендерится один раз; на `input` с debounce 200 мс обновлять только `#frResults` и `#frApply`. Таймер чистить при закрытии. Смена `query` или опций сбрасывает исключения, смена `replacement` — нет.
- Состояние: `excluded: Set<string>`. Группы по `path.join("/")`, заголовок `pathStringFromIds(book, path)`. В строке: чекбокс `data-node-id`, `#num`, количество, цитаты.
- Сводка: «Найдено N вхождений в M блоках». Кнопка: «Заменить (K)», K — вхождения в отмеченных. Disabled при пустом запросе, K = 0 или `query === replacement`.
- Лимит 200 блоков в DOM + «Показать ещё». Под списком указать, что скрытые отмеченные блоки тоже будут заменены.
- Применение: проверка гейта → `applyReplace` → `closeModal()` → `app.refreshAfterHistory(null)` → toast с подсказкой про Undo. Окно закрывается намеренно: пока фокус в поле окна, `Ctrl+Z` отменяет ввод поля, а не замену.
- Enter в полях не запускает замену.
- Без Pro: только замок, без полей.

---

## Этап 6. «Варианты сцены»

### 6.1 `src/pro/sceneVersions.ts`
```ts
export const MAX_SCENE_VERSIONS = 20;
export const MAX_VERSION_NAME = 80;

export function makeSnapshot(node: Node, scope: SceneVersionScope): Node;
export function measure(node: Node, scope: SceneVersionScope): { words: number; nodes: number };
export function saveSceneVersion(
  store: Store, nodeId: string, name: string, scope: SceneVersionScope, now?: number,
): SceneVersion | null;   // null: нет узла, пустое имя, достигнут лимит
export function deleteSceneVersion(store: Store, nodeId: string, versionId: string): boolean;
export function restoreSceneVersion(store: Store, nodeId: string, versionId: string): boolean;
```
- `makeSnapshot`: JSON-клон с replacer, убирающим `sceneVersions` и `view`; для `"node"` удалить `child`.
- `measure`: `collectStats({ nodes: { [node.id]: node }, edges: [] })`; для `"node"` передать копию без `child`.
- `saveSceneVersion`: id `"v" + 8 символов`; `preview = previewText(node)` из `domain/history`; `node.sceneVersions = [...old, version]`; затем `store.recordHistory()` (обновит `versionCache`, шага Undo не создаст) и `store.scheduleSave()`.
- `deleteSceneVersion`: `filter` в новый массив (может стать `[]`), те же два вызова.

`restoreSceneVersion` (всё внутри `store.applyBatch`):
1. Найти узел `findNodeInBook(store.currentBook(), nodeId)` и версию; клонировать `snapshot`.
2. `text, w, h, customSize, color, icon, type, pageTitle, pageTheme, pageFontSize, pageAlign, termMarks`: есть в снимке → присвоить, нет → удалить. **Не менять** `id`, `num`, `x`, `y`, `sceneVersions`: связи и ссылки на блок остаются целы.
3. `scope: "node"` → `child` не трогать.
4. `scope: "branch"`:
   - запомнить `num` и `view` по id из текущего поддерева;
   - `used` = id всех книг минус id заменяемого поддерева;
   - рекурсивно подготовить `snapshot.child`: id есть в `used` → новый `genId()` с обновлением ключа, `id` и рёбер уровня. Повтор id нарушит `nodes.id PRIMARY KEY` и сломает сохранение в SQLite;
   - `num`: прежний или `getNextNum(book)`; вернуть `view`; для каждого id при непустом `store.sceneVersionsOf(id)` вернуть `sceneVersions`;
   - нет `snapshot.child` → `delete node.child`;
   - `renumberBook(book)`.
5. Вернуть `true`. Один Undo возвращает прежний текст и ветку, список вариантов сохраняется.

Ограничение (записать в ADR): после копирования или архива вложенные id новые, поэтому варианты *вложенных* блоков могут не привязаться при восстановлении старой ветки. Варианты самого блока сохраняются.

### 6.2 `src/pro/scenePanel.ts`
`export function openScenePanel(deps: ExportPanelDeps): void`
- При открытии: `app.page.syncEditorToNode()`; зафиксировать `nodeId = app.page.currentNode?.id ?? app.store.selected`. Узел каждый раз искать через `findNodeInBook`: Undo пересоздаёт объекты.
- Нет узла → «Выберите блок».
- Форма: имя (`maxlength=80`, по умолчанию «Вариант N»), область «Только блок / Вся ветка» (второй пункт и выбор по умолчанию — если `child` непуст), «Сохранить вариант». Подсказка: список вариантов не откатывается через Undo.
- При 20 вариантах сохранение disabled и сообщение; старые автоматически не удалять.
- Список от новых к старым: имя, дата (`toLocaleString` ru-RU / en-US), область, превью, слова и разница с текущим состоянием **той же области**: `1240 сл. (+35)`.
- «Восстановить»: гейт → `syncEditorToNode()` → `restoreSceneVersion` → `closeModal()` → `app.refreshAfterHistory(null)` → если заметка не открыта и узел есть в `currentGraph()`, `app.canvas.selectNode(nodeId)` → toast.
- «Удалить»: `await confirmDialog(...)`, после `await` повторить гейт.
- Без Pro: замок и число сохранённых вариантов. Данные при окончании Pro не удалять.

---

## Этап 7. Интеграция, i18n, CSS

### 7.1 `src/pro/panel.ts`
- `FEATURES` +3 (через `featureSvg`): `wiki`, `replace`, `versions` → `feat.<key>.title/sub`. Итого 9 карточек (3×3).
- `ProPanelDeps` + `openWiki(): void; openReplace(): void; openVersions(): void;`
- `buildToolsHtml`: кнопки `open-wiki`, `open-replace`, `open-versions`.
- `wireContent`: для трёх `data-feature` и трёх `data-act` → `app.modals.closeModal()` + вызов deps.

### 7.2 `src/pro/index.ts`
Дополнить `appearanceDeps` и добавить **после** существующих `push`:
| icon | label | inMenu | inPage | inCard |
|---|---|---|---|---|
| 📖 | `menu.wiki` | да | да | — |
| 🔁 | `menu.replace` | да | да | — |
| 🎬 | `menu.versions` | `false` | да | да |

### 7.3 Сравнение в обучении
`renderPanel`, секция `.pro`: три `<li>` после `tour.pro.stats`.
| Ключ (`src/i18n`) | RU | EN |
|---|---|---|
| `tour.pro.wiki` | `Справочник мира: все термины и упоминания` | `World guide: every term and mention` |
| `tour.pro.replace` | `Поиск и замена по всей книге` | `Find and replace across the whole book` |
| `tour.pro.versions` | `Варианты сцены с восстановлением в один клик` | `Scene versions restored in one click` |

### 7.4 Ключи `src/pro/i18n.ts`
| Ключ | RU | EN |
|---|---|---|
| `lock.unlock` | Разблокировать Pro | Unlock Pro |
| `tool.close` | Закрыть | Close |
| `tool.more` | Показать ещё | Show more |
| `tool.go` | Перейти | Go to block |
| `menu.wiki` | Справочник мира (Pro) | World guide (Pro) |
| `menu.replace` | Поиск и замена (Pro) | Find and replace (Pro) |
| `menu.versions` | Варианты сцены (Pro) | Scene versions (Pro) |
| `tools.wiki` | Справочник мира | World guide |
| `tools.replace` | Поиск и замена | Find and replace |
| `tools.versions` | Варианты сцены | Scene versions |
| `feat.wiki.title` | Справочник мира | World guide |
| `feat.wiki.sub` | Термины и все упоминания | Terms and all mentions |
| `feat.replace.title` | Поиск и замена | Find and replace |
| `feat.replace.sub` | По всей книге, с отменой | Whole book, with undo |
| `feat.versions.title` | Варианты сцены | Scene versions |
| `feat.versions.sub` | Снимки блока и ветки | Block and branch snapshots |
| `wiki.title` | Справочник мира | World guide |
| `wiki.filter` | Найти термин | Find a term |
| `wiki.tabAll` | Все | All |
| `wiki.tabLinked` | С описанием | Described |
| `wiki.tabOrphan` | Без описания | No description |
| `wiki.mentions` | Упоминаний: {count} | Mentions: {count} |
| `wiki.linked` | Есть описание | Has description |
| `wiki.orphan` | Нет описания | No description |
| `wiki.openCard` | Открыть описание | Open description |
| `wiki.createCard` | Создать карточку описания | Create description card |
| `wiki.created` | Карточка «{term}» создана | Card "{term}" created |
| `wiki.empty` | В этой книге пока нет терминов. Выделите слово в заметке и нажмите «° Связать». | This book has no terms yet. Select a word in a note and press "° Link". |
| `wiki.noMatches` | Ничего не найдено | Nothing found |
| `wiki.noMentions` | Других упоминаний нет | No other mentions |
| `wiki.markOnly` | Метка есть, слова в тексте нет | Marked, but the word is not in the text |
| `wiki.locked` | Справочник собирает термины книги и показывает, где они упомянуты. Доступен в Pro. | The guide collects the book's terms and shows where they are mentioned. Available in Pro. |
| `wiki.teaser` | Терминов в этой книге: {count} | Terms in this book: {count} |
| `replace.title` | Поиск и замена | Find and replace |
| `replace.query` | Найти | Find |
| `replace.replacement` | Заменить на | Replace with |
| `replace.case` | Учитывать регистр | Match case |
| `replace.word` | Только целые слова | Whole words only |
| `replace.terms` | Также обновлять °-термины | Also update ° terms |
| `replace.termsHint` | Если отключить, изменённые слова потеряют знак °. | If turned off, changed words lose their ° mark. |
| `replace.summary` | Найдено вхождений: {total}, блоков: {blocks} | Matches found: {total}, blocks: {blocks} |
| `replace.apply` | Заменить ({count}) | Replace ({count}) |
| `replace.type` | Введите текст для поиска | Enter text to find |
| `replace.none` | Совпадений нет | No matches |
| `replace.hidden` | Ещё блоков: {count}. Они тоже будут изменены. | More blocks: {count}. They will be changed too. |
| `replace.done` | Заменено: {count}. Отменить: ↶ или Ctrl+Z | Replaced: {count}. Undo: ↶ or Ctrl+Z |
| `replace.locked` | Замена слов во всей книге с предпросмотром и отменой доступна в Pro. | Replacing words across the book with preview and undo is available in Pro. |
| `scene.title` | Варианты сцены | Scene versions |
| `scene.pick` | Сначала выберите блок или откройте заметку. | Select a block or open a note first. |
| `scene.name` | Название варианта | Version name |
| `scene.defaultName` | Вариант {num} | Version {num} |
| `scene.scopeNode` | Только блок | Block only |
| `scene.scopeBranch` | Вся ветка | Whole branch |
| `scene.save` | Сохранить вариант | Save version |
| `scene.saved` | Вариант «{name}» сохранён | Version "{name}" saved |
| `scene.empty` | Сохранённых вариантов пока нет | No saved versions yet |
| `scene.words` | {count} сл. ({diff}) | {count} words ({diff}) |
| `scene.restore` | Восстановить | Restore |
| `scene.restored` | Восстановлен «{name}». Отменить: ↶ или Ctrl+Z | Restored "{name}". Undo: ↶ or Ctrl+Z |
| `scene.delete` | Удалить | Delete |
| `scene.confirmDelete` | Удалить вариант «{name}»? Это нельзя отменить. | Delete version "{name}"? This cannot be undone. |
| `scene.limit` | Сохранено {max} вариантов. Удалите ненужный, чтобы добавить новый. | {max} versions saved. Delete one to add another. |
| `scene.undoHint` | Список вариантов не меняется при отмене действий. | Undo does not change the list of versions. |
| `scene.locked` | Сохраняйте варианты блока или ветки и переключайтесь между ними в Pro. | Save versions of a block or branch and switch between them in Pro. |
| `scene.teaser` | Сохранено вариантов: {count} | Saved versions: {count} |

Счётчики сформулированы без согласования с числительным («вхождений: 1»), поэтому plural-логика не нужна.

### 7.5 `src/pro/pro.css`
```css
.pro-tool-wide { max-width: 640px; }
.pro-lock { text-align: center; padding: 18px 12px; border: 1px dashed var(--border-strong); border-radius: 12px; }
.pro-lock-icon { font-size: 28px; line-height: 1; margin-bottom: 8px; }
.pro-list { display: flex; flex-direction: column; gap: 8px; margin-top: 12px; }
.pro-row { background: var(--bg); border: 1px solid var(--border-strong); border-radius: 10px; padding: 10px; min-width: 0; }
.pro-row-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.pro-row-title { flex: 1; min-width: 0; font-weight: 600; overflow-wrap: anywhere; }
.pro-row-meta { font-size: 11px; color: var(--text-muted); }
.pro-quote { margin-top: 6px; font-size: 12.5px; line-height: 1.45; color: var(--text-soft); overflow-wrap: anywhere; }
.pro-row-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.pro-row-actions .tool, .pro-row-head .tool { height: auto; min-height: 36px; font-size: 13px; padding: 6px 12px; }
.pro-opt { display: flex; align-items: center; gap: 8px; min-height: 32px; font-size: 13px; }
.wiki-term { width: 100%; background: none; border: 0; padding: 0; color: var(--text); font: inherit; text-align: left; cursor: pointer; }
.wiki-status.orphan { color: var(--danger-text); }
.wiki-status.linked { color: var(--text-accent); }
@media (pointer: coarse) {
  .pro-row-actions .tool, .pro-row-head .tool, .pro-opt { min-height: 44px; }
}
```
Поля ввода — класс `pro-key-input` (16px, iOS не зумит). Вкладки — `scope-tabs` / `scope-tab`. Весь пользовательский текст через `escapeHtml`.

---

## Этап 8. Тесты Vitest

**`tests/pro-text-match.test.ts`**: кириллица без регистра; целое слово («лес» не в «лестница», есть в «лес,»); спецсимволы `C++ (a)`; замена `$&` как текст; строка с `İ` и эмодзи не сдвигает индексы; пустой запрос → `[]`.

**`tests/pro-wiki.test.ts`**: термины из вложенных уровней; разные регистры = один термин; карточка-цель не считает себя; цель удалена → `target === null`; цель в другой книге → связан; метка без слова → `count: 0`; `createTermCard` перепривязывает все метки, **один** `undo()` возвращает прежнее состояние.

**`tests/pro-find-replace.test.ts`**: счётчики по вложенным блокам; исключённый блок не изменён; `pageTitle` меняется; `updateTerms` вкл/выкл; слияние одинаковых терминов; пустая замена; архив и `sceneVersions` не изменены; после замены в 3 блоках **один** `undo()` возвращает всё, `redo()` повторяет; ноль замен не добавляет шаг истории.

**`tests/pro-scene-versions.test.ts`**:
- сохранить → изменить → восстановить: текст прежний; `id`, `x`, `y` и рёбра целы;
- `"node"` не трогает `child`; `"branch"` возвращает удалённый вложенный блок с прежним id;
- один `undo()` после восстановления возвращает текст; вариант остаётся в списке;
- сохранить вариант → `undo()` нескольких правок → новая правка: вариант на месте;
- удалить блок → `undo()`: варианты вернулись;
- удалённый вариант не появляется после `undo()`;
- в снимке нет `sceneVersions` и `view`; лимит 20;
- конфликт id с другой веткой → новый id, рёбра целы, в книге нет повторов id;
- архив → восстановление сохраняет варианты; копирование — нет;
- JSON round-trip + `normalizeLibrary` сохраняет варианты, битые записи отброшены, книга без поля не меняется.

**`tests/import-ids.test.ts`** (дополнить): экспорт → импорт → id в снимке совпадают с новыми id узлов, метки в снимке ведут в новую книгу.

**`tests/pro-tools-ui.test.ts`** (jsdom; каркас из `tutorial-quest.test.ts`; `access` — заглушка `ProAccessProvider`):
- `isProActive() === false`: в трёх панелях есть `[data-act="unlock"]`, нет `#frApply`, кнопок создания и восстановления; клик вызывает `openUnlock`;
- Pro истёк при открытой панели: клик «Заменить», «Восстановить», «Создать карточку» не меняет библиотеку и показывает замок;
- Pro активен: замена через DOM закрывает окно, `#btnUndo.click()` возвращает текст;
- при открытой заметке замена обновляет `#pageEditor`, `closePageMode()` не возвращает старый текст;
- ввод в `#frQuery` не пересоздаёт поле (та же ссылка на элемент);
- после закрытия `content.oninput === null`.

**`tests/pro-features.test.ts`** (обновить): 6 → 9 карточек и SVG; три новых `data-feature`; меню `["🎨","📚","📖","🔁"]`, шторка `["📊","🔊","📖","🔁","🎬"]`, карточка `["🎬"]` (TTS в тесте недоступен). Переводы новых карточек RU/EN.

---

## Этап 9. Документация и финальная проверка
- `docs/DATA_SCHEMA.md`: `Node.sceneVersions`, хранится только в `library_json`, в проекцию и FTS не входит.
- `docs/DECISIONS.md`, ADR-0014: источник терминов, версии вне Undo, сохранение id, ограничение из 6.1, гейт `isProActive`.
- `docs/TASKS.md`, Task 15.

```
pnpm typecheck
pnpm lint
pnpm test
cargo fmt --check                 # в src-tauri
cargo clippy -- -D warnings       # в src-tauri
cargo test                        # в src-tauri
```
Ручная проверка (ширина 360 px и ПК, RU и EN):
1. Шаг 6: поиск и меню приглушены и не реагируют; после шага активны.
2. Шаг 7.1: 📄 подсвечен и не перекрыт панелью тура; снятие выделения подсвечивает блок.
3. `#blockTools` с 🎬 переносится без перекрытия FAB.
4. Перезапуск десктопа: варианты сцены на месте.

## Риски
- **Размер данных:** варианты увеличивают JSON; в браузере лимит localStorage около 5 МБ. Сдерживают лимит 20 и исключение из истории; ошибка записи уже показывается через `onSaveError`.
- **Старые сборки:** 1.2.0 сохраняет поле при load/save, но теряет его при архивации блока.

## Вне объёма
Замена по архиву и другим книгам, regex-поиск, склонения слов, построчное сравнение вариантов, вход в замену из окна поиска ядра.
