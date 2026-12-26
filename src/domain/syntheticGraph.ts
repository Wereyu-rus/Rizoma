import type { Book, Graph, Library, Node, TermMark } from "./types";

export const SYNTHETIC_TERM_COUNT = 50;

export const SYNTHETIC_EMOJIS = [
  "👑",
  "🌿",
  "🎯",
  "💡",
  "📝",
  "🔍",
  "⚡",
  "🌙",
] as const;

// Веса уровней матрёшки для 1500 узлов: 300 / 500 / 400 / 200 / 100.
const LEVEL_WEIGHTS = [300, 500, 400, 200, 100];

const SHORT_RU = [
  "Краткая заметка о сцене",
  "Идея ключевого эпизода",
  "Важная мысль главы",
  "Набросок диалога героев",
  "Поворот сюжетной линии",
  "Деталь для финала",
];

const SHORT_EN = [
  "Quick scene note",
  "Key plot beat",
  "Short character idea",
  "Draft dialogue line",
  "Story turning point",
  "Final chapter detail",
];

const MEDIUM_RU = [
  "Герой пересекает границу знакомого мира и впервые встречает сопротивление.",
  "В этой заметке описана сцена, где конфликт становится явным для всех участников.",
  "Автор фиксирует детали места действия, чтобы читатель ощущал нарастающее напряжение.",
  "Второстепенный персонаж раскрывает мотив, который меняет отношение к финалу.",
  "Тишина между репликами важна не меньше самих слов и выдаёт скрытые намерения.",
  "Каждая деталь интерьера подсказывает, что произошло здесь до прихода героев.",
];

const MEDIUM_EN = [
  "The hero crosses a familiar border and meets unexpected resistance for the first time.",
  "This note describes a scene where the central conflict becomes visible to everyone.",
  "The author records small details of the setting so the reader feels growing tension.",
  "A secondary character reveals a motive that changes how the finale should be read.",
  "Silence between lines matters no less than words and exposes hidden intentions.",
  "Every detail of the room hints at what happened there before the heroes arrived.",
];

const LONG_RU = [
  "В поздних главах ритм повествования замедляется, и каждое решение героя получает вес, который трудно переоценить для всей истории.",
  "Туман над рекой скрывает очертания старой мельницы, а вдалеке слышится звон колокола, напоминающий о давнем обещании.",
  "Длинные абзацы с пунктуацией — тире, запятые, скобки (как здесь) и многоточия... — создают особую атмосферу ожидания.",
  "Письма из архива переплетаются с воспоминаниями, и читатель постепенно понимает, где заканчивается правда и начинается вымысел.",
  "Когда герой открывает дверь, за ней оказывается не пустая комната, а зеркало, в котором отражается совсем другая судьба.",
  "Финальная сцена собирает все линии вместе: конфликт, дружбу, потерю и надежду, оставляя место для тишины после последней точки.",
];

const LONG_EN = [
  "In the later chapters the pace slows down, and every decision the hero makes carries a weight that shapes the whole story.",
  "Fog over the river hides the outline of the old mill while a distant bell rings as if reminding everyone of an old promise.",
  "Long paragraphs with punctuation — dashes, commas, brackets (like these) and ellipses... — create a special atmosphere of waiting.",
  "Letters from the archive intertwine with memories, and the reader slowly understands where truth ends and invention begins.",
  "When the hero opens the door, the room is not empty: a mirror stands there and reflects a completely different fate.",
  "The final scene gathers every thread together: conflict, friendship, loss and hope, leaving room for silence after the last period.",
];

interface DraftNode {
  id: string;
  num: number;
  path: string[];
  node: Node;
}

function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function mediumText(ru: boolean, rng: () => number): string {
  const clauses = ru ? MEDIUM_RU : MEDIUM_EN;
  let out = clauses[Math.floor(rng() * clauses.length)];
  for (let guard = 0; guard < clauses.length && out.length < 100; guard++) {
    const next = clauses[Math.floor(rng() * clauses.length)];
    if (out.length + 1 + next.length > 250) break;
    out += " " + next;
  }
  return out;
}

function longText(ru: boolean, rng: () => number): string {
  const sentences = ru ? LONG_RU : LONG_EN;
  let out = "";
  for (let guard = 0; guard < 8 && out.length < 320; guard++) {
    const next = sentences[Math.floor(rng() * sentences.length)];
    if (out && out.length + 1 + next.length > 500) break;
    out = out ? out + " " + next : next;
  }
  return out.length > 500 ? out.slice(0, 500) : out;
}

function buildNodeText(index: number, rng: () => number): string {
  const ru = index % 2 === 0;
  const mode = index % 3;
  if (mode === 0) {
    const list = ru ? SHORT_RU : SHORT_EN;
    return list[Math.floor(rng() * list.length)];
  }
  if (mode === 1) return mediumText(ru, rng);
  return longText(ru, rng);
}

