import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findNodeInBook, traverseGraph } from "../src/domain/graph";
import {
  EVERYDAY_SNIPPETS,
  SNIPPET_TEMPLATES,
  START_TEMPLATES,
  WRITER_BOOK_SECTIONS,
  WRITER_PRESETS,
  buildSnippetGraph,
  buildStartTemplate,
  buildWriterBookSections,
  buildWriterPresetBook,
  buildWriterPresetGraph,
} from "../src/domain/templates";
import type { Book, Graph, Library, Node } from "../src/domain/types";
import type { IStorageAdapter } from "../src/storage/IStorageAdapter";
import { Store } from "../src/state/store";

function validateGraph(book: Book, graph: Graph): void {
  for (const e of graph.edges) {
    expect(e.from).not.toBe(e.to);
    expect(graph.nodes[e.from], `узел ${e.from} для ребра`).toBeTruthy();
    expect(graph.nodes[e.to], `узел ${e.to} для ребра`).toBeTruthy();
  }
  for (const n of Object.values(graph.nodes)) {
    if (n.child) validateGraph(book, n.child);
  }
}

function validateBook(book: Book, minNodes: number): Node[] {
  const all: Node[] = [];
  traverseGraph(book.root, (n) => all.push(n));
  const ids = new Set(all.map((n) => n.id));
  expect(ids.size).toBe(all.length);
  expect(all.length).toBeGreaterThanOrEqual(minNodes);

  const nums = all.map((n) => n.num).sort((a, b) => a - b);
  expect(nums).toEqual(all.map((_, i) => i + 1));
  expect(book.nextNum).toBe(all.length + 1);

  validateGraph(book, book.root);

  for (const n of all) {
    if (n.termMarks && n.termMarks.length > 0) {
      expect(n.type).toBe("page");
      for (const mark of n.termMarks) {
        expect(mark.term.length).toBeGreaterThan(0);
        expect(mark.targetBookId).toBe(book.id);
        const found = findNodeInBook(book, mark.targetNodeId);
        expect(found, `цель метки «${mark.term}»`).toBeTruthy();
      }
    }
  }
  return all;
}

function allText(all: Node[]): string {
  return all.map((n) => (n.pageTitle || "") + " " + (n.text || "")).join("\n");
}

