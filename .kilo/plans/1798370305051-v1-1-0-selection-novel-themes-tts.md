# v1.1.0: выделение, «Роман», темы/шрифты, TTS

## 1. Файлы
- [MOD] `index.html`, `src/domain/{graph,novelTemplate}.ts`, `src/state/store.ts`
- [MOD] `src/ui/{canvas,viewport,app,panels,page,extensions}.ts`, `src/ui/styles/nodes.css`
- [MOD] `src/i18n/{types,ru,en}.ts` (`types` — если ключи объявлены там)
- [MOD] `src/pro/{appearance,tts,panel,index,i18n}.ts`, `src/pro/pro.css`
- [NEW] `public/fonts/`: Caveat, Lora, JetBrains Mono (latin + cyrillic), Patrick Hand (latin), 400 `.woff2`; `OFL-<font>.txt`
- [NEW] `tests/selection.test.ts`
- [MOD] `tests/{novel-template,templates,pro-appearance,pro-tts,pro-features}.test.ts`, `docs/{DECISIONS,TASKS}.md`

## 2. Сигнатуры
```ts
// graph.ts
nodesInRect(g: Graph, a: Point, b: Point): string[]
// store.ts — один scheduleSave на вызов
moveNodes(origins: ReadonlyMap<string, Point>, dx: number, dy: number): void // без save
deleteNodes(ids: string[]): number
// canvas.ts
setSelectMode(on: boolean): void
syncSelectModeUi(): void // body.select-mode + btnSelectMode.active; также из render()
// novelTemplate.ts
interface NodeSpec { pos?: readonly [number, number] }
// extensions.ts
interface MenuExtension { inCard?: boolean }
menuExtensionsFor(place: "menu" | "page" | "card")
// appearance.ts
type ThemeId = "default" | "paper" | "neon" | "bamboo" | "polyhedra" | "topography"
type FontId = "system" | "serif" | "mono" | "caveat" | "lora" | "jetbrains" | "patrick"
// tts.ts
cleanForSpeech(text: string): string
speechParagraphs(text: string): string[]
createTts(onState, onParagraph?: (index: number | null) => void): TtsController
// panel.ts
interface TtsSource { kind: "selection" | "note" | "card"; text: string }
```

## 3. Чеклист
**Выделение**
- [ ] `Shift` + протягивание по пустому холсту — рамка; обычное протягивание остаётся панорамированием (паритет). В режиме ☑️ рамка без `Shift`.
- [ ] Рамка = исходный набор ∪ `nodesInRect`; при сужении лишние узлы снимаются. Pinch отменяет рамку.
- [ ] Один capture-`pointerdown` на `.node` для режима ☑️ и `Shift/Ctrl/Cmd`; `Ctrl+клик` включает режим и добавляет ранее выбранный узел.
- [ ] Сдвиг ≤4 px — toggle на `pointerup`; больше — перенос группы. Невыделенный узел едет один. Отмена жеста не переключает выделение.
- [ ] Дельта делится на `view.z`; `updateEdges()` на move, один `scheduleSave()` в конце.
- [ ] В `body.select-mode` у textarea `pointer-events:none`; клик по превью заметки её не открывает.
- [ ] `#btnMultiDelete` и `Delete` → `confirmDialog` → `deleteNodes`; «Отмена» → «Снять выделение».

**Роман**
- [ ] Корень: заметка «Логлайн и идея книги» (без детей, 3 `termMarks`) в центре, 4 ветки вокруг, рёбра звездой. `°` не писать в текст: его рисует CSS.
- [ ] Протагонист → герой, Антагонист → антагонист, Ключевой мир → локация.
- [ ] Герой, наставник, антагонист: по 4 подблока из ТЗ. Локация: 3. Сюжет: 5 актов. Глава 1 → сцена → 4 карточки, черновик — `page`.
- [ ] Удалить фракции, побочные линии, главы 2–3 и их ключи. Узлы с детьми не делать `page`: пропадёт вход `↳`.
- [ ] Обычная карточка ≤8 строк по 26 знаков, иначе наложение при шаге 220.

**Темы и шрифты**
- [ ] Удалить `oled`, `forest`; сохранённые значения откатываются к Графиту. Обновить `feat.themes.*`.
- [ ] SVG data-URI на `:root[data-theme="…"] #viewport`, `stroke-opacity` 0.05.
- [ ] `@font-face` с `unicode-range`, `font-display:swap`; кириллица Patrick Hand → Caveat. Файлы взять из `@fontsource/*` без добавления зависимости.

**TTS**
- [ ] Источник: выделение → открытая заметка → карточка; ветку и `traverseGraph` убрать.
- [ ] Снять выделение текста до `openModal`; `preventDefault` на `pointerdown` кнопок `#pageMenuBtn` и шторки.
- [ ] Язык определять по абзацу. Абзацы показать в панели TTS, активному — `.is-reading` без полного `render()`; `contenteditable` не менять.
- [ ] 🔊 в `#blockTools` через `inCard`; скрыть без Web Speech API.

**Vitest**
- [ ] `nodesInRect` (границы, обратная рамка); `moveNodes` (дельта, чужие узлы на месте); `deleteNodes` (рёбра, нумерация, одно сохранение).
- [ ] Роман ru/en: 5 корневых узлов, цели меток, лимит строк, нет кириллицы в en.
- [ ] Ровно 6 тем, контраст `--text`/`--bg` ≥4.5, `oled` → `default`, файлы шрифтов существуют.
- [ ] Очистка `↳°#`, язык и индексы абзацев, `null` после stop/finish; фильтр `card`.
- [ ] `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`.
- [ ] Вручную: рамка при zoom 0.5/2, тач-перенос, pinch, офлайн-шрифты.

## Риски
- Android WebView не поддерживает `speechSynthesis`: TTS там не заработает; нативный мост вне объёма.
- Уже созданные книги «Роман» не мигрируют.
