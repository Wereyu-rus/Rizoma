import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findNodeInBook, resolveGraphByPath, traverseGraph } from "../src/domain/graph";
import { buildNovelBook } from "../src/domain/novelTemplate";
import type { Book, Graph, Library, Node } from "../src/domain/types";
import { setLocale } from "../src/i18n";
import { Store } from "../src/state/store";
import type { IStorageAdapter } from "../src/storage/IStorageAdapter";

const CYRILLIC = /[А-Яа-яЁё]/;

function maxDepth(graph: Graph): number {
  let depth = 0;
  for (const node of Object.values(graph.nodes)) {
    const own = node.child ? 1 + maxDepth(node.child) : 1;
    if (own > depth) depth = own;
  }
  return depth;
}

function checkEdges(graph: Graph): void {
  for (const edge of graph.edges) {
    expect(edge.from).not.toBe(edge.to);
    expect(graph.nodes[edge.from]).toBeTruthy();
    expect(graph.nodes[edge.to]).toBeTruthy();
  }
  for (const node of Object.values(graph.nodes)) {
    if (node.child) checkEdges(node.child);
  }
}

function rectsOverlap(a: Node, b: Node): boolean {
  const aw = a.w || 240;
  const ah = a.h || 56;
  const bw = b.w || 240;
  const bh = b.h || 56;
  return !(a.x + aw <= b.x || b.x + bw <= a.x || a.y + ah <= b.y || b.y + bh <= a.y);
}

function expectNoOverlap(graph: Graph): void {
  const nodes = Object.values(graph.nodes);
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      expect(
        rectsOverlap(nodes[i], nodes[j]),
        `наложение блоков «${nodes[i].text}» и «${nodes[j].text}»`,
      ).toBe(false);
    }
  }
  for (const node of nodes) {
    if (node.child) expectNoOverlap(node.child);
  }
}

function collectBookText(book: Book): string {
  const parts: string[] = [book.name];
  const walk = (graph: Graph): void => {
    for (const node of Object.values(graph.nodes)) {
      parts.push(node.text || "", node.pageTitle || "");
      for (const mark of node.termMarks || []) parts.push(mark.term);
      if (node.child) walk(node.child);
    }
  };
  walk(book.root);
  return parts.join("\n");
}

/** Число визуальных строк карточки при переносе по словам на ширине `width`. */
function wrappedLines(text: string, width = 26): number {
  let total = 0;
  for (const paragraph of text.split("\n")) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      total += 1;
      continue;
    }
    let lineLen = 0;
    for (const word of words) {
      if (lineLen === 0) lineLen = word.length;
      else if (lineLen + 1 + word.length <= width) lineLen += 1 + word.length;
      else {
        total += 1;
        lineLen = word.length;
      }
    }
    total += 1;
  }
  return total;
}

function validateNovel(book: Book): Node[] {
  const all: Node[] = [];
  traverseGraph(book.root, (node) => all.push(node));
  expect(all.length).toBeGreaterThan(30);
  expect(new Set(all.map((node) => node.id)).size).toBe(all.length);

  const nums = all.map((node) => node.num).sort((a, b) => a - b);
  expect(nums).toEqual(all.map((_, i) => i + 1));
  expect(book.nextNum).toBe(all.length + 1);
  expect(maxDepth(book.root)).toBeGreaterThanOrEqual(4);

  checkEdges(book.root);
  expectNoOverlap(book.root);

  for (const node of all) {
    if (node.type !== "page") {
      expect(wrappedLines(node.text || ""), `лимит строк «${node.text}»`).toBeLessThanOrEqual(8);
    }
    if (!node.termMarks || node.termMarks.length === 0) continue;
    expect(node.type).toBe("page");
    for (const mark of node.termMarks) {
      expect(mark.term.length).toBeGreaterThan(0);
      expect(mark.targetBookId).toBe(book.id);
      const found = findNodeInBook(book, mark.targetNodeId);
      expect(found, `цель метки «${mark.term}»`).toBeTruthy();
      expect(mark.targetPath).toEqual(found?.path ?? null);
      const targetGraph = resolveGraphByPath(book, mark.targetPath);
      expect(targetGraph.nodes[mark.targetNodeId]).toBeTruthy();
      expect(node.text.includes(mark.term), `термин «${mark.term}» в тексте заметки`).toBe(true);
    }
  }

  const rootNodes = Object.values(book.root.nodes);
  expect(rootNodes).toHaveLength(5);
  const logline = rootNodes.find((node) => node.type === "page");
  expect(logline).toBeTruthy();
  expect(logline?.pageTitle).toBe(book.name === "Novel" ? "Logline and book idea" : "Логлайн и идея книги");
  expect(logline?.child).toBeFalsy();
  expect(logline?.termMarks).toHaveLength(3);
  expect(book.root.edges).toHaveLength(4);
  for (const edge of book.root.edges) {
    expect(edge.from).toBe(logline?.id);
    expect(edge.to).not.toBe(edge.from);
  }
  for (const branch of rootNodes.filter((node) => node !== logline)) {
    expect(branch.child).toBeTruthy();
    expect(Object.keys(branch.child?.nodes ?? {}).length).toBeGreaterThan(0);
  }
  return all;
}