describe("Общие стартовые шаблоны", () => {
  it("START_TEMPLATES содержит 4 стартовых проекта", () => {
    expect(START_TEMPLATES.map((t) => t.id)).toEqual(["empty", "writer_book", "diary", "novel"]);
    expect(START_TEMPLATES.map((t) => t.name)).toEqual([
      "Пустой лист",
      "Книга / Сценарий",
      "Личный дневник и заметки",
      "Роман",
    ]);
    for (const meta of START_TEMPLATES) {
      expect(meta.name.length).toBeGreaterThan(0);
      expect(meta.icon.length).toBeGreaterThan(0);
      expect(meta.description.length).toBeGreaterThan(0);
    }
  });

  for (const meta of START_TEMPLATES) {
    it(`шаблон «${meta.name}» (${meta.id}) валиден`, () => {
      const book = buildStartTemplate(meta.id);
      expect(book.id).toMatch(/^b/);
      expect(book.name.length).toBeGreaterThan(0);
      expect(book.status).toBe("progress");

      if (meta.id === "empty") {
        expect(Object.keys(book.root.nodes)).toHaveLength(0);
        expect(book.root.edges).toHaveLength(0);
        expect(book.nextNum).toBe(1);
        return;
      }

      const all = validateBook(book, 3);
      expect(all.some((n) => !!n.child && Object.keys(n.child.nodes).length > 0)).toBe(true);
      expect(all.some((n) => !!n.termMarks && n.termMarks.length > 0)).toBe(true);

      const hay = allText(all);
      if (meta.id === "daily") {
        expect(book.name).toBe("Повседневные дела и покупки");
        expect(hay).toContain("Дом");
        expect(hay).toContain("Покупки");
        expect(hay).toContain("Важные заметки");
      } else if (meta.id === "diary") {
        expect(book.name).toBe("Личный дневник и заметки");
        expect(hay).toContain("Настроение");
        expect(hay).toContain("Мысли");
      } else if (meta.id === "project") {
        expect(book.name).toBe("Ремонт, стройка или проект");
        expect(hay).toContain("Задачи");
        expect(hay).toContain("Материалы");
        expect(hay).toContain("Замеры");
        expect(hay).toContain("Расходы");
      } else if (meta.id === "study") {
        expect(book.name).toBe("Учёба и конспекты");
        expect(hay).toContain("Термин");
        expect(hay).toContain("Конспект");
        expect(hay).toContain("Вопросы");
      } else if (meta.id === "writer_book") {
        expect(book.name).toBe("Книга / Сценарий");
        expect(hay).toContain("Персонажи");
        expect(hay).toContain("Локации и мир");
        expect(hay).toContain("Сюжетная арка");
        expect(hay).toContain("Глава 1 / Сцена");
      } else if (meta.id === "novel") {
        expect(book.name).toBe("Роман");
        expect(hay).toContain("Логлайн и идея книги");
        expect(hay).toContain("Персонажи");
        expect(hay).toContain("Мир и локации");
        expect(hay).toContain("Сюжетная линия");
        expect(hay).toContain("Главы и сцены");
      }
    });
  }

  it("writer_book: 4 раздела с вложенными пресетами и непрерывной нумерацией", () => {
    const book = buildStartTemplate("writer_book");
    expect(book.name).toBe("Книга / Сценарий");

    const rootNodes = Object.values(book.root.nodes);
    expect(rootNodes).toHaveLength(4);
    expect(rootNodes.map((n) => n.text)).toEqual([
      "Персонажи",
      "Локации и мир",
      "Сюжетная арка",
      "Глава 1 / Сцена",
    ]);
    for (const section of rootNodes) {
      expect(section.child).toBeTruthy();
      const childNodes = Object.values(section.child?.nodes ?? {});
      expect(childNodes).toHaveLength(4);
      expect(section.child?.edges.length).toBeGreaterThanOrEqual(3);
    }

    const all = validateBook(book, 20);
    expect(all).toHaveLength(20);
    expect(book.nextNum).toBe(21);
    expect(all.map((n) => n.num).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 20 }, (_, i) => i + 1),
    );

    const sceneSection = rootNodes[3];
    const sceneDraft = Object.values(sceneSection.child?.nodes ?? {}).find(
      (n) => n.type === "page" && n.termMarks && n.termMarks.length > 0,
    );
    expect(sceneDraft).toBeTruthy();
    expect(sceneDraft?.termMarks?.map((m) => m.term)).toContain("Цель сцены");
    expect(sceneDraft?.termMarks?.map((m) => m.term)).toContain("Конфликт");
  });

  it("buildWriterBookSections создаёт 4 отдельных раздела из пресетов", () => {
    expect(WRITER_BOOK_SECTIONS.map((s) => s.name)).toEqual([
      "Персонажи",
      "Локации и мир",
      "Сюжетная арка",
      "Глава 1 / Сцена",
    ]);
    const sections = buildWriterBookSections();
    expect(sections).toHaveLength(4);
    expect(sections.map((b) => b.name)).toEqual([
      "Персонажи",
      "Локации и мир",
      "Сюжетная арка",
      "Глава 1 / Сцена",
    ]);
    const allIds = new Set<string>();
    for (const section of sections) {
      const nodes = validateBook(section, 4);
      expect(nodes).toHaveLength(4);
      expect(section.nextNum).toBe(5);
      for (const n of nodes) {
        expect(allIds.has(n.id)).toBe(false);
        allIds.add(n.id);
      }
    }
    const sceneSection = sections[3];
    const draft = Object.values(sceneSection.root.nodes).find(
      (n) => n.type === "page" && n.termMarks && n.termMarks.length > 0,
    );
    expect(draft).toBeTruthy();
    expect(draft?.termMarks?.length).toBeGreaterThanOrEqual(2);
    for (const mark of draft?.termMarks ?? []) {
      expect(mark.targetBookId).toBe(sceneSection.id);
      expect(sceneSection.root.nodes[mark.targetNodeId]).toBeTruthy();
    }
  });

  it("сохраняет обратную совместимость для legacy-идентификаторов", () => {
    const story = buildStartTemplate("story");
    expect(story.name).toBe("Сюжет книги");
    validateBook(story, 5);

    const knowledge = buildStartTemplate("knowledge");
    expect(knowledge.name).toBe("База знаний");
    validateBook(knowledge, 4);

    const summary = buildStartTemplate("summary");
    expect(summary.name).toBe("Конспект");
    validateBook(summary, 4);
  });
});

interface PresetNodeExpectation {
  label: string;
  color: string;
  icon: string;
  page?: boolean;
}

