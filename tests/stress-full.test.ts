// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findNodeInBook, traverseGraph } from "../src/domain/graph";
import type {
  Book,
  Edge,
  Graph,
  Library,
  Node,
  SearchQuery,
  SearchResult,
} from "../src/domain/types";
import { BrowserStorageAdapter, type StorageLike } from "../src/storage/BrowserStorageAdapter";
import { applyBookImport } from "../src/storage/bookIO";
import type { IStorageAdapter } from "../src/storage/IStorageAdapter";
import { HISTORY_LIMIT } from "../src/state/history";
import { Store } from "../src/state/store";

class MemoryStorage implements StorageLike {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) as string) : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

interface TimedResult {
  results: SearchResult[];
  ms: number;
}

async function timedSearch(
  adapter: BrowserStorageAdapter,
  query: SearchQuery,
): Promise<TimedResult> {
  const start = performance.now();
  const results = await adapter.search(query);
  return { results, ms: performance.now() - start };
}

/** Добавить «цепочные» рёбра между соседними узлами каждого графа (и всех вложенных). */
function addChainEdges(g: Graph): void {
  const ids = Object.keys(g.nodes);
  for (let i = 0; i + 1 < ids.length; i++) {
    g.edges.push({ from: ids[i], to: ids[i + 1] });
  }
  for (const id of ids) {
    const child = g.nodes[id].child;
    if (child) addChainEdges(child);
  }
}

/** Профиль вложенности: количество узлов на каждой глубине. */
function depthProfile(book: Book): number[] {
  const counts: number[] = [];
  traverseGraph(book.root, (_node, path) => {
    const d = path.length;
    while (counts.length <= d) counts.push(0);
    counts[d] += 1;
  });
  return counts;
}

function countNodes(book: Book): number {
  let count = 0;
  traverseGraph(book.root, () => {
    count += 1;
  });
  return count;
}

interface GraphStats {
  nodes: number;
  edges: number;
  marks: number;
}

function statsGraph(g: Graph, stats: GraphStats): void {
  for (const id of Object.keys(g.nodes)) {
    const node = g.nodes[id];
    stats.nodes += 1;
    stats.marks += node.termMarks?.length ?? 0;
    if (node.child) statsGraph(node.child, stats);
  }
  stats.edges += g.edges.length;
}

/** Структурные инварианты: конечные координаты/размеры и существующие концы рёбер. */
function assertValidGraph(g: Graph): void {
  for (const id of Object.keys(g.nodes)) {
    const node = g.nodes[id];
    expect(Number.isFinite(node.x), "node.x finite").toBe(true);
    expect(Number.isFinite(node.y), "node.y finite").toBe(true);
    expect(Number.isFinite(node.w), "node.w finite").toBe(true);
    expect(Number.isFinite(node.h), "node.h finite").toBe(true);
    expect(node.w, "node.w > 0").toBeGreaterThan(0);
    expect(node.h, "node.h > 0").toBeGreaterThan(0);
    if (node.child) assertValidGraph(node.child);
  }
  for (const e of g.edges) {
    expect(g.nodes[e.from], "edge from exists").toBeTruthy();
    expect(g.nodes[e.to], "edge to exists").toBeTruthy();
  }
}

/** Каждая метка-термин должна указывать на реальный узел библиотеки. */
function assertMarksResolve(lib: Library): void {
  for (const book of Object.values(lib.books)) {
    traverseGraph(book.root, (node) => {
      for (const mark of node.termMarks ?? []) {
        const targetBook = lib.books[mark.targetBookId];
        expect(targetBook, "term target book exists").toBeTruthy();
        const ref = findNodeInBook(targetBook, mark.targetNodeId);
        expect(ref, "term target node exists").toBeTruthy();
      }
    });
  }
}

/**
 * Детерминированная библиотека на 2000 узлов с 10 уровнями матрёшки:
 * по 200 узлов на каждом уровне, рёбра и метки-термины «Слово».
 */
