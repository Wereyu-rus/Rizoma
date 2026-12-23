// Стартовые шаблоны первого запуска (пункт 8 дорожной карты).
// Каждый шаблон создаёт готовый раздел с 3–5 связанными блоками,
// включая хотя бы один вложенный уровень (↳) и пример метки-термина (°).

import { genBookId, genId } from "./ids";
import type { Book, Edge, Node, TermMark } from "./types";

export type StartTemplateId = "story" | "knowledge" | "project" | "summary" | "empty";

export interface StartTemplateMeta {
  id: StartTemplateId;
  name: string;
  icon: string;
  description: string;
}

export const START_TEMPLATES: StartTemplateMeta[] = [
  {
    id: "story",
    name: "Сюжет книги",
    icon: "📖",
    description: "Герой, цель, конфликт и развязка — каркас истории.",
  },
  {
    id: "knowledge",
    name: "База знаний",
    icon: "🧠",
    description: "Понятия и связи между ними, заметка со ссылками-терминами.",
  },
  {
    id: "project",
    name: "Проект",
    icon: "🎯",
    description: "Цель, задачи с вложенными шагами и журнал заметок.",
  },
  {
    id: "summary",
    name: "Конспект",
    icon: "📝",
    description: "Тезисы, цитаты и вопросы к изучаемому материалу.",
  },
  {
    id: "empty",
    name: "Пустой граф",
    icon: "🌱",
    description: "Начать с чистого листа, без шаблона.",
  },
];

/** Создать узел без номера (номер присвоит `makeBook`). */
function mk(text: string, x: number, y: number, extra: Partial<Node> = {}): Node {
  return { id: genId(), num: 0, text, x, y, w: 240, h: 56, ...extra };
}

function page(
  pageTitle: string,
  text: string,
  x: number,
  y: number,
  marks: TermMark[],
  extra: Partial<Node> = {},
): Node {
  return mk(text, x, y, {
    type: "page",
    pageTitle,
    w: 252,
    h: 84,
    termMarks: marks,
    ...extra,
  });
}

/** Собрать книгу из корневых узлов и рёбер, перенумеровав все блоки (включая вложенные). */
function makeBook(
  name: string,
  build: (bookId: string) => { rootNodes: Node[]; edges: Edge[] },
): Book {
  const bookId = genBookId();
  const { rootNodes, edges } = build(bookId);
  const all: Node[] = [];
  const collect = (list: Node[]): void => {
    for (const n of list) {
      all.push(n);
      if (n.child) collect(Object.values(n.child.nodes));
    }
  };
  collect(rootNodes);
  for (let i = 0; i < all.length; i++) all[i].num = i + 1;

  const nodes: Record<string, Node> = {};
  for (const n of rootNodes) nodes[n.id] = n;
  return {
    id: bookId,
    name,
    root: { nodes, edges },
    nextNum: all.length + 1,
    status: "progress",
    pinnedEmojis: [],
  };
}

function storyBook(): Book {
  return makeBook("Сюжет книги", (bookId) => {
    const hero = mk("Протагонист — кто он и чего хочет?\nВойди внутрь (↳), чтобы описать мотив и слабость.", 80, 100, {
      icon: "crown",
      color: "blue",
    });
    const motive = mk("Мотив — почему герой действует?", 60, 60);
    const flaw = mk("Слабость — что мешает герою?", 60, 200);
    hero.child = { nodes: { [motive.id]: motive, [flaw.id]: flaw }, edges: [{ from: motive.id, to: flaw.id }] };

    const antagonist = mk("Антагонист — кто противостоит герою?", 480, 100, { icon: "skull", color: "red" });
    const conflict = mk("Конфликт — столкновение героя и антагониста.", 480, 280, { icon: "swords", color: "orange" });
    const resolution = mk("Развязка — чем завершается история?", 80, 280, { icon: "flag", color: "green" });
    const notes = page(
      "Заметки",
      "Выдели слово «Протагонист» или «Конфликт» в этом тексте и нажми 🔗 Связать — так работают метки-термины (°).",
      480,
      460,
      [
        { term: "Протагонист", targetBookId: bookId, targetPath: [], targetNodeId: hero.id },
        { term: "Конфликт", targetBookId: bookId, targetPath: [], targetNodeId: conflict.id },
      ],
      { icon: "scroll" },
    );

    const rootNodes = [hero, antagonist, conflict, resolution, notes];
    const edges: Edge[] = [
      { from: hero.id, to: antagonist.id },
      { from: antagonist.id, to: conflict.id },
      { from: conflict.id, to: resolution.id },
      { from: hero.id, to: conflict.id },
    ];
    return { rootNodes, edges };
  });
}

