// Стартовые шаблоны первого запуска (пункт 8 дорожной карты).
// Каждый шаблон создаёт готовый раздел с 3–5 связанными блоками,
// включая хотя бы один вложенный уровень (↳) и пример метки-термина (°).
// Тексты берутся из активной локали (src/i18n), поэтому шаблоны и заготовки
// генерируются на выбранном языке.

import { t } from "../i18n";
import type { TranslationKey } from "../i18n";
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

function startMeta(
  id: StartTemplateId,
  icon: string,
  nameKey: TranslationKey,
  descKey: TranslationKey,
): StartTemplateMeta {
  return {
    id,
    icon,
    get name(): string {
      return t(nameKey);
    },
    get description(): string {
      return t(descKey);
    },
  };
}

export const START_TEMPLATES: StartTemplateMeta[] = [
  startMeta("empty", "🌱", "tpl.start.empty.name", "tpl.start.empty.description"),
  startMeta("writer_book", "📚", "tpl.start.writer_book.name", "tpl.start.writer_book.description"),
  startMeta("diary", "📔", "tpl.start.diary.name", "tpl.start.diary.description"),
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
    name: t("tpl.empty.sectionName"),
    root: { nodes: {}, edges: [] },
    nextNum: 1,
    status: "progress",
    pinnedEmojis: [],
  };
}