describe("Шаблон «Роман»", () => {
  afterEach(() => {
    setLocale("ru", { persist: false });
  });

  it("строит логлайн в центре, 4 ветки звездой и глубокое дерево с метками", () => {
    const book = buildNovelBook();
    expect(book.id).toMatch(/^b/);
    expect(book.name).toBe("Роман");
    expect(book.status).toBe("progress");

    const all = validateNovel(book);
    const rootNodes = Object.values(book.root.nodes);
    const logline = rootNodes[0];
    expect(logline.type).toBe("page");
    expect(rootNodes.slice(1).map((node) => node.text)).toEqual([
      "Персонажи",
      "Мир и локации",
      "Сюжетная линия",
      "Главы и сцены",
    ]);

    const marksByTerm = new Map((logline.termMarks ?? []).map((mark) => [mark.term, mark]));
    const targetText = (term: string): string | undefined => {
      const mark = marksByTerm.get(term);
      if (!mark) return undefined;
      const target = resolveGraphByPath(book, mark.targetPath).nodes[mark.targetNodeId];
      return target?.text;
    };
    expect(targetText("Протагонист")).toBe("Герой");
    expect(targetText("Антагонист")).toBe("Антагонист");
    expect(targetText("Ключевой мир")).toBe("Локация");

    const byText = (text: string): Node | undefined =>
      all.find((node) => node.text === text || node.pageTitle === text);
    const hero = byText("Герой");
    expect(hero?.child && Object.keys(hero.child.nodes)).toHaveLength(4);
    const mentor = byText("Наставник");
    expect(mentor?.child && Object.keys(mentor.child.nodes)).toHaveLength(4);
    const antagonist = byText("Антагонист");
    expect(antagonist?.child && Object.keys(antagonist.child.nodes)).toHaveLength(4);
    const location = byText("Локация");
    expect(location?.child && Object.keys(location.child.nodes)).toHaveLength(3);

    const plot = rootNodes[3];
    expect(plot.text).toBe("Сюжетная линия");
    expect(Object.keys(plot.child?.nodes ?? {})).toHaveLength(5);

    const chapters = rootNodes[4].child?.nodes ?? {};
    expect(Object.values(chapters)).toHaveLength(1);
    const chapter = Object.values(chapters)[0];
    expect(chapter.text).toBe("Глава 1");
    const scene = Object.values(chapter.child?.nodes ?? {})[0];
    expect(scene?.text).toBe("Сцена");
    expect(Object.keys(scene?.child?.nodes ?? {})).toHaveLength(4);
    const draft = Object.values(scene?.child?.nodes ?? {}).find((node) => node.type === "page");
    expect(draft?.pageTitle).toBe("Черновик");

    const heroLabels = Object.values(hero?.child?.nodes ?? {}).map((node) => node.text.split("\n")[0]);
    expect(heroLabels).toEqual([
      "Цель и мотивация",
      "Внутренний изъян / Ложь",
      "Дуга изменения",
      "Связи и конфликты",
    ]);

    let markCount = 0;
    for (const node of all) markCount += node.termMarks?.length ?? 0;
    expect(markCount).toBeGreaterThanOrEqual(5);
  });

  it("английская версия «Novel» не содержит кириллицы и сохраняет метки и лимит строк", () => {
    setLocale("en", { persist: false });
    const book = buildNovelBook();
    expect(book.name).toBe("Novel");
    expect(CYRILLIC.test(collectBookText(book))).toBe(false);

    const all = validateNovel(book);
    for (const node of all) {
      for (const mark of node.termMarks || []) {
        expect(CYRILLIC.test(mark.term)).toBe(false);
        expect(node.text.includes(mark.term)).toBe(true);
      }
    }
    const rootNodes = Object.values(book.root.nodes);
    expect(rootNodes.slice(1).map((node) => node.text)).toEqual([
      "Characters",
      "World and locations",
      "Storyline",
      "Chapters and scenes",
    ]);
  });
});

class MemoryAdapter implements IStorageAdapter {
  lib: Library;
  constructor(lib: Library) {
    this.lib = lib;
  }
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

function makeLibrary(): Library {
  const book: Book = {
    id: "b1",
    name: "Раздел",
    status: "progress",
    nextNum: 2,
    pinnedEmojis: [],
    root: {
      nodes: {
        n1: { id: "n1", num: 1, text: "Исходный", x: 0, y: 0, w: 240, h: 56 },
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

describe("Store.createBookFromTemplate", () => {
  beforeEach(() => {
    installWindow();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setLocale("ru", { persist: false });
  });

  it("создаёт раздел «Роман», сохраняя прежние разделы библиотеки", async () => {
    const store = new Store();
    await store.init(new MemoryAdapter(makeLibrary()));
    const existing = store.library.books.b1;
    const beforeCount = Object.keys(store.library.books).length;

    const created = store.createBookFromTemplate("novel");

    expect(Object.keys(store.library.books)).toHaveLength(beforeCount + 1);
    expect(store.library.books.b1).toBe(existing);
    expect(existing.name).toBe("Раздел");
    expect(store.library.books[created.id]).toBe(created);
    expect(store.library.currentBookId).toBe(created.id);
    expect(store.currentBook()?.id).toBe(created.id);
    expect(store.path).toEqual([]);
    expect(created.name).toBe("Роман");
    expect(Object.keys(created.root.nodes).length).toBe(5);
  });
});