const PRESET_EXPECTATIONS: Record<string, PresetNodeExpectation[]> = {
  character: [
    { label: "Внешность и характер", color: "blue", icon: "user" },
    { label: "Мотивация и цель", color: "yellow", icon: "target" },
    { label: "Предыстория", color: "purple", icon: "scroll" },
    { label: "Связи и конфликты", color: "red", icon: "swords" },
  ],
  location: [
    { label: "Атмосфера и описание", color: "green", icon: "diamond" },
    { label: "Правила и особенности", color: "yellow", icon: "star" },
    { label: "Ключевые места", color: "blue", icon: "pin" },
    { label: "Кто здесь живёт", color: "orange", icon: "crown" },
  ],
  scene: [
    { label: "Цель сцены", color: "blue", icon: "target" },
    { label: "Конфликт / Поворот", color: "orange", icon: "warn" },
    { label: "Участники", color: "purple", icon: "crown" },
    { label: "Черновик текста", color: "green", icon: "scroll", page: true },
  ],
  "plot-arc": [
    { label: "Завязка", color: "blue", icon: "bulb" },
    { label: "Развитие и препятствия", color: "yellow", icon: "swords" },
    { label: "Кульминация", color: "red", icon: "fire" },
    { label: "Развязка", color: "green", icon: "flag" },
  ],
};

describe("Писательские пресеты", () => {
  it("WRITER_PRESETS экспортирует 4 пресета", () => {
    expect(WRITER_PRESETS.map((p) => p.id)).toEqual(["character", "location", "scene", "plot-arc"]);
    expect(WRITER_PRESETS.map((p) => p.name)).toEqual([
      "Персонаж",
      "Локация / Мир",
      "Глава / Сцена",
      "Сюжетная арка",
    ]);
  });

  for (const meta of WRITER_PRESETS) {
    it(`раздел из пресета «${meta.name}» содержит 4 узла с нужными цветами и иконками`, () => {
      const book = buildWriterPresetBook(meta.id);
      expect(book.name).toBe(meta.name);
      const all = validateBook(book, 4);
      expect(all).toHaveLength(4);

      const nodes = Object.values(book.root.nodes);
      expect(book.root.edges.length).toBeGreaterThanOrEqual(3);
      const expected = PRESET_EXPECTATIONS[meta.id];
      expect(expected).toHaveLength(4);

      for (let i = 0; i < expected.length; i++) {
        const node = nodes[i];
        const exp = expected[i];
        const title = (node.pageTitle || "") + " " + (node.text || "");
        expect(title, `узел ${i} пресета ${meta.id}`).toContain(exp.label);
        expect(node.color).toBe(exp.color);
        expect(node.icon).toBe(exp.icon);
        if (exp.page) expect(node.type).toBe("page");
      }

      if (meta.id === "scene") {
        const draft = nodes[3];
        expect(draft.termMarks && draft.termMarks.length).toBeGreaterThanOrEqual(2);
        expect(draft.termMarks?.map((m) => m.term)).toContain("Цель сцены");
        expect(draft.termMarks?.map((m) => m.term)).toContain("Конфликт");
      }
    });

    it(`buildWriterPresetGraph: «${meta.id}» — уникальные id, номера 1..4 и валидные рёбра`, () => {
      const graph = buildWriterPresetGraph(meta.id, "b-check");
      const nodes = Object.values(graph.nodes);
      expect(nodes).toHaveLength(4);
      expect(new Set(nodes.map((n) => n.id)).size).toBe(4);
      expect(nodes.map((n) => n.num).sort((a, b) => a - b)).toEqual([1, 2, 3, 4]);
      expect(graph.edges.length).toBeGreaterThanOrEqual(3);
      const fakeBook: Book = {
        id: "b-check",
        name: "Проверка",
        root: graph,
        nextNum: 5,
        status: "progress",
        pinnedEmojis: [],
      };
      validateGraph(fakeBook, graph);
      if (meta.id === "scene") {
        const marks = nodes.flatMap((n) => n.termMarks || []);
        expect(marks.length).toBeGreaterThanOrEqual(2);
        for (const m of marks) {
          expect(m.targetBookId).toBe("b-check");
          expect(graph.nodes[m.targetNodeId]).toBeTruthy();
        }
      }
      const second = buildWriterPresetGraph(meta.id, "b-check");
      const firstIds = new Set(Object.keys(graph.nodes));
      expect(Object.keys(second.nodes).some((id) => firstIds.has(id))).toBe(false);
    });
  }
});