function storyBook(): Book {
  return makeBook(t("tpl.story.bookName"), (bookId) => {
    const termHero = t("tpl.story.term.hero");
    const termConflict = t("tpl.story.term.conflict");
    const hero = mk(t("tpl.story.hero"), 80, 100, {
      icon: "crown",
      color: "blue",
    });
    const motive = mk(t("tpl.story.motive"), 60, 60);
    const flaw = mk(t("tpl.story.flaw"), 60, 200);
    hero.child = { nodes: { [motive.id]: motive, [flaw.id]: flaw }, edges: [{ from: motive.id, to: flaw.id }] };

    const antagonist = mk(t("tpl.story.antagonist"), 480, 100, { icon: "skull", color: "red" });
    const conflict = mk(t("tpl.story.conflict"), 480, 280, { icon: "swords", color: "orange" });
    const resolution = mk(t("tpl.story.resolution"), 80, 280, { icon: "flag", color: "green" });
    const notes = page(
      t("tpl.story.notesTitle"),
      t("tpl.story.notesText"),
      480,
      460,
      [
        { term: termHero, targetBookId: bookId, targetPath: [], targetNodeId: hero.id },
        { term: termConflict, targetBookId: bookId, targetPath: [], targetNodeId: conflict.id },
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
  return makeBook(t("tpl.knowledge.bookName"), (bookId) => {
    const termC1 = t("tpl.knowledge.term.c1");
    const termC2 = t("tpl.knowledge.term.c2");
    const c1 = mk(t("tpl.knowledge.c1"), 60, 320, { icon: "diamond", color: "green" });
    const def = mk(t("tpl.knowledge.def"), 60, 60);
    const example = mk(t("tpl.knowledge.example"), 60, 200);
    c1.child = { nodes: { [def.id]: def, [example.id]: example }, edges: [{ from: def.id, to: example.id }] };

    const c2 = mk(t("tpl.knowledge.c2"), 480, 320, { icon: "diamond", color: "green" });
    const c3 = mk(t("tpl.knowledge.c3"), 480, 80, { icon: "diamond", color: "green" });
    const topic = page(
      t("tpl.knowledge.topicTitle"),
      t("tpl.knowledge.topicText"),
      60,
      80,
      [
        { term: termC1, targetBookId: bookId, targetPath: [], targetNodeId: c1.id },
        { term: termC2, targetBookId: bookId, targetPath: [], targetNodeId: c2.id },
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
  return makeBook(t("tpl.summary.bookName"), (bookId) => {
    const termT1 = t("tpl.summary.term.t1");
    const termT2 = t("tpl.summary.term.t2");
    const t1 = mk(t("tpl.summary.t1"), 60, 320, { icon: "star", color: "yellow" });
    const quote = mk(t("tpl.summary.quote"), 60, 60);
    const example = mk(t("tpl.summary.example"), 60, 200);
    t1.child = { nodes: { [quote.id]: quote, [example.id]: example }, edges: [{ from: quote.id, to: example.id }] };

    const t2 = mk(t("tpl.summary.t2"), 480, 320, { icon: "star", color: "yellow" });
    const q = mk(t("tpl.summary.questions"), 480, 80, { icon: "warn", color: "orange" });
    const topic = page(
      t("tpl.summary.topicTitle"),
      t("tpl.summary.topicText"),
      60,
      80,
      [
        { term: termT1, targetBookId: bookId, targetPath: [], targetNodeId: t1.id },
        { term: termT2, targetBookId: bookId, targetPath: [], targetNodeId: t2.id },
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
  return makeBook(t("tpl.daily.bookName"), (bookId) => {
    const termHome = t("tpl.daily.term.home");
    const termShopping = t("tpl.daily.term.shopping");
    const termUrgent = t("tpl.daily.term.urgent");
    const home = mk(t("tpl.daily.home"), 60, 80, {
      icon: "pin",
      color: "green",
    });
    const clean = mk(t("tpl.daily.clean"), 60, 60);
    const laundry = mk(t("tpl.daily.laundry"), 60, 200);
    home.child = { nodes: { [clean.id]: clean, [laundry.id]: laundry }, edges: [{ from: clean.id, to: laundry.id }] };

    const shopping = mk(t("tpl.daily.shopping"), 480, 80, {
      icon: "target",
      color: "blue",
    });
    const products = mk(t("tpl.daily.products"), 60, 60);
    const household = mk(t("tpl.daily.household"), 60, 200);
    shopping.child = {
      nodes: { [products.id]: products, [household.id]: household },
      edges: [{ from: products.id, to: household.id }],
    };

    const urgent = mk(t("tpl.daily.urgent"), 60, 360, { icon: "warn", color: "orange" });
    const notes = page(
      t("tpl.daily.notesTitle"),
      t("tpl.daily.notesText"),
      480,
      360,
      [
        { term: termHome, targetBookId: bookId, targetPath: [], targetNodeId: home.id },
        { term: termShopping, targetBookId: bookId, targetPath: [], targetNodeId: shopping.id },
        { term: termUrgent, targetBookId: bookId, targetPath: [], targetNodeId: urgent.id },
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
  return makeBook(t("tpl.diary.bookName"), (bookId) => {
    const termMood = t("tpl.diary.term.mood");
    const termThoughts = t("tpl.diary.term.thoughts");
    const mood = mk(t("tpl.diary.mood"), 480, 80, {
      icon: "heart",
      color: "purple",
    });
    const joy = mk(t("tpl.diary.joy"), 60, 60);
    const worry = mk(t("tpl.diary.worry"), 60, 200);
    mood.child = { nodes: { [joy.id]: joy, [worry.id]: worry }, edges: [{ from: joy.id, to: worry.id }] };

    const thoughts = mk(t("tpl.diary.thoughts"), 60, 360, { icon: "bulb", color: "blue" });
    const plans = mk(t("tpl.diary.plans"), 480, 360, { icon: "flag", color: "green" });
    const today = page(
      t("tpl.diary.todayTitle"),
      t("tpl.diary.todayText"),
      60,
      80,
      [
        { term: termMood, targetBookId: bookId, targetPath: [], targetNodeId: mood.id },
        { term: termThoughts, targetBookId: bookId, targetPath: [], targetNodeId: thoughts.id },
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
  return makeBook(t("tpl.project.bookName"), (bookId) => {
    const termMaterials = t("tpl.project.term.materials");
    const termMeasurements = t("tpl.project.term.measurements");
    const tasks = mk(t("tpl.project.tasks"), 60, 80, {
      icon: "pin",
      color: "green",
    });
    const stage1 = mk(t("tpl.project.stage1"), 60, 60);
    const stage2 = mk(t("tpl.project.stage2"), 60, 200);
    tasks.child = {
      nodes: { [stage1.id]: stage1, [stage2.id]: stage2 },
      edges: [{ from: stage1.id, to: stage2.id }],
    };

    const materials = mk(t("tpl.project.materials"), 480, 80, {
      icon: "scroll",
      color: "blue",
    });
    const mat1 = mk(t("tpl.project.mat1"), 60, 60);
    const mat2 = mk(t("tpl.project.mat2"), 60, 200);
    materials.child = {
      nodes: { [mat1.id]: mat1, [mat2.id]: mat2 },
      edges: [{ from: mat1.id, to: mat2.id }],
    };

    const measurements = mk(t("tpl.project.measurements"), 60, 360, { icon: "star", color: "yellow" });
    const expenses = page(
      t("tpl.project.expensesTitle"),
      t("tpl.project.expensesText"),
      480,
      360,
      [
        { term: termMaterials, targetBookId: bookId, targetPath: [], targetNodeId: materials.id },
        { term: termMeasurements, targetBookId: bookId, targetPath: [], targetNodeId: measurements.id },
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
  return makeBook(t("tpl.study.bookName"), (bookId) => {
    const termTerm = t("tpl.study.term.term");
    const termNotes = t("tpl.study.term.notes");
    const term = mk(t("tpl.study.term"), 480, 80, {
      icon: "star",
      color: "yellow",
    });
    const definition = mk(t("tpl.study.definition"), 60, 60);
    const example = mk(t("tpl.study.example"), 60, 200);
    term.child = {
      nodes: { [definition.id]: definition, [example.id]: example },
      edges: [{ from: definition.id, to: example.id }],
    };

    const notes = mk(t("tpl.study.notes"), 60, 360, { icon: "scroll", color: "green" });
    const questions = mk(t("tpl.study.questions"), 480, 360, { icon: "warn", color: "orange" });
    const topic = page(
      t("tpl.study.topicTitle"),
      t("tpl.study.topicText"),
      60,
      80,
      [
        { term: termTerm, targetBookId: bookId, targetPath: [], targetNodeId: term.id },
        { term: termNotes, targetBookId: bookId, targetPath: [], targetNodeId: notes.id },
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
    icon: "👤",
    get name(): string {
      return t("preset.character.name");
    },
    get description(): string {
      return t("preset.character.description");
    },
  },
  {
    id: "location",
    icon: "🗺️",
    get name(): string {
      return t("preset.location.name");
    },
    get description(): string {
      return t("preset.location.description");
    },
  },
  {
    id: "scene",
    icon: "🎬",
    get name(): string {
      return t("preset.scene.name");
    },
    get description(): string {
      return t("preset.scene.description");
    },
  },
  {
    id: "plot-arc",
    icon: "📈",
    get name(): string {
      return t("preset.plot_arc.name");
    },
    get description(): string {
      return t("preset.plot_arc.description");
    },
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
    icon: "🛒",
    category: "everyday",
    get name(): string {
      return t("snippet.shopping.name");
    },
    get description(): string {
      return t("snippet.shopping.description");
    },
  },
  {
    id: "repair",
    icon: "🛠️",
    category: "everyday",
    get name(): string {
      return t("snippet.repair.name");
    },
    get description(): string {
      return t("snippet.repair.description");
    },
  },
  {
    id: "day_note",
    icon: "📝",
    category: "everyday",
    get name(): string {
      return t("snippet.day_note.name");
    },
    get description(): string {
      return t("snippet.day_note.description");
    },
  },
];

export const SNIPPET_TEMPLATES: SnippetMeta[] = [
  ...WRITER_PRESETS.map(
    (p): SnippetMeta => ({
      id: p.id,
      icon: p.icon,
      category: "writer",
      get name(): string {
        return p.name;
      },
      get description(): string {
        return p.description;
      },
    }),
  ),
  ...EVERYDAY_SNIPPETS,
];

export const SNIPPETS = SNIPPET_TEMPLATES;

function characterPresetRaw(): RawGraph {
  const appearance = mk(t("preset.character.appearance"), 60, 80, {
    icon: "user",
    color: "blue",
  });
  const motivation = mk(t("preset.character.motivation"), 480, 80, {
    icon: "target",
    color: "yellow",
  });
  const backstory = mk(t("preset.character.backstory"), 60, 300, {
    icon: "scroll",
    color: "purple",
  });
  const relations = mk(t("preset.character.relations"), 480, 300, {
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
  const atmosphere = mk(t("preset.location.atmosphere"), 60, 80, {
    icon: "diamond",
    color: "green",
  });
  const rules = mk(t("preset.location.rules"), 480, 80, {
    icon: "star",
    color: "yellow",
  });
  const places = mk(t("preset.location.places"), 60, 300, {
    icon: "pin",
    color: "blue",
  });
  const inhabitants = mk(t("preset.location.inhabitants"), 480, 300, {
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
  const termGoal = t("preset.scene.term.goal");
  const termConflict = t("preset.scene.term.conflict");
  const goal = mk(t("preset.scene.goal"), 60, 80, {
    icon: "target",
    color: "blue",
  });
  const conflict = mk(t("preset.scene.conflict"), 480, 80, {
    icon: "warn",
    color: "orange",
  });
  const participants = mk(t("preset.scene.participants"), 60, 320, {
    icon: "crown",
    color: "purple",
  });
  const draft = page(
    t("preset.scene.draftTitle"),
    t("preset.scene.draftText"),
    480,
    320,
    [
      { term: termGoal, targetBookId: bookId, targetPath: [], targetNodeId: goal.id },
      { term: termConflict, targetBookId: bookId, targetPath: [], targetNodeId: conflict.id },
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
  const setup = mk(t("preset.plot_arc.setup"), 60, 80, {
    icon: "bulb",
    color: "blue",
  });
  const rising = mk(t("preset.plot_arc.rising"), 480, 80, {
    icon: "swords",
    color: "yellow",
  });
  const climax = mk(t("preset.plot_arc.climax"), 60, 300, {
    icon: "fire",
    color: "red",
  });
  const resolution = mk(t("preset.plot_arc.resolution"), 480, 300, {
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
  const termGroceries = t("snippet.shopping.term.groceries");
  const termHousehold = t("snippet.shopping.term.household");
  const groceries = mk(t("snippet.shopping.groceries"), 60, 80, {
    icon: "pin",
    color: "green",
  });
  const household = mk(t("snippet.shopping.household"), 480, 80, {
    icon: "target",
    color: "blue",
  });
  const budget = mk(t("snippet.shopping.budget"), 60, 300, {
    icon: "star",
    color: "yellow",
  });
  const list = page(
    t("snippet.shopping.listTitle"),
    t("snippet.shopping.listText"),
    480,
    300,
    [
      { term: termGroceries, targetBookId: bookId, targetPath: [], targetNodeId: groceries.id },
      { term: termHousehold, targetBookId: bookId, targetPath: [], targetNodeId: household.id },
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
  const termMaterials = t("tpl.project.term.materials");
  const termMeasurements = t("tpl.project.term.measurements");
  const tasks = mk(t("tpl.project.tasks"), 60, 80, {
    icon: "pin",
    color: "green",
  });
  const stage1 = mk(t("tpl.project.stage1"), 60, 60);
  const stage2 = mk(t("snippet.repair.stage2"), 60, 200);
  tasks.child = {
    nodes: { [stage1.id]: stage1, [stage2.id]: stage2 },
    edges: [{ from: stage1.id, to: stage2.id }],
  };

  const materials = mk(t("snippet.repair.materials"), 480, 80, {
    icon: "scroll",
    color: "blue",
  });
  const measurements = mk(t("snippet.repair.measurements"), 60, 320, {
    icon: "star",
    color: "yellow",
  });
  const expenses = page(
    t("snippet.repair.expensesTitle"),
    t("snippet.repair.expensesText"),
    480,
    320,
    [
      { term: termMaterials, targetBookId: bookId, targetPath: [], targetNodeId: materials.id },
      { term: termMeasurements, targetBookId: bookId, targetPath: [], targetNodeId: measurements.id },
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
  const termEvents = t("snippet.day_note.term.events");
  const termMood = t("snippet.day_note.term.mood");
  const events = mk(t("snippet.day_note.events"), 60, 80, {
    icon: "bulb",
    color: "blue",
  });
  const mood = mk(t("snippet.day_note.mood"), 480, 80, {
    icon: "heart",
    color: "purple",
  });
  const plans = mk(t("snippet.day_note.plans"), 60, 300, {
    icon: "flag",
    color: "green",
  });
  const note = page(
    t("snippet.day_note.noteTitle"),
    t("snippet.day_note.noteText"),
    480,
    300,
    [
      { term: termEvents, targetBookId: bookId, targetPath: [], targetNodeId: events.id },
      { term: termMood, targetBookId: bookId, targetPath: [], targetNodeId: mood.id },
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

function sectionDef(
  presetId: WriterPresetId,
  nameKey: TranslationKey,
  icon: string,
  color: WriterBookSectionDef["color"],
): WriterBookSectionDef {
  return {
    presetId,
    icon,
    color,
    get name(): string {
      return t(nameKey);
    },
  };
}

/** Разделы проекта «Книга / Сценарий» — каждый строится из готового пресета. */
export const WRITER_BOOK_SECTIONS: WriterBookSectionDef[] = [
  sectionDef("character", "writer.section.characters", "user", "blue"),
  sectionDef("location", "writer.section.locations", "diamond", "green"),
  sectionDef("plot-arc", "writer.section.plotArc", "flag", "yellow"),
  sectionDef("scene", "writer.section.scene", "target", "orange"),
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
  return makeBook(t("tpl.start.writer_book.name"), (bookId) => {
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