function generateStressLibrary(total = 2000, levels = 10): Library {
  const bookId = "bstress001";
  const root: Graph = { nodes: {}, edges: [] };

  // Гарантируем хотя бы один узел на каждом уровне, остаток распределяем циклически.
  const counts: number[] = new Array(levels).fill(1);
  let remaining = total - levels;
  let i = 0;
  while (remaining > 0) {
    counts[i % levels] += 1;
    remaining -= 1;
    i += 1;
  }

  const byLevel: { node: Node; path: string[] }[][] = counts.map(() => []);
  let num = 0;

  for (let level = 0; level < levels; level++) {
    const count = counts[level];
    const prev = level > 0 ? byLevel[level - 1] : [];
    for (let k = 0; k < count; k++) {
      num += 1;
      const id = "n" + num;
      const node: Node = {
        id,
        num,
        text: "Узел " + num,
        x: 60 + (k % 20) * 260,
        y: 60 + Math.floor(k / 20) * 130,
        w: 240,
        h: 56,
      };
      let path: string[] = [];
      if (level === 0) {
        root.nodes[id] = node;
      } else {
        const parent = prev[k % prev.length];
        if (!parent.node.child) parent.node.child = { nodes: {}, edges: [] };
        parent.node.child.nodes[id] = node;
        path = parent.path.concat([parent.node.id]);
      }
      byLevel[level].push({ node, path });
    }
  }

  addChainEdges(root);

  const allById = new Map<string, { node: Node; path: string[] }>();
  for (const lvl of byLevel) for (const d of lvl) allById.set(d.node.id, d);

  for (const lvl of byLevel) {
    for (const d of lvl) {
      if (d.node.num % 10 === 0) {
        let targetNum = ((d.node.num + 500 - 1) % total) + 1;
        if (targetNum === d.node.num) targetNum = (targetNum % total) + 1;
        const target = allById.get("n" + targetNum);
        if (!target) continue;
        d.node.text += " Слово°";
        if (!d.node.termMarks) d.node.termMarks = [];
        d.node.termMarks.push({
          term: "Слово",
          targetBookId: bookId,
          targetPath: target.path.slice(),
          targetNodeId: target.node.id,
        });
      }
    }
  }

  const book: Book = {
    id: bookId,
    name: "Стресс — " + total + " узлов",
    root,
    nextNum: total + 1,
    status: "progress",
    pinnedEmojis: [],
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

/** Плоская библиотека для циклов Store: 40 узлов, рёбра и пара меток. */
function buildStoreLibrary(nodeCount = 40): Library {
  const bookId = "bstore001";
  const nodes: Record<string, Node> = {};
  for (let i = 1; i <= nodeCount; i++) {
    const id = "s" + i;
    nodes[id] = {
      id,
      num: i,
      text: "Блок " + i,
      x: 40 + ((i - 1) % 10) * 240,
      y: 40 + Math.floor((i - 1) / 10) * 120,
      w: 240,
      h: 56,
    };
  }
  const edges: Edge[] = [];
  for (let i = 1; i < nodeCount; i++) {
    edges.push({ from: "s" + i, to: "s" + (i + 1) });
  }
  nodes["s1"].text += " Слово°";
  nodes["s1"].termMarks = [{ term: "Слово", targetBookId: bookId, targetPath: [], targetNodeId: "s5" }];
  nodes["s2"].text += " Слово°";
  nodes["s2"].termMarks = [{ term: "Слово", targetBookId: bookId, targetPath: [], targetNodeId: "s6" }];

  const book: Book = {
    id: bookId,
    name: "Store",
    root: { nodes, edges },
    nextNum: nodeCount + 1,
    status: "progress",
    pinnedEmojis: [],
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

/** Библиотека с 200-узловой книгой (20/60/120 по уровням) и одним архивным элементом. */
function buildBranchLibrary(): Library {
  const bookId = "branch001";
  const root: Graph = { nodes: {}, edges: [] };
  const all: Node[] = [];

  const addNode = (g: Graph): Node => {
    const id = "m" + (all.length + 1);
    const node: Node = {
      id,
      num: all.length + 1,
      text: "Ветка " + (all.length + 1),
      x: 40 + (all.length % 10) * 240,
      y: 40 + Math.floor(all.length / 10) * 120,
      w: 240,
      h: 56,
    };
    g.nodes[id] = node;
    all.push(node);
    return node;
  };

  for (let i = 0; i < 20; i++) {
    const p = addNode(root);
    p.child = { nodes: {}, edges: [] };
    for (let j = 0; j < 3; j++) {
      const q = addNode(p.child);
      q.child = { nodes: {}, edges: [] };
      for (let k = 0; k < 2; k++) {
        addNode(q.child);
      }
    }
  }

  addChainEdges(root);

  const paths = new Map<string, string[]>();
  traverseGraph(root, (node, path) => paths.set(node.id, path.slice()));

  for (let idx = 0; idx < all.length; idx++) {
    if (idx % 20 === 0) {
      const src = all[idx];
      const target = all[(idx + 5) % all.length];
      src.text += " Слово°";
      if (!src.termMarks) src.termMarks = [];
      src.termMarks.push({
        term: "Слово",
        targetBookId: bookId,
        targetPath: (paths.get(target.id) ?? []).slice(),
        targetNodeId: target.id,
      });
    }
  }

  const book: Book = {
    id: bookId,
    name: "Ветка 200",
    root,
    nextNum: 201,
    status: "progress",
    pinnedEmojis: [],
  };

  return {
    version: 194,
    currentBookId: bookId,
    books: { [bookId]: book },
    archive: [
      {
        id: "arch001",
        title: "Архив",
        preview: "архивная заметка",
        origin: "Ветка 200",
        fragment: {
          nodes: {
            arc1: { id: "arc1", num: 1, text: "Архивный блок", x: 0, y: 0, w: 240, h: 56 },
          },
          edges: [],
        },
      },
    ],
    currentPath: [],
    recentBlocks: [],
    lastEdited: null,
  };
}

function fakeAdapter(lib: Library): IStorageAdapter {
  return {
    init: async () => {},
    loadLibrary: async () => lib,
    reload: async () => lib,
    saveLibrary: async () => {},
    saveNode: async () => {},
    deleteNode: async () => {},
    search: async () => [],
    exportBook: async () => "",
    importBook: async (): Promise<Book> => {
      throw new Error("не используется");
    },
  };
}

describe("Стресс-тест полный: 2000 узлов и 10 уровней матрёшки", () => {
  it("генератор создаёт 2000 узлов, 10 уровней, рёбра и метки «Слово»", () => {
    const lib = generateStressLibrary(2000, 10);
    const book = lib.books[lib.currentBookId ?? ""];
    expect(book).toBeTruthy();

    const stats: GraphStats = { nodes: 0, edges: 0, marks: 0 };
    statsGraph(book.root, stats);
    expect(stats.nodes).toBe(2000);
    expect(stats.marks).toBe(200);
    expect(stats.edges).toBeGreaterThan(0);
    expect(depthProfile(book)).toEqual([200, 200, 200, 200, 200, 200, 200, 200, 200, 200]);

    const ids: string[] = [];
    traverseGraph(book.root, (node) => ids.push(node.id));
    expect(new Set(ids).size).toBe(2000);

    assertValidGraph(book.root);

    for (const markNode of collectTermSources(book)) {
      expect(markNode.text).toContain("Слово°");
      for (const mark of markNode.termMarks ?? []) {
        expect(mark.term).toBe("Слово");
        expect(mark.targetBookId).toBe(book.id);
        expect(findNodeInBook(book, mark.targetNodeId)).toBeTruthy();
      }
    }
  });

  it("поиск по кириллице, цифрам, #N и термину «Слово» укладывается в 80 мс", async () => {
    const lib = generateStressLibrary(2000, 10);
    const storage = new MemoryStorage();
    const adapter = new BrowserStorageAdapter(storage);
    await adapter.saveLibrary(lib);
    const loaded = await adapter.loadLibrary();
    const book = loaded.books[loaded.currentBookId ?? ""];

    await adapter.search({ text: "Слово", scope: "all" });
    await adapter.search({ text: "#1000", scope: "all" });

    const expected = collectTermSources(book).map((n) => n.id).sort();

    const cyrWord = await timedSearch(adapter, { text: "узел", scope: "all" });
    expect(cyrWord.ms).toBeLessThan(80);
    expect(cyrWord.results).toHaveLength(2000);
    expect(cyrWord.results.map((r) => r.nodeId)).toContain("n1");

    const term = await timedSearch(adapter, { text: "Слово", scope: "all" });
    expect(term.ms).toBeLessThan(80);
    expect(term.results.map((r) => r.nodeId).sort()).toEqual(expected);

    const digits = await timedSearch(adapter, { text: "1000", scope: "all" });
    expect(digits.ms).toBeLessThan(80);
    expect(digits.results.map((r) => r.nodeId)).toContain("n1000");

    const hash = await timedSearch(adapter, { text: "#1000", scope: "all" });
    expect(hash.ms).toBeLessThan(80);
    expect(hash.results.map((r) => r.nodeId)).toEqual(["n1000"]);
  });
});

function collectTermSources(book: Book): Node[] {
  const out: Node[] = [];
  traverseGraph(book.root, (node) => {
    if ((node.termMarks ?? []).length > 0) out.push(node);
  });
  return out;
}

describe("Store — 100 циклов мутаций с инвариантами и лимитом истории", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("window", {
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("выдерживает 100 циклов, граф остаётся валидным, история ограничена 40 шагами", async () => {
    const lib = buildStoreLibrary();
    const store = new Store();
    await store.init(fakeAdapter(lib));

    const book = store.currentBook();
    if (!book) throw new Error("нет раздела");
    const nodeIds = Object.keys(book.root.nodes);

    const initial: GraphStats = { nodes: 0, edges: 0, marks: 0 };
    statsGraph(book.root, initial);

    for (let cycle = 0; cycle < 100; cycle++) {
      const id = nodeIds[cycle % nodeIds.length];
      const node = store.currentGraph().nodes[id];
      if (!node) throw new Error("нет узла " + id);

      node.text = "Цикл " + cycle;
      store.recordEdit(node, "text");

      node.w = 200 + (cycle % 5) * 10;
      node.h = 50 + (cycle % 3) * 8;
      node.customSize = true;
      store.recordHistory();

      store.moveNodes(new Map([[id, { x: node.x, y: node.y }]]), 7, -3);
      store.recordHistory();

      expect(store.undo()).toBe(true);
      expect(store.undo()).toBe(true);
      expect(store.redo()).toBe(true);

      // Новая записанная мутация-«вилка»: гарантированно меняет состояние и очищает redo.
      const forkNode = store.currentGraph().nodes[id];
      if (!forkNode) throw new Error("нет узла для вилки " + id);
      forkNode.text = "Форк " + cycle;
      store.recordEdit(forkNode, "text");
      expect(store.canRedo()).toBe(false);

      const stats: GraphStats = { nodes: 0, edges: 0, marks: 0 };
      statsGraph(store.currentGraph(), stats);
      expect(stats.nodes).toBe(initial.nodes);
      expect(stats.edges).toBe(initial.edges);
      expect(stats.marks).toBe(initial.marks);
      assertValidGraph(store.currentGraph());
      assertMarksResolve(store.library);
    }

    let undoSteps = 0;
    while (store.undo()) undoSteps += 1;
    expect(undoSteps).toBe(HISTORY_LIMIT);

    let redoSteps = 0;
    while (store.redo()) redoSteps += 1;
    expect(redoSteps).toBe(HISTORY_LIMIT);

    // Повторный undo/redo не увеличивает число шагов — структурная проверка отсутствия утечки.
    for (let round = 0; round < 10; round++) {
      let u = 0;
      while (store.undo()) u += 1;
      expect(u).toBe(HISTORY_LIMIT);
      let r = 0;
      while (store.redo()) r += 1;
      expect(r).toBe(HISTORY_LIMIT);
    }
  });
});

describe("Экспорт/импорт — 10 копий 200-узловой книги без дублей ID", () => {
  it("10 импортов дают 10 уникальных копий с целыми связями и метками", async () => {
    const storage = new MemoryStorage();
    const adapter = new BrowserStorageAdapter(storage);
    const lib = buildBranchLibrary();
    await adapter.saveLibrary(lib);

    const exported = await adapter.exportBook("branch001");
    for (let i = 0; i < 10; i++) {
      await adapter.importBook(exported);
    }

    const final = await adapter.loadLibrary();
    const books = Object.values(final.books);
    expect(books).toHaveLength(11);

    const bookIds = books.map((b) => b.id);
    expect(new Set(bookIds).size).toBe(11);

    const nodeKeys: string[] = [];
    const nodeIds: string[] = [];
    const archiveIds: string[] = [];
    const walkAll = (g: Graph): void => {
      for (const key of Object.keys(g.nodes)) {
        nodeKeys.push(key);
        nodeIds.push(g.nodes[key].id);
        if (g.nodes[key].child) walkAll(g.nodes[key].child);
      }
    };
    for (const b of books) walkAll(b.root);
    for (const item of final.archive ?? []) {
      archiveIds.push(item.id);
      walkAll(item.fragment);
    }

    expect(new Set(nodeKeys).size).toBe(nodeKeys.length);
    expect(new Set(nodeIds).size).toBe(nodeIds.length);
    expect(new Set(archiveIds).size).toBe(archiveIds.length);
    expect(nodeKeys.length).toBe(11 * 200 + 1);
    expect(archiveIds).toEqual(["arch001"]);

    for (const b of books) {
      const check = (g: Graph): void => {
        for (const key of Object.keys(g.nodes)) {
          expect(g.nodes[key].id).toBe(key);
          if (g.nodes[key].child) check(g.nodes[key].child);
        }
      };
      check(b.root);
    }

    const originalProfile = depthProfile(lib.books.branch001);
    for (const b of books) {
      expect(countNodes(b)).toBe(200);
      expect(depthProfile(b)).toEqual(originalProfile);
      assertValidGraph(b.root);
    }

    for (const b of books) {
      traverseGraph(b.root, (node) => {
        for (const mark of node.termMarks ?? []) {
          const targetBook = final.books[mark.targetBookId];
          expect(targetBook, "target book exists").toBeTruthy();
          const ref = findNodeInBook(targetBook, mark.targetNodeId);
          expect(ref, "target node exists").toBeTruthy();
          expect(ref?.path).toEqual(mark.targetPath);
        }
      });
    }

    const copies = books.filter((b) => b.id !== "branch001");
    expect(copies).toHaveLength(10);
    for (const copy of copies) {
      let markCount = 0;
      traverseGraph(copy.root, (node) => {
        for (const mark of node.termMarks ?? []) {
          markCount += 1;
          expect(mark.targetBookId).toBe(copy.id);
        }
      });
      expect(markCount).toBe(10);
    }
  });

  it("коллизия сгенерированного bookId не перезаписывает существующий раздел", () => {
    const lib = buildStoreLibrary(2);
    const original = lib.books.bstore001;
    delete lib.books.bstore001;
    original.id = "b1";
    lib.books = { b1: original };
    lib.currentBookId = "b1";

    // Math.random() = 1/36 -> (1/36).toString(36) = "0.1" -> genBookId() = "b1".
    const randomSpy = vi
      .spyOn(Math, "random")
      .mockReturnValueOnce(1 / 36)
      .mockReturnValueOnce(2 / 36);
    try {
      const result = applyBookImport(
        lib,
        JSON.stringify({
          nodes: { n1: { id: "n1", num: 1, text: "X", x: 0, y: 0, w: 240, h: 56 } },
          edges: [],
        }),
        "Imported",
      );
      expect(result.book.id).not.toBe("b1");
      expect(result.book.id).toBe("b2");
      expect(lib.books.b1).toBe(original);
      expect(lib.books.b1.name).toBe("Store");
      expect(Object.keys(lib.books)).toEqual(["b1", "b2"]);
    } finally {
      randomSpy.mockRestore();
    }
  });
});
