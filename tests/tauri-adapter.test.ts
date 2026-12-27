import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { STORAGE_KEY } from "../src/domain/constants";
import type { Book, Library, Node } from "../src/domain/types";
import { BrowserStorageAdapter, type StorageLike } from "../src/storage/BrowserStorageAdapter";
import { TauriStorageAdapter } from "../src/storage/TauriStorageAdapter";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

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

interface InvokeState {
  raw: string;
  calls: { cmd: string; args?: Record<string, unknown> }[];
  saveCount: number;
}

let localStorage: MemoryStorage;
let state: InvokeState;

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}_]+/u)
    .filter(Boolean);
}

function fakeSearch(raw: string, text: string): { nodeId: string; bookId: string }[] {
  if (!raw) return [];
  const lib = JSON.parse(raw) as Library;
  const q = text.trim();
  if (!q) return [];
  const out: { nodeId: string; bookId: string }[] = [];
  const seen = new Set<string>();
  const push = (nodeId: string, bookId: string): void => {
    const key = bookId + "\0" + nodeId;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ nodeId, bookId });
  };
  const walk = (g: { nodes: Record<string, Node>; edges: unknown[] }, bookId: string): void => {
    for (const node of Object.values(g.nodes)) {
      const hasChild = !!node.child;
      const hay = ((node.text || "") + " " + (node.pageTitle || "")).toLowerCase();
      const hayTokens = tokens((node.text || "") + " " + (node.pageTitle || ""));
      const exact = /^#(\d+)$/.exec(q);
      const bare = /^\d+$/.test(q);
      if (exact) {
        if (node.num === parseInt(exact[1], 10)) push(node.id, bookId);
      } else {
        if (bare && node.num === parseInt(q, 10)) push(node.id, bookId);
        const runs = tokens(q);
        const match =
          runs.length === 0
            ? hay.includes(q.toLowerCase())
            : runs.every((r) => hayTokens.some((t) => t.startsWith(r))) ||
              (bare && hay.includes(q.toLowerCase()));
        if (match) push(node.id, bookId);
      }
      if (hasChild && node.child) walk(node.child, bookId);
    }
  };
  for (const [bookId, book] of Object.entries(lib.books)) {
    walk(book.root, bookId);
  }
  return out;
}

function installInvoke(): void {
  (invoke as Mock).mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
    state.calls.push({ cmd, args });
    switch (cmd) {
      case "migrate":
        return undefined;
      case "load_library":
        return state.raw;
      case "save_library": {
        state.raw = String(args?.json ?? "");
        state.saveCount += 1;
        return undefined;
      }
      case "search_nodes":
        return fakeSearch(state.raw, String(args?.text ?? ""));
      default:
        throw new Error("unexpected command: " + cmd);
    }
  });
}

function makeLib(): Library {
  return {
    version: 194,
    currentBookId: "bРус01",
    books: {
      bРус01: {
        id: "bРус01",
        name: "Роман с пробелами 🌱",
        status: "progress",
        nextNum: 1,
        pinnedEmojis: ["👑"],
        root: {
          nodes: {
            n1: {
              id: "n1",
              num: 1,
              text: "Конфликт в сюжете\nвторая строка 😀",
              x: 0,
              y: 0,
              w: 240,
              h: 56,
              icon: "👑",
            },
            nPage: {
              id: "nPage",
              num: 2,
              text: "Герой идёт 🌲",
              x: 300,
              y: 0,
              w: 252,
              h: 84,
              type: "page",
              pageTitle: "Заметка 🌙",
              termMarks: [
                { term: "герой", targetBookId: "bРус01", targetPath: [], targetNodeId: "n1" },
              ],
              child: {
                nodes: {
                  nChild: {
                    id: "nChild",
                    num: 3,
                    text: "Вложенный ↳",
                    x: 0,
                    y: 0,
                    w: 240,
                    h: 56,
                  },
                },
                edges: [],
              },
            },
          },
          edges: [],
        },
      },
      b2: {
        id: "b2",
        name: "Второй",
        status: "done",
        nextNum: 2,
        pinnedEmojis: [],
        root: {
          nodes: {
            other: {
              id: "other",
              num: 1,
              text: "Конфликт в другом разделе",
              x: 0,
              y: 0,
              w: 240,
              h: 56,
              icon: "👑",
            },
          },
          edges: [],
        },
      },
    },
    archive: [],
    currentPath: [],
    recentBlocks: [],
    lastEdited: null,
  };
}