describe("Библиотека заготовок (сниппетов)", () => {
  it("SNIPPET_TEMPLATES содержит 4 писательских и 3 повседневных заготовки", () => {
    expect(SNIPPET_TEMPLATES).toHaveLength(7);
    expect(SNIPPET_TEMPLATES.filter((s) => s.category === "writer").map((s) => s.name)).toEqual([
      "Персонаж",
      "Локация / Мир",
      "Глава / Сцена",
      "Сюжетная арка",
    ]);
    expect(EVERYDAY_SNIPPETS.map((s) => s.name)).toEqual([
      "Список покупок",
      "План задачи / Ремонт",
      "Запись дня",
    ]);
    expect(SNIPPET_TEMPLATES.filter((s) => s.category === "everyday")).toHaveLength(3);
  });

  for (const meta of SNIPPET_TEMPLATES) {
    it(`buildSnippetGraph: «${meta.name}» (${meta.id}) — валидный граф с номерами 1..N`, () => {
      const graph = buildSnippetGraph(meta.id, "b-snippet");
      const rootNodes = Object.values(graph.nodes);
      expect(rootNodes.length).toBeGreaterThanOrEqual(3);
      expect(new Set(rootNodes.map((n) => n.id)).size).toBe(rootNodes.length);

      const all: Node[] = [];
      traverseGraph(graph, (n) => all.push(n));
      expect(all.map((n) => n.num).sort((a, b) => a - b)).toEqual(
        all.map((_, i) => i + 1),
      );

      const fakeBook: Book = {
        id: "b-snippet",
        name: "Проверка",
        root: graph,
        nextNum: all.length + 1,
        status: "progress",
        pinnedEmojis: [],
      };
      validateGraph(fakeBook, graph);
      for (const n of all) {
        for (const mark of n.termMarks || []) {
          expect(mark.targetBookId).toBe("b-snippet");
          expect(findNodeInBook(fakeBook, mark.targetNodeId)).toBeTruthy();
        }
      }
    });
  }

  it("повседневные заготовки содержат ожидаемые блоки", () => {
    const shopping = buildSnippetGraph("shopping", "b1");
    const shoppingText = Object.values(shopping.nodes)
      .map((n) => (n.pageTitle || "") + " " + n.text)
      .join("\n");
    expect(shoppingText).toContain("Продукты");
    expect(shoppingText).toContain("Бытовое");
    expect(shoppingText).toContain("Бюджет");
    expect(shoppingText).toContain("Список покупок");
    expect(Object.values(shopping.nodes).some((n) => (n.termMarks?.length ?? 0) > 0)).toBe(true);

    const repair = buildSnippetGraph("repair", "b1");
    expect(
      Object.values(repair.nodes).some((n) => !!n.child && Object.keys(n.child.nodes).length > 0),
    ).toBe(true);
    expect(
      Object.values(repair.nodes)
        .map((n) => (n.pageTitle || "") + " " + n.text)
        .join("\n"),
    ).toContain("Материалы");

    const day = buildSnippetGraph("day_note", "b1");
    expect(
      Object.values(day.nodes).some((n) => n.type === "page" && (n.termMarks?.length ?? 0) > 0),
    ).toBe(true);
  });
});

function rootRectsOverlap(a: Node, b: Node): boolean {
  const aw = a.w || 240;
  const ah = a.h || 56;
  const bw = b.w || 240;
  const bh = b.h || 56;
  return !(a.x + aw <= b.x || b.x + bw <= a.x || a.y + ah <= b.y || b.y + bh <= a.y);
}

function expectNoRootOverlap(graph: Graph): void {
  const nodes = Object.values(graph.nodes);
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      expect(
        rootRectsOverlap(nodes[i], nodes[j]),
        `наложение блоков «${nodes[i].text}» и «${nodes[j].text}»`,
      ).toBe(false);
    }
  }
}

function makeLibrary(): Library {
  const book: Book = {
    id: "b1",
    name: "Раздел",
    status: "progress",
    nextNum: 2,
    pinnedEmojis: [],
    root: {
      nodes: {
        n1: { id: "n1", num: 1, text: "Исходный", x: 0, y: 0, w: 240, h: 56, child: { nodes: {}, edges: [] } },
      },
      edges: [],
    },
  };
  return {
    version: 194,
    currentBookId: "b1",
    books: { b1: book },
    archive: [],
    currentPath: [],
    recentBlocks: [],
    lastEdited: null,
  };
}

class MemoryAdapter implements IStorageAdapter {
  lib: Library = makeLibrary();
  async init(): Promise<void> {}
  async loadLibrary(): Promise<Library> {
    return this.lib;
  }
  async reload(): Promise<Library> {
    return this.lib;
  }
  async saveLibrary(): Promise<void> {}
  async saveNode(): Promise<void> {}
  async deleteNode(): Promise<void> {}
  async search() {
    return [];
  }
  async exportBook(): Promise<string> {
    return "";
  }
  async importBook(): Promise<Book> {
    throw new Error("не используется");
  }
}

