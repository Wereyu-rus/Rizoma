// Стартовые шаблоны первого запуска (пункт 8 дорожной карты).
// Каждый шаблон создаёт готовый раздел с 3–5 связанными блоками,
// включая хотя бы один вложенный уровень (↳) и пример метки-термина (°).

import { genBookId, genId } from "./ids";
import type { Book, Edge, Graph, Node, TermMark } from "./types";

export type StartTemplateId =
  | "empty"
  | "daily"
  | "diary"
  | "project"
  | "study"
  | "writer_book"
  | "story"
  | "knowledge"
  | "summary";

export interface StartTemplateMeta {
  id: StartTemplateId;
  name: string;
  icon: string;
  description: string;
}

export const START_TEMPLATES: StartTemplateMeta[] = [
  {
    id: "empty",
    name: "Пустой лист",
    icon: "🌱",
    description: "Начать с чистого листа, без шаблона.",
  },
  {
    id: "writer_book",
    name: "Книга / Сценарий",
    icon: "📚",
    description: "Готовый проект писателя: персонажи, локации, сюжетная арка и сцена.",
  },
  {
    id: "diary",
    name: "Личный дневник и заметки",
    icon: "📔",
    description: "Записи по темам, настроение и планы на будущее.",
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

function collectAllNodes(rootNodes: Node[]): Node[] {
  const all: Node[] = [];
  const collect = (list: Node[]): void => {
    for (const n of list) {
      all.push(n);
      if (n.child) collect(Object.values(n.child.nodes));
    }
  };
  collect(rootNodes);
  return all;
}

interface RawGraph {
  rootNodes: Node[];
  edges: Edge[];
}

function makeBook(name: string, build: (bookId: string) => RawGraph): Book {
  const bookId = genBookId();
  const { rootNodes, edges } = build(bookId);
  const all = collectAllNodes(rootNodes);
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

function emptyBook(): Book {
  return {
    id: genBookId(),
    name: "Новый раздел",
    root: { nodes: {}, edges: [] },
    nextNum: 1,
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

function dailyBook(): Book {
  return makeBook("Повседневные дела и покупки", (bookId) => {
    const home = mk("Дом — дела по дому.\nВойди внутрь (↳), чтобы расписать уборку.", 60, 80, {
      icon: "pin",
      color: "green",
    });
    const clean = mk("Убраться в комнате", 60, 60);
    const laundry = mk("Постирать и развесить бельё", 60, 200);
    home.child = { nodes: { [clean.id]: clean, [laundry.id]: laundry }, edges: [{ from: clean.id, to: laundry.id }] };

    const shopping = mk("Покупки — список необходимого.\nВойди внутрь (↳), чтобы разбить по отделам.", 480, 80, {
      icon: "target",
      color: "blue",
    });
    const products = mk("Продукты: хлеб, молоко, овощи", 60, 60);
    const household = mk("Бытовое: мыло, губки, пакеты", 60, 200);
    shopping.child = {
      nodes: { [products.id]: products, [household.id]: household },
      edges: [{ from: products.id, to: household.id }],
    };

    const urgent = mk("Важное — не забыть срочные дела!", 60, 360, { icon: "warn", color: "orange" });
    const notes = page(
      "Важные заметки",
      "Запиши главное на сегодня. Свяжи термин «Дом» или «Покупки» через 🔗 — появятся метки (°).",
      480,
      360,
      [
        { term: "Дом", targetBookId: bookId, targetPath: [], targetNodeId: home.id },
        { term: "Покупки", targetBookId: bookId, targetPath: [], targetNodeId: shopping.id },
        { term: "Важное", targetBookId: bookId, targetPath: [], targetNodeId: urgent.id },
      ],
      { icon: "scroll" },
    );

    const rootNodes = [home, shopping, urgent, notes];
    const edges: Edge[] = [
      { from: home.id, to: shopping.id },
      { from: shopping.id, to: notes.id },
      { from: urgent.id, to: notes.id },
    ];
    return { rootNodes, edges };
  });
}

function diaryBook(): Book {
  return makeBook("Личный дневник и заметки", (bookId) => {
    const mood = mk("Настроение — что я чувствую?\nВойди внутрь (↳), чтобы отметить детали дня.", 480, 80, {
      icon: "heart",
      color: "purple",
    });
    const joy = mk("Что порадовало сегодня?", 60, 60);
    const worry = mk("Что тревожило?", 60, 200);
    mood.child = { nodes: { [joy.id]: joy, [worry.id]: worry }, edges: [{ from: joy.id, to: worry.id }] };

    const thoughts = mk("Мысли — о чём я думаю?", 60, 360, { icon: "bulb", color: "blue" });
    const plans = mk("Планы — что хочется попробовать?", 480, 360, { icon: "flag", color: "green" });
    const today = page(
      "Сегодняшний день",
      "Опиши, что произошло сегодня. Свяжи термин «Настроение» или «Мысли» через 🔗 — появятся метки (°).",
      60,
      80,
      [
        { term: "Настроение", targetBookId: bookId, targetPath: [], targetNodeId: mood.id },
        { term: "Мысли", targetBookId: bookId, targetPath: [], targetNodeId: thoughts.id },
      ],
      { icon: "sun" },
    );

    const rootNodes = [today, mood, thoughts, plans];
    const edges: Edge[] = [
      { from: today.id, to: mood.id },
      { from: mood.id, to: thoughts.id },
      { from: thoughts.id, to: plans.id },
      { from: today.id, to: plans.id },
    ];
    return { rootNodes, edges };
  });
}

function projectBook(): Book {
  return makeBook("Ремонт, стройка или проект", (bookId) => {
    const tasks = mk("Задачи — что нужно сделать?\nВойди внутрь (↳), чтобы разбить на этапы.", 60, 80, {
      icon: "pin",
      color: "green",
    });
    const stage1 = mk("Этап 1 — подготовка и демонтаж", 60, 60);
    const stage2 = mk("Этап 2 — черновая отделка", 60, 200);
    tasks.child = {
      nodes: { [stage1.id]: stage1, [stage2.id]: stage2 },
      edges: [{ from: stage1.id, to: stage2.id }],
    };

    const materials = mk("Материалы — что закупить?\nСписок с количеством и ценами.", 480, 80, {
      icon: "scroll",
      color: "blue",
    });
    const mat1 = mk("Стройматериалы: смеси, грунт, крепёж", 60, 60);
    const mat2 = mk("Отделка: краска, обои, плитка", 60, 200);
    materials.child = {
      nodes: { [mat1.id]: mat1, [mat2.id]: mat2 },
      edges: [{ from: mat1.id, to: mat2.id }],
    };

    const measurements = mk("Замеры — размеры комнат и стен.", 60, 360, { icon: "star", color: "yellow" });
    const expenses = page(
      "Расходы и расчёты",
      "Считай бюджет: материалы + работы. Свяжи термин «Материалы» или «Замеры» через 🔗 — метки (°) приведут к нужным блокам.",
      480,
      360,
      [
        { term: "Материалы", targetBookId: bookId, targetPath: [], targetNodeId: materials.id },
        { term: "Замеры", targetBookId: bookId, targetPath: [], targetNodeId: measurements.id },
      ],
      { icon: "target", color: "orange" },
    );

    const rootNodes = [tasks, materials, measurements, expenses];
    const edges: Edge[] = [
      { from: tasks.id, to: materials.id },
      { from: materials.id, to: measurements.id },
      { from: measurements.id, to: expenses.id },
      { from: tasks.id, to: expenses.id },
    ];
    return { rootNodes, edges };
  });
}

function studyBook(): Book {
  return makeBook("Учёба и конспекты", (bookId) => {
    const term = mk("Термин — определение своими словами.\nВойди внутрь (↳), чтобы добавить пример.", 480, 80, {
      icon: "star",
      color: "yellow",
    });
    const definition = mk("Определение — точная формулировка", 60, 60);
    const example = mk("Пример — где это применяется", 60, 200);
    term.child = {
      nodes: { [definition.id]: definition, [example.id]: example },
      edges: [{ from: definition.id, to: example.id }],
    };

    const notes = mk("Конспект — главные тезисы занятия.", 60, 360, { icon: "scroll", color: "green" });
    const questions = mk("Вопросы — что осталось непонятным?", 480, 360, { icon: "warn", color: "orange" });
    const topic = page(
      "Предмет / тема",
      "Запиши тему занятия. Свяжи термин «Термин» или «Конспект» через 🔗 — появятся метки (°).",
      60,
      80,
      [
        { term: "Термин", targetBookId: bookId, targetPath: [], targetNodeId: term.id },
        { term: "Конспект", targetBookId: bookId, targetPath: [], targetNodeId: notes.id },
      ],
      { icon: "bulb" },
    );

    const rootNodes = [topic, term, notes, questions];
    const edges: Edge[] = [
      { from: topic.id, to: term.id },
      { from: term.id, to: notes.id },
      { from: notes.id, to: questions.id },
      { from: topic.id, to: questions.id },
    ];
    return { rootNodes, edges };
  });
}

/** Создать стартовый раздел по идентификатору шаблона. */
export function buildStartTemplate(templateId: StartTemplateId): Book {
  switch (templateId) {
    case "daily":
      return dailyBook();
    case "diary":
      return diaryBook();
    case "project":
      return projectBook();
    case "study":
      return studyBook();
    case "writer_book":
      return writerBookTemplate();
    case "story":
      return storyBook();
    case "knowledge":
      return knowledgeBook();
    case "summary":
      return summaryBook();
    case "empty":
    default:
      return emptyBook();
  }
}

// ===== Писательские пресеты =====

export type WriterPresetId = "character" | "location" | "scene" | "plot-arc";

export interface WriterPresetMeta {
  id: WriterPresetId;
  name: string;
  icon: string;
  description: string;
}

export const WRITER_PRESETS: WriterPresetMeta[] = [
  {
    id: "character",
    name: "Персонаж",
    icon: "👤",
    description: "Внешность, мотивация, предыстория и связи героя.",
  },
  {
    id: "location",
    name: "Локация / Мир",
    icon: "🗺️",
    description: "Атмосфера, правила, ключевые места и обитатели.",
  },
  {
    id: "scene",
    name: "Глава / Сцена",
    icon: "🎬",
    description: "Цель сцены, конфликт, участники и черновик текста.",
  },
  {
    id: "plot-arc",
    name: "Сюжетная арка",
    icon: "📈",
    description: "Завязка, развитие, кульминация и развязка.",
  },
];

// ===== Заготовки (сниппеты) для вставки в текущий раздел =====

export type EverydaySnippetId = "shopping" | "repair" | "day_note";
export type SnippetId = WriterPresetId | EverydaySnippetId;
export type SnippetCategory = "writer" | "everyday";

export interface SnippetMeta {
  id: SnippetId;
  name: string;
  icon: string;
  description: string;
  category: SnippetCategory;
}

export const EVERYDAY_SNIPPETS: SnippetMeta[] = [
  {
    id: "shopping",
    name: "Список покупок",
    icon: "🛒",
    description: "Продукты, бытовое и бюджет одним списком.",
    category: "everyday",
  },
  {
    id: "repair",
    name: "План задачи / Ремонт",
    icon: "🛠️",
    description: "Задачи с подшагами, материалы, замеры и расходы.",
    category: "everyday",
  },
  {
    id: "day_note",
    name: "Запись дня",
    icon: "📝",
    description: "События дня, настроение и планы на завтра.",
    category: "everyday",
  },
];

export const SNIPPET_TEMPLATES: SnippetMeta[] = [
  ...WRITER_PRESETS.map((p): SnippetMeta => ({ ...p, category: "writer" })),
  ...EVERYDAY_SNIPPETS,
];

export const SNIPPETS = SNIPPET_TEMPLATES;

function characterPresetRaw(): RawGraph {
  const appearance = mk("Внешность и характер — как герой выглядит и ведёт себя?", 60, 80, {
    icon: "user",
    color: "blue",
  });
  const motivation = mk("Мотивация и цель — чего герой хочет и почему?", 480, 80, {
    icon: "target",
    color: "yellow",
  });
  const backstory = mk("Предыстория — что сформировало героя?", 60, 300, {
    icon: "scroll",
    color: "purple",
  });
  const relations = mk("Связи и конфликты — с кем связан и кому противостоит?", 480, 300, {
    icon: "swords",
    color: "red",
  });
  return {
    rootNodes: [appearance, motivation, backstory, relations],
    edges: [
      { from: appearance.id, to: motivation.id },
      { from: motivation.id, to: backstory.id },
      { from: backstory.id, to: relations.id },
      { from: motivation.id, to: relations.id },
    ],
  };
}

function locationPresetRaw(): RawGraph {
  const atmosphere = mk("Атмосфера и описание — как здесь пахнет, звучит и выглядит?", 60, 80, {
    icon: "diamond",
    color: "green",
  });
  const rules = mk("Правила и особенности — что здесь работает иначе?", 480, 80, {
    icon: "star",
    color: "yellow",
  });
  const places = mk("Ключевые места — куда стоит заглянуть?", 60, 300, {
    icon: "pin",
    color: "blue",
  });
  const inhabitants = mk("Кто здесь живёт — обитатели и их нравы?", 480, 300, {
    icon: "crown",
    color: "orange",
  });
  return {
    rootNodes: [atmosphere, rules, places, inhabitants],
    edges: [
      { from: atmosphere.id, to: rules.id },
      { from: rules.id, to: places.id },
      { from: places.id, to: inhabitants.id },
      { from: rules.id, to: inhabitants.id },
    ],
  };
}

function scenePresetRaw(bookId: string): RawGraph {
  const goal = mk("Цель сцены — что должно измениться к финалу?", 60, 80, {
    icon: "target",
    color: "blue",
  });
  const conflict = mk("Конфликт / Поворот — что ломает план?", 480, 80, {
    icon: "warn",
    color: "orange",
  });
  const participants = mk("Участники — кто здесь действует?", 60, 320, {
    icon: "crown",
    color: "purple",
  });
  const draft = page(
    "Черновик текста",
    "Пиши сцену здесь. Свяжи термин «Цель сцены» или «Конфликт» через 🔗 — появятся метки (°).",
    480,
    320,
    [
      { term: "Цель сцены", targetBookId: bookId, targetPath: [], targetNodeId: goal.id },
      { term: "Конфликт", targetBookId: bookId, targetPath: [], targetNodeId: conflict.id },
    ],
    { icon: "scroll", color: "green" },
  );
  return {
    rootNodes: [goal, conflict, participants, draft],
    edges: [
      { from: goal.id, to: conflict.id },
      { from: conflict.id, to: participants.id },
      { from: goal.id, to: draft.id },
      { from: participants.id, to: draft.id },
    ],
  };
}

function plotArcPresetRaw(): RawGraph {
  const setup = mk("Завязка — что нарушает привычный порядок?", 60, 80, {
    icon: "bulb",
    color: "blue",
  });
  const rising = mk("Развитие и препятствия — какие преграды встают на пути?", 480, 80, {
    icon: "swords",
    color: "yellow",
  });
  const climax = mk("Кульминация — главная точка выбора и напряжения.", 60, 300, {
    icon: "fire",
    color: "red",
  });
  const resolution = mk("Развязка — к чему приходит история?", 480, 300, {
    icon: "flag",
    color: "green",
  });
  return {
    rootNodes: [setup, rising, climax, resolution],
    edges: [
      { from: setup.id, to: rising.id },
      { from: rising.id, to: climax.id },
      { from: climax.id, to: resolution.id },
      { from: setup.id, to: climax.id },
    ],
  };
}

function shoppingSnippetRaw(bookId: string): RawGraph {
  const groceries = mk("Продукты — что купить на неделю?", 60, 80, {
    icon: "pin",
    color: "green",
  });
  const household = mk("Бытовое — мыло, губки, пакеты?", 480, 80, {
    icon: "target",
    color: "blue",
  });
  const budget = mk("Бюджет — примерная сумма покупок.", 60, 300, {
    icon: "star",
    color: "yellow",
  });
  const list = page(
    "Список покупок",
    "Составь список и отмечай купленное. Свяжи термин «Продукты» или «Бытовое» через 🔗 — появятся метки (°).",
    480,
    300,
    [
      { term: "Продукты", targetBookId: bookId, targetPath: [], targetNodeId: groceries.id },
      { term: "Бытовое", targetBookId: bookId, targetPath: [], targetNodeId: household.id },
    ],
    { icon: "scroll", color: "orange" },
  );
  return {
    rootNodes: [groceries, household, budget, list],
    edges: [
      { from: groceries.id, to: household.id },
      { from: household.id, to: budget.id },
      { from: budget.id, to: list.id },
      { from: groceries.id, to: budget.id },
    ],
  };
}

function repairSnippetRaw(bookId: string): RawGraph {
  const tasks = mk("Задачи — что нужно сделать?\nВойди внутрь (↳), чтобы разбить на этапы.", 60, 80, {
    icon: "pin",
    color: "green",
  });
  const stage1 = mk("Этап 1 — подготовка и демонтаж", 60, 60);
  const stage2 = mk("Этап 2 — основная работа", 60, 200);
  tasks.child = {
    nodes: { [stage1.id]: stage1, [stage2.id]: stage2 },
    edges: [{ from: stage1.id, to: stage2.id }],
  };

  const materials = mk("Материалы — что закупить?", 480, 80, {
    icon: "scroll",
    color: "blue",
  });
  const measurements = mk("Замеры — размеры и расчёты.", 60, 320, {
    icon: "star",
    color: "yellow",
  });
  const expenses = page(
    "Расходы и бюджет",
    "Считай бюджет: материалы + работы. Свяжи термин «Материалы» или «Замеры» через 🔗 — появятся метки (°).",
    480,
    320,
    [
      { term: "Материалы", targetBookId: bookId, targetPath: [], targetNodeId: materials.id },
      { term: "Замеры", targetBookId: bookId, targetPath: [], targetNodeId: measurements.id },
    ],
    { icon: "target", color: "orange" },
  );
  return {
    rootNodes: [tasks, materials, measurements, expenses],
    edges: [
      { from: tasks.id, to: materials.id },
      { from: materials.id, to: measurements.id },
      { from: measurements.id, to: expenses.id },
      { from: tasks.id, to: expenses.id },
    ],
  };
}

function dayNoteSnippetRaw(bookId: string): RawGraph {
  const events = mk("События дня — что произошло?", 60, 80, {
    icon: "bulb",
    color: "blue",
  });
  const mood = mk("Настроение — что я чувствую?", 480, 80, {
    icon: "heart",
    color: "purple",
  });
  const plans = mk("Планы на завтра", 60, 300, {
    icon: "flag",
    color: "green",
  });
  const note = page(
    "Запись дня",
    "Опиши день и свяжи термин «События» или «Настроение» через 🔗 — появятся метки (°).",
    480,
    300,
    [
      { term: "События", targetBookId: bookId, targetPath: [], targetNodeId: events.id },
      { term: "Настроение", targetBookId: bookId, targetPath: [], targetNodeId: mood.id },
    ],
    { icon: "sun", color: "yellow" },
  );
  return {
    rootNodes: [events, mood, plans, note],
    edges: [
      { from: events.id, to: mood.id },
      { from: mood.id, to: note.id },
      { from: events.id, to: plans.id },
      { from: plans.id, to: note.id },
    ],
  };
}

const SNIPPET_BUILDERS: Record<SnippetId, (bookId: string) => RawGraph> = {
  character: characterPresetRaw,
  location: locationPresetRaw,
  scene: scenePresetRaw,
  "plot-arc": plotArcPresetRaw,
  shopping: shoppingSnippetRaw,
  repair: repairSnippetRaw,
  day_note: dayNoteSnippetRaw,
};

function buildWriterPresetRaw(presetId: WriterPresetId, bookId: string): RawGraph {
  const builder = SNIPPET_BUILDERS[presetId] ?? characterPresetRaw;
  return builder(bookId);
}

/** Построить граф готовой заготовки (с номерами 1..N и связями). */
export function buildSnippetGraph(snippetId: SnippetId, bookId: string = genBookId()): Graph {
  const builder = SNIPPET_BUILDERS[snippetId] ?? characterPresetRaw;
  const raw = builder(bookId);
  const all = collectAllNodes(raw.rootNodes);
  for (let i = 0; i < all.length; i++) all[i].num = i + 1;
  const nodes: Record<string, Node> = {};
  for (const n of raw.rootNodes) nodes[n.id] = n;
  return { nodes, edges: raw.edges };
}

export const buildSnippet = buildSnippetGraph;

/** Построить граф писательского пресета (с номерами 1..N и связями). */
export function buildWriterPreset(presetId: WriterPresetId, bookId: string = genBookId()): Graph {
  return buildSnippetGraph(presetId, bookId);
}

export const buildWriterPresetGraph = buildWriterPreset;

/** Создать новый раздел (Book) из писательского пресета. */
export function buildWriterPresetBook(presetId: WriterPresetId, name?: string): Book {
  const meta = WRITER_PRESETS.find((p) => p.id === presetId) ?? WRITER_PRESETS[0];
  return makeBook(name || meta.name, (bookId) => buildWriterPresetRaw(presetId, bookId));
}

// ===== Комплексный шаблон «Книга / Сценарий» =====

export interface WriterBookSectionDef {
  name: string;
  presetId: WriterPresetId;
  icon: string;
  color: "blue" | "green" | "yellow" | "orange";
}

/** Разделы проекта «Книга / Сценарий» — каждый строится из готового пресета. */
export const WRITER_BOOK_SECTIONS: WriterBookSectionDef[] = [
  { name: "Персонажи", presetId: "character", icon: "user", color: "blue" },
  { name: "Локации и мир", presetId: "location", icon: "diamond", color: "green" },
  { name: "Сюжетная арка", presetId: "plot-arc", icon: "flag", color: "yellow" },
  { name: "Глава 1 / Сцена", presetId: "scene", icon: "target", color: "orange" },
];

/** Разделы (Book) для готового писательского проекта. */
export function buildWriterBookSections(): Book[] {
  return WRITER_BOOK_SECTIONS.map((section) => buildWriterPresetBook(section.presetId, section.name));
}

/**
 * Единая книга-шаблон «Книга / Сценарий»: корневые блоки-разделы с готовыми
 * вложенными графами соответствующих писательских пресетов.
 */
function writerBookTemplate(): Book {
  return makeBook("Книга / Сценарий", (bookId) => {
    const positions: Array<[number, number]> = [
      [60, 80],
      [480, 80],
      [60, 340],
      [480, 340],
    ];
    const rootNodes: Node[] = [];
    WRITER_BOOK_SECTIONS.forEach((section, idx) => {
      const pos = positions[idx % positions.length];
      const raw = buildWriterPresetRaw(section.presetId, bookId);
      const childNodes: Record<string, Node> = {};
      for (const n of raw.rootNodes) childNodes[n.id] = n;
      rootNodes.push(
        mk(section.name, pos[0], pos[1], {
          icon: section.icon,
          color: section.color,
          child: { nodes: childNodes, edges: raw.edges },
        }),
      );
    });
    const edges: Edge[] = [];
    if (rootNodes.length >= 4) {
      edges.push(
        { from: rootNodes[0].id, to: rootNodes[1].id },
        { from: rootNodes[1].id, to: rootNodes[2].id },
        { from: rootNodes[2].id, to: rootNodes[3].id },
        { from: rootNodes[0].id, to: rootNodes[2].id },
      );
    }
    return { rootNodes, edges };
  });
}
