# v1.1.0: сетка Pro, статистика, TTS, iOS CI

## 1. Файлы

- `[NEW]` `src/pro/stats.ts`, `src/pro/tts.ts` (только логика, без DOM)
- `[NEW]` `tests/pro-stats.test.ts`, `tests/pro-tts.test.ts`, `tests/pro-features.test.ts`
- `[MOD]` `src/pro/panel.ts`: сетка, `openStatsPanel`, `openTtsPanel`
- `[MOD]` `src/pro/pro.css`, `src/pro/i18n.ts` (ru+en), `src/pro/index.ts`
- `[MOD]` `src/ui/extensions.ts`, `src/ui/page.ts`: пункты Pro в шторке заметки
- `[MOD]` `.github/workflows/ios-build.yml`
- `[MOD]` `docs/DECISIONS.md`, `docs/TASKS.md`

## 2. Сигнатуры

```ts
// stats.ts
interface TextStats { nodes: number; words: number; chars: number; charsNoSpaces: number; minutes: number }
collectStats(g: Graph): TextStats        // traverseGraph + countWords
previewNumber(n: number): string         // 12 345 → "≈12 000"

// tts.ts
type TtsRate = 0.8 | 1 | 1.25 | 1.5
type TtsState = "idle" | "playing" | "paused"
isTtsAvailable(): boolean                // speechSynthesis и SpeechSynthesisUtterance
detectSpeechLang(text: string, fallback: Locale): "ru-RU" | "en-US"
splitForSpeech(text: string, max = 200): string[]
createTts(onState: (s: TtsState) => void): { play(text: string): void; pause(): void; resume(): void; stop(): void; setRate(r: TtsRate): void }

// panel.ts
buildFeatureGridHtml(ttsAvailable: boolean): string
openStatsPanel(deps: ExportPanelDeps): void
openTtsPanel(deps: ExportPanelDeps): void

// extensions.ts
interface MenuExtension { /* … */ inPage?: boolean }
```

## 3. Решения

- Сетка: 6 карточек, 3×2 на десктопе, 2×3 при ≤600px. Карточки не кликабельны.
- Считаем только `node.text` через `text.length`, как в статистике заметки. `minutes = words ? max(1, ceil(words/200)) : 0`.
- Ветка = `store.currentGraph()` со всеми `↳`; в корне совпадает с книгой.
- Free: слова карточки и число узлов в ней (с вложенными). Для книги и ветки: слова через `previewNumber`, остальное `•••`.
- TTS входит в Pro. Источник: открытая заметка → выбранная карточка → ветка.

## 4. Чеклист (Code)

1. [ ] `stats.ts` и тесты.
2. [ ] `tts.ts`: очередь фрагментов по `onend`, ссылка на текущий utterance, счётчик поколений против событий после `cancel()`. `setRate` перезапускает текущий фрагмент.
3. [ ] Ключи i18n; сетка с inline SVG (`currentColor`, `aria-hidden`) над статусом Pro.
4. [ ] CSS: `repeat(3, minmax(0,1fr))`; `word-break: normal; overflow-wrap: normal; hyphens: none`.
5. [ ] Панели по образцу `openExportPanel` (флаг `rendering`), класс `pro-tool-panel`. Перед чтением текста: `app.page.syncEditorToNode()`. Закрытие вызывает `tts.stop()`.
6. [ ] Гейт через `requirePro`. Без TTS: сообщение вместо кнопок и пометка на карточке, без предложения купить.
7. [ ] `index.ts`: два пункта с `inPage: true`; `buildPageSheet` выводит их, скрывает шторку и вызывает `open()`.
8. [ ] iOS: `workflow_dispatch.inputs.runner` (choice: `macos-15-intel`, `macos-15`, `macos-26`), `runs-on: ${{ inputs.runner || 'macos-15-intel' }}`.
9. [ ] Документация; `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`.
10. [ ] Вручную: 360px и десктоп, ru/en; ручной запуск iOS workflow до тега.

## 5. Vitest (node, `vi.stubGlobal`)

- **stats:** пустой граф; 3 уровня `↳`; ветка < книги; пробелы и `\n`; 0/1/200/201 слово; `previewNumber`.
- **tts:** нет API → `false` без исключений; ru/en/только цифры; фрагменты ≤200 без потери текста, слово длиннее 200; порядок очереди; пауза/продолжение; `stop` и поздний `onend`; смена скорости.
- **features:** 6 карточек, 6 SVG, ru/en, пометка при недоступном TTS.

## 6. Риски

- Android WebView не поддерживает `speechSynthesis`: там TTS будет недоступен. Нативный мост вне объёма.
- Автофолбэка раннера в `runs-on` нет: при сбое Intel перезапустить вручную с другим `runner`.