function levelCountsFor(targetCount: number): number[] {
  if (targetCount <= 0) return LEVEL_WEIGHTS.map(() => 0);
  if (targetCount < LEVEL_WEIGHTS.length) {
    return LEVEL_WEIGHTS.map((_, i) => (i === 0 ? targetCount : 0));
  }
  const counts = LEVEL_WEIGHTS.map((w) => Math.floor((targetCount * w) / 1500));
  let assigned = counts.reduce((sum, n) => sum + n, 0);
  let idx = 0;
  while (assigned < targetCount) {
    counts[idx % counts.length] += 1;
    assigned += 1;
    idx += 1;
  }
  return counts;
}

function appendMarker(text: string, marker: string): string {
  return text + marker;
}

/**
 * Генерация детерминированной синтетической библиотеки для нагрузочных тестов:
 * 1500 узлов, 5 уровней вложенности, 50 перекрёстных меток-терминов,
 * двуязычный контент разной длины и эмодзи-метки.
 */
export function generateSyntheticLibrary(targetCount = 1500): Library {
  const total = Math.max(0, Math.floor(targetCount));
  const bookId = "bsynth001";
  const rng = createRng(0x5eed1234);
  const counts = levelCountsFor(total);
  const byLevel: DraftNode[][] = counts.map(() => []);
  const drafts: DraftNode[] = [];
  const root: Graph = { nodes: {}, edges: [] };
  let num = 0;

  for (let level = 0; level < counts.length; level++) {
    const count = counts[level];
    const prev = level > 0 ? byLevel[level - 1] : [];
    for (let i = 0; i < count; i++) {
      num += 1;
      const id = "n" + num;
      const isPage = num % 11 === 0;
      const local = level === 0 ? i : Math.floor(i / Math.max(1, prev.length));
      const node: Node = {
        id,
        num,
        text: buildNodeText(num - 1, rng),
        x: 60 + (local % 3) * 280,
        y: 60 + Math.floor(local / 3) * 120,
        w: isPage ? 252 : 240,
        h: isPage ? 84 : 56,
        icon: SYNTHETIC_EMOJIS[(num - 1) % SYNTHETIC_EMOJIS.length],
      };
      if (isPage) {
        node.type = "page";
        node.pageTitle = "Заметка " + num;
      }

      const parent = level > 0 && prev.length > 0 ? prev[i % prev.length] : null;
      if (parent) {
        if (!parent.node.child) parent.node.child = { nodes: {}, edges: [] };
        parent.node.child.nodes[id] = node;
      } else {
        root.nodes[id] = node;
      }

      const draft: DraftNode = {
        id,
        num,
        path: parent ? parent.path.concat([parent.id]) : [],
        node,
      };
      byLevel[level].push(draft);
      drafts.push(draft);
    }
  }

  if (total > 0) {
    // Опорные узлы для бенчмарков поиска по словам и фразам.
    const archWord = drafts[Math.min(10, total - 1)];
    archWord.node.text = appendMarker(archWord.node.text, " архитектура");
    const archPhrase = drafts[Math.min(20, total - 1)];
    archPhrase.node.text = appendMarker(archPhrase.node.text, " описание архитектуры узла");
    if (total > 5) {
      drafts[5].node.text = appendMarker(drafts[5].node.text, " 😀");
    }
  }

  for (let k = 1; k <= SYNTHETIC_TERM_COUNT && total > 0; k++) {
    const sourceIdx = Math.min(
      total - 1,
      Math.floor(((k - 0.5) * total) / SYNTHETIC_TERM_COUNT),
    );
    const source = drafts[sourceIdx];
    const term = "Термин_" + k;
    source.node.text = appendMarker(source.node.text, " °" + term);

    let targetIdx = (k * 29 + 7) % total;
    if (targetIdx === sourceIdx && total > 1) targetIdx = (targetIdx + 1) % total;
    const target = drafts[targetIdx];
    const mark: TermMark = {
      term,
      targetBookId: bookId,
      targetPath: target.path.slice(),
      targetNodeId: target.id,
    };
    if (!source.node.termMarks) source.node.termMarks = [];
    source.node.termMarks.push(mark);
  }

  const book: Book = {
    id: bookId,
    name: "Синтетика — " + total + " узлов",
    root,
    nextNum: num + 1,
    status: "progress",
    pinnedEmojis: [...SYNTHETIC_EMOJIS],
  };

  return {
    version: 194,
    currentBookId: bookId,
    books: { [bookId]: book },
    archive: [],
    currentPath: [],
    recentBlocks: [],
    lastEdited: null,
  };
}