function knowledgeBook(): Book {
  return makeBook("База знаний", (bookId) => {
    const c1 = mk("Понятие 1 — определение и суть.", 60, 320, { icon: "diamond", color: "green" });
    const def = mk("Определение — своими словами.", 60, 60);
    const example = mk("Пример — где это встречается.", 60, 200);
    c1.child = { nodes: { [def.id]: def, [example.id]: example }, edges: [{ from: def.id, to: example.id }] };

    const c2 = mk("Понятие 2 — определение и суть.", 480, 320, { icon: "diamond", color: "green" });
    const c3 = mk("Понятие 3 — определение и суть.", 480, 80, { icon: "diamond", color: "green" });
    const topic = page(
      "Тема",
      "Назови область знаний и свяжи ключевые термины «Понятие 1» и «Понятие 2» через 🔗 — появятся метки (°).",
      60,
      80,
      [
        { term: "Понятие 1", targetBookId: bookId, targetPath: [], targetNodeId: c1.id },
        { term: "Понятие 2", targetBookId: bookId, targetPath: [], targetNodeId: c2.id },
      ],
      { icon: "bulb" },
    );

    const rootNodes = [topic, c1, c2, c3];
    const edges: Edge[] = [
      { from: c1.id, to: c2.id },
      { from: c2.id, to: c3.id },
    ];
    return { rootNodes, edges };
  });
}

function projectBook(): Book {
  return makeBook("Проект", (bookId) => {
    const goal = mk("Цель проекта — чего нужно достичь.", 80, 80, { icon: "target", color: "blue" });
    const task1 = mk("Задача 1 — первый крупный шаг.\nВойди внутрь (↳) и разбей на подшаги.", 80, 280, { icon: "pin", color: "green" });
    const step1 = mk("Подшаг 1", 60, 60);
    const step2 = mk("Подшаг 2", 60, 200);
    task1.child = { nodes: { [step1.id]: step1, [step2.id]: step2 }, edges: [{ from: step1.id, to: step2.id }] };

    const task2 = mk("Задача 2 — второй крупный шаг.", 480, 280, { icon: "pin", color: "green" });
    const risk = mk("Риски — что может пойти не так?", 480, 80, { icon: "warn", color: "orange" });
    const log = page(
      "Журнал",
      "Свяжи термин «Цель проекта» с блоком цели через 🔗 — метка (°) приведёт к нему из любой заметки.",
      480,
      460,
      [{ term: "Цель проекта", targetBookId: bookId, targetPath: [], targetNodeId: goal.id }],
      { icon: "scroll" },
    );

    const rootNodes = [goal, task1, task2, risk, log];
    const edges: Edge[] = [
      { from: goal.id, to: task1.id },
      { from: goal.id, to: task2.id },
      { from: task1.id, to: risk.id },
      { from: task2.id, to: risk.id },
    ];
    return { rootNodes, edges };
  });
}

function summaryBook(): Book {
  return makeBook("Конспект", (bookId) => {
    const t1 = mk("Тезис 1 — главная мысль.\nВойди внутрь (↳) за цитатой и примером.", 60, 320, { icon: "star", color: "yellow" });
    const quote = mk("Цитата — точные слова источника.", 60, 60);
    const example = mk("Пример — как это проявляется.", 60, 200);
    t1.child = { nodes: { [quote.id]: quote, [example.id]: example }, edges: [{ from: quote.id, to: example.id }] };

    const t2 = mk("Тезис 2 — вторая главная мысль.", 480, 320, { icon: "star", color: "yellow" });
    const q = mk("Вопросы — что осталось непонятным?", 480, 80, { icon: "warn", color: "orange" });
    const topic = page(
      "Тема конспекта",
      "О чём материал? Свяжи термины «Тезис 1» и «Тезис 2» через 🔗 — появятся метки (°).",
      60,
      80,
      [
        { term: "Тезис 1", targetBookId: bookId, targetPath: [], targetNodeId: t1.id },
        { term: "Тезис 2", targetBookId: bookId, targetPath: [], targetNodeId: t2.id },
      ],
      { icon: "bulb" },
    );

    const rootNodes = [topic, t1, t2, q];
    const edges: Edge[] = [
      { from: t1.id, to: t2.id },
      { from: t2.id, to: q.id },
    ];
    return { rootNodes, edges };
  });
}

/** Создать стартовый раздел по идентификатору шаблона. */
export function buildStartTemplate(templateId: StartTemplateId): Book {
  switch (templateId) {
    case "story":
      return storyBook();
    case "knowledge":
      return knowledgeBook();
    case "project":
      return projectBook();
    case "summary":
      return summaryBook();
    case "empty":
      return {
        id: genBookId(),
        name: "Новый раздел",
        root: { nodes: {}, edges: [] },
        nextNum: 1,
        status: "progress",
        pinnedEmojis: [],
      };
  }
}