function installWindow(): void {
  vi.stubGlobal("window", {
    localStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
  });
}

describe("Store — интеграция писательских пресетов", () => {
  beforeEach(() => {
    installWindow();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('applyTemplate("writer_book") создаёт проект из 4 разделов и открывает первый', async () => {
    const store = new Store();
    await store.init(new MemoryAdapter());
    const primary = store.applyTemplate("writer_book");

    const books = Object.values(store.library.books);
    expect(books).toHaveLength(4);
    expect(books.map((b) => b.name)).toEqual([
      "Персонажи",
      "Локации и мир",
      "Сюжетная арка",
      "Глава 1 / Сцена",
    ]);
    expect(primary.name).toBe("Персонажи");
    expect(store.library.currentBookId).toBe(primary.id);
    expect(store.currentBook()?.name).toBe("Персонажи");
    expect(store.path).toEqual([]);
    expect(store.library.archive).toEqual([]);
    expect(store.library.recentBlocks).toEqual([]);

    for (const b of books) {
      const nodes = validateBook(b, 4);
      expect(nodes).toHaveLength(4);
      expect(b.nextNum).toBe(5);
    }
    expect(store.library.books[primary.id]).toBe(primary);
  });

  it("applySnippetToCurrentGraph вставляет все заготовки в непустой холст без наложения", async () => {
    const store = new Store();
    await store.init(new MemoryAdapter());
    const book = store.currentBook();
    expect(book).toBeTruthy();
    if (!book) return;
    const existing = book.root.nodes.n1;
    const originalX = existing.x;
    const originalY = existing.y;
    let expectedNodes = 1;

    for (const meta of SNIPPET_TEMPLATES) {
      const sample = buildSnippetGraph(meta.id, book.id);
      let snippetCount = 0;
      traverseGraph(sample, () => {
        snippetCount++;
      });
      expectedNodes += snippetCount;

      store.applySnippetToCurrentGraph(meta.id);
      const graph = store.currentGraph();
      expectNoRootOverlap(graph);

      const all = validateBook(book, expectedNodes);
      expect(all).toHaveLength(expectedNodes);
      expect(book.nextNum).toBe(expectedNodes + 1);
    }

    expect(existing.x).toBe(originalX);
    expect(existing.y).toBe(originalY);

    const sceneMarks = Object.values(store.currentGraph().nodes)
      .filter((n) => n.termMarks && n.termMarks.length > 0)
      .flatMap((n) => n.termMarks ?? []);
    expect(sceneMarks.length).toBeGreaterThanOrEqual(2);
    for (const mark of sceneMarks) {
      expect(mark.targetBookId).toBe("b1");
      expect(store.currentGraph().nodes[mark.targetNodeId]).toBeTruthy();
    }
  });

  it("createBookFromPreset создаёт новый раздел, переключается на него и сохраняет nextNum", async () => {
    const store = new Store();
    await store.init(new MemoryAdapter());
    const book = store.createBookFromPreset("scene", "Глава 1");
    expect(book.name).toBe("Глава 1");
    expect(Object.keys(store.library.books)).toHaveLength(2);
    expect(store.library.currentBookId).toBe(book.id);
    expect(store.path).toEqual([]);
    expect(Object.keys(book.root.nodes)).toHaveLength(4);
    expect(book.nextNum).toBe(5);
    validateBook(book, 4);
  });

  it("applyPresetToCurrentGraph наполняет пустой вложенный граф и держит сквозную нумерацию", async () => {
    const store = new Store();
    await store.init(new MemoryAdapter());
    store.navigateTo(["n1"]);
    expect(Object.keys(store.currentGraph().nodes)).toHaveLength(0);

    store.applyPresetToCurrentGraph("scene");
    const nested = store.currentGraph();
    expect(Object.keys(nested.nodes)).toHaveLength(4);
    const book = store.currentBook();
    expect(book).toBeTruthy();
    if (!book) return;

    const allValid = validateBook(book, 5);
    expect(allValid).toHaveLength(5);
    expect(book?.nextNum).toBe(6);

    const marks = Object.values(nested.nodes).flatMap((n) => n.termMarks || []);
    expect(marks.length).toBeGreaterThanOrEqual(2);
    for (const m of marks) {
      expect(m.targetBookId).toBe("b1");
      expect(nested.nodes[m.targetNodeId]).toBeTruthy();
    }

    store.applyPresetToCurrentGraph("character");
    expect(Object.keys(store.currentGraph().nodes)).toHaveLength(8);
    const allAfter = validateBook(book, 9);
    expect(allAfter).toHaveLength(9);
    expect(book.nextNum).toBe(10);
  });
});