beforeEach(() => {
  localStorage = new MemoryStorage();
  state = { raw: "", calls: [], saveCount: 0 };
  vi.stubGlobal("window", {
    localStorage,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
  });
  installInvoke();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("TauriStorageAdapter — миграция, нормализация и поиск", () => {
  it("первый запуск мигрирует legacy v194 из localStorage в SQLite", async () => {
    const legacy = makeLib();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(legacy));
    const adapter = new TauriStorageAdapter();
    await adapter.init();

    expect(state.calls.map((c) => c.cmd)).toEqual(["migrate", "load_library", "save_library"]);
    const saved = JSON.parse(state.raw) as Library;
    expect(saved.books.bРус01.name).toBe("Роман с пробелами 🌱");
    expect(saved.books.bРус01.root.nodes.nPage.child?.nodes.nChild.text).toBe("Вложенный ↳");
    expect(saved.books.bРус01.root.nodes.nPage.termMarks?.[0].term).toBe("герой");
    const loaded = await adapter.loadLibrary();
    expect(loaded.books.bРус01.name).toBe("Роман с пробелами 🌱");
  });

  it("загружает существующую БД, нормализует статусы/корни/номера без лишней записи", async () => {
    state.raw = JSON.stringify({
      version: 12,
      currentBookId: "missing",
      books: {
        b1: {
          name: "Старая",
          status: "bad",
          root: {
            nodes: {
              a: { id: "a", num: 9, text: "один", x: 0, y: 0 },
              b: { id: "b", num: 3, text: "два", x: 1, y: 0 },
            },
          },
        },
      },
    });
    const adapter = new TauriStorageAdapter();
    await adapter.init();
    expect(state.saveCount).toBe(0);
    const lib = await adapter.loadLibrary();
    expect(lib.version).toBe(194);
    expect(lib.currentBookId).toBe("b1");
    expect(lib.books.b1.status).toBe("progress");
    expect(lib.books.b1.root.edges).toEqual([]);
    const nums = Object.values(lib.books.b1.root.nodes)
      .map((n) => n.num)
      .sort((a, b) => a - b);
    expect(nums).toEqual([1, 2]);
  });

  it("не перезаписывает повреждённый снимок пустой библиотекой", async () => {
    state.raw = "{broken json";
    const adapter = new TauriStorageAdapter();
    await expect(adapter.init()).rejects.toThrow(/прочитать библиотеку/);
    expect(state.saveCount).toBe(0);
    expect(state.raw).toBe("{broken json");
  });

  it("сохраняет и восстанавливает многострочный/эмодзи/матрёшка/метки контент", async () => {
    state.raw = JSON.stringify(makeLib());
    const adapter = new TauriStorageAdapter();
    await adapter.init();
    const lib = await adapter.loadLibrary();
    lib.books.bРус01.root.nodes.n1.text = "Строка 1\nСтрока 2 😀\n👑";
    lib.books.bРус01.root.nodes.nPage.termMarks?.push({
      term: "цель",
      targetBookId: "bРус01",
      targetPath: ["nPage"],
      targetNodeId: "nPage",
    });
    await adapter.saveLibrary(lib);
    const persisted = JSON.parse(state.raw) as Library;
    expect(persisted.books.bРус01.root.nodes.n1.text).toBe("Строка 1\nСтрока 2 😀\n👑");
    expect(persisted.books.bРус01.root.nodes.nPage.termMarks?.[1].targetPath).toEqual(["nPage"]);

    // Внешнее восстановление из бэкапа + reload.
    const restored = makeLib();
    restored.books.bРус01.name = "Восстановлено 🌙";
    state.raw = JSON.stringify(restored);
    const reloaded = await adapter.reload();
    expect(reloaded.books.bРус01.name).toBe("Восстановлено 🌙");
  });

  it("поиск: ветка не протекает в чужие разделы, #N, голый номер, эмодзи", async () => {
    const lib = makeLib();
    lib.books.bРус01.root.nodes.n42 = {
      id: "n42",
      num: 42,
      text: "Ответ 142 в тексте",
      x: 0,
      y: 100,
      w: 240,
      h: 56,
    };
    state.raw = JSON.stringify(lib);
    const adapter = new TauriStorageAdapter();
    await adapter.init();
    const loaded = await adapter.loadLibrary();
    loaded.currentBookId = "bРус01";
    loaded.currentPath = ["nPage"];
    loaded.books.bРус01.root.nodes.n42.num = 42;
    await adapter.saveLibrary(loaded);

    // Другие книги не должны попадать в поиск по ветке.
    const branch = await adapter.search({ text: "конфликт", scope: "branch" });
    expect(branch).toHaveLength(0);
    const branchNested = await adapter.search({ text: "вложенный", scope: "branch" });
    expect(branchNested.map((r) => r.nodeId)).toEqual(["nChild"]);
    expect(branchNested[0].path).toEqual(["nPage"]);

    const bookScope = await adapter.search({ text: "конфликт", scope: "book" });
    expect(bookScope.map((r) => r.nodeId)).toEqual(["n1"]);
    const allScope = await adapter.search({ text: "конфликт", scope: "all" });
    expect(allScope.map((r) => r.nodeId).sort()).toEqual(["n1", "other"]);

    const exact = await adapter.search({ text: "#42", scope: "all" });
    expect(exact.map((r) => r.nodeId)).toEqual(["n42"]);
    const bare = await adapter.search({ text: "42", scope: "all" });
    expect(bare.map((r) => r.nodeId)).toEqual(["n42"]);

    const emojiOnly = await adapter.search({ emoji: "👑", scope: "all" });
    expect(emojiOnly.map((r) => r.nodeId).sort()).toEqual(["n1", "other"]);
    const emojiWithText = await adapter.search({ text: "конфликт", emoji: "👑", scope: "all" });
    expect(emojiWithText.map((r) => r.nodeId).sort()).toEqual(["n1", "other"]);
    const emojiNested = await adapter.search({ emoji: "👑", scope: "book" });
    expect(emojiNested.map((r) => r.nodeId)).toEqual(["n1"]);
  });

  it("importBook/exportBook совпадают с BrowserStorageAdapter и нормализуют данные", async () => {
    state.raw = JSON.stringify(makeLib());
    const tauri = new TauriStorageAdapter();
    await tauri.init();

    const browserStorage = new MemoryStorage();
    browserStorage.setItem(STORAGE_KEY, JSON.stringify(makeLib()));
    const browser = new BrowserStorageAdapter(browserStorage);
    await browser.loadLibrary();

    const exported = await tauri.exportBook("bРус01");
    expect(exported).toBe(await browser.exportBook("bРус01"));
    const payload = JSON.parse(exported);
    expect(payload.root.nodes.nPage.child.nodes.nChild.text).toBe("Вложенный ↳");

    const legacy = JSON.stringify({
      format: "plot-blueprint-book",
      name: "Импорт 🌙",
      status: "bad",
      root: {
        nodes: {
          z: { id: "z", num: 7, text: "Строка\nвторая 😀", x: 0, y: 0, w: 240, h: 56 },
        },
        edges: [],
      },
    });
    const savesBefore = state.saveCount;
    const tImported = await tauri.importBook(legacy);
    const bImported = await browser.importBook(legacy);
    expect(state.saveCount).toBe(savesBefore + 1);
    expect(tImported.name).toBe(bImported.name);
    expect(tImported.status).toBe(bImported.status);
    expect(tImported.status).toBe("progress");
    const tNode = Object.values(tImported.root.nodes).find(
      (n) => n.text === "Строка\nвторая 😀",
    );
    const bNode = Object.values(bImported.root.nodes).find(
      (n) => n.text === "Строка\nвторая 😀",
    );
    expect(tNode?.num).toBe(1);
    expect(bNode?.num).toBe(1);

    const beforeInvalid = state.raw;
    const savesInvalid = state.saveCount;
    await expect(tauri.importBook("{bad")).rejects.toThrow();
    await expect(tauri.importBook(JSON.stringify({ nope: 1 }))).rejects.toThrow();
    expect(state.saveCount).toBe(savesInvalid);
    expect(state.raw).toBe(beforeInvalid);
  });

  it("saveNode/deleteNode пересчитывают номера и сохраняют", async () => {
    state.raw = JSON.stringify(makeLib());
    const adapter = new TauriStorageAdapter();
    await adapter.init();
    const lib = await adapter.loadLibrary();
    const node: Node = { id: "nNew", num: 99, text: "новый", x: 0, y: 0, w: 240, h: 56 };
    await adapter.saveNode("bРус01", [], node);
    let saved = JSON.parse(state.raw) as Library;
    expect(saved.books.bРус01.root.nodes.nNew.text).toBe("новый");
    await adapter.deleteNode("bРус01", "n1");
    saved = JSON.parse(state.raw) as Library;
    expect(saved.books.bРус01.root.nodes.n1).toBeUndefined();
    const nums: number[] = [];
    const walk = (g: { nodes: Record<string, Node>; edges: unknown[] }): void => {
      for (const n of Object.values(g.nodes)) {
        nums.push(n.num);
        if (n.child) walk(n.child);
      }
    };
    walk(saved.books.bРус01.root);
    nums.sort((a, b) => a - b);
    expect(nums).toEqual([1, 2, 3]);
  });

  it("паритет поиска с BrowserStorageAdapter на одинаковых данных", async () => {
    const lib = makeLib();
    lib.books.bРус01.root.nodes.n42 = {
      id: "n42",
      num: 42,
      text: "Ответ 142 в тексте",
      x: 0,
      y: 100,
      w: 240,
      h: 56,
    };
    state.raw = JSON.stringify(lib);
    const tauri = new TauriStorageAdapter();
    await tauri.init();
    const tLib = await tauri.loadLibrary();

    const browserStorage = new MemoryStorage();
    browserStorage.setItem(STORAGE_KEY, JSON.stringify(lib));
    const browser = new BrowserStorageAdapter(browserStorage);
    const bLib = await browser.loadLibrary();
    // Выравниваем номера после нормализации (адаптеры не нормализуют при save).
    tLib.books.bРус01.root.nodes.n42.num = 42;
    bLib.books.bРус01.root.nodes.n42.num = 42;
    tLib.currentBookId = "bРус01";
    bLib.currentBookId = "bРус01";
    tLib.currentPath = ["nPage"];
    bLib.currentPath = ["nPage"];
    await tauri.saveLibrary(tLib);
    await browser.saveLibrary(bLib);

    const queries: {
      text?: string;
      emoji?: string;
      scope: "branch" | "book" | "all";
    }[] = [
      { text: "конфликт", scope: "all" },
      { text: "конфликт", scope: "book" },
      { text: "вложенный", scope: "branch" },
      { text: "#42", scope: "all" },
      { text: "42", scope: "all" },
      { emoji: "👑", scope: "all" },
      { text: "конфликт", emoji: "👑", scope: "all" },
    ];
    for (const q of queries) {
      const tRes = await tauri.search(q);
      const bRes = await browser.search(q);
      const norm = (r: { bookId: string; nodeId: string; path: string[] }[]) =>
        r
          .map((x) => `${x.bookId}:${x.nodeId}:${x.path.join("/")}`)
          .sort();
      expect(norm(tRes), JSON.stringify(q)).toEqual(norm(bRes));
    }
  });
});
