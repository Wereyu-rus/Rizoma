import { describe, expect, it } from "vitest";
import { STORAGE_KEY } from "../src/domain/constants";
import {
  buildBookMarkdown,
  buildBookText,
  buildNoteMarkdown,
  buildNoteText,
  sanitizeFileName,
} from "../src/domain/exportText";
import type { Book, Library, Node } from "../src/domain/types";
import { BrowserStorageAdapter, type StorageLike } from "../src/storage/BrowserStorageAdapter";
import { normalizeLibrary } from "../src/storage/libraryNormalize";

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

function nestedBook(): Book {
  const root: Book["root"] = {
    nodes: {
      n1: {
        id: "n1",
        num: 1,
        text: "Конфликт в сюжете\nвторая строка 😀",
        x: 10,
        y: 20,
        w: 240,
        h: 56,
        icon: "👑",
      },
      nPage: {
        id: "nPage",
        num: 2,
        text: "Герой идёт в лес 🌲\n---\nПродолжение",
        x: 300,
        y: 20,
        w: 252,
        h: 84,
        type: "page",
        pageTitle: "Заметка героя 🌙",
        termMarks: [
          { term: "герой", targetBookId: "bРус01", targetPath: [], targetNodeId: "n1" },
        ],
        child: {
          nodes: {
            nChild: {
              id: "nChild",
              num: 3,
              text: "Вложенный ↳ блок",
              x: 0,
              y: 0,
              w: 240,
              h: 56,
              termMarks: [
                { term: "конфликт", targetBookId: "bРус01", targetPath: [], targetNodeId: "n1" },
              ],
            },
          },
          edges: [],
        },
      },
    },
    edges: [{ from: "n1", to: "nPage", style: { thickness: 2, dash: "dashed" } }],
    view: { x: 50, y: 60, z: 1.25 },
  };
  return {
    id: "bРус01",
    name: "Роман с пробелами 🌱",
    root,
    nextNum: 4,
    status: "progress",
    pinnedEmojis: ["👑", "🔥"],
  };
}

function sampleLibrary(): Library {
  return {
    version: 194,
    currentBookId: "bРус01",
    books: { bРус01: nestedBook() },
    archive: [],
    currentPath: [],
    recentBlocks: [],
    lastEdited: null,
  };
}

describe("Windows / Cyrillic edge cases in domain & browser adapter", () => {
  it("санитизирует имена файлов по правилам Windows и NTFS", () => {
    expect(sanitizeFileName("Глава: первая / вторая?")).toBe("Глава_ первая _ вторая_");
    expect(sanitizeFileName("CON")).toBe("_CON");
    expect(sanitizeFileName("nul.notes")).toBe("_nul.notes");
    expect(sanitizeFileName("COM7")).toBe("_COM7");
    expect(sanitizeFileName("LPT9.txt")).toBe("_LPT9.txt");
    expect(sanitizeFileName("точка в конце...")).toBe("точка в конце");
    expect(sanitizeFileName("   ")).toBe("rizoma");
    expect(sanitizeFileName("Многострочное\nназвание\tс табом")).toBe(
      "Многострочное название с табом",
    );
  });

  it("экспортирует .txt/.md с кириллицей, эмодзи, многострочностью и вложенностью ↳", () => {
    const book = nestedBook();
    const txt = buildBookText(book);
    expect(txt).toContain("РАЗДЕЛ: Роман с пробелами 🌱");
    expect(txt).toContain("§1 · Конфликт в сюжете");
    expect(txt).toContain("  Конфликт в сюжете");
    expect(txt).toContain("вторая строка 😀");
    expect(txt).toContain("§2 · Заметка героя 🌙");
    expect(txt).toContain("  Вложенный ↳ блок");

    const md = buildBookMarkdown(book);
    expect(md).toContain("# Роман с пробелами 🌱");
    expect(md).toContain("## §1 Конфликт в сюжете");
    expect(md).toContain("## §2 Заметка героя 🌙");
    expect(md).toContain("### §3 Вложенный ↳ блок");

    const noteNode = book.root.nodes.nPage;
    expect(buildNoteText(noteNode)).toBe(
      "Заметка героя 🌙\n\nГерой идёт в лес 🌲\n---\nПродолжение",
    );
    expect(buildNoteMarkdown(noteNode)).toBe(
      "# Заметка героя 🌙\n\nГерой идёт в лес 🌲\n---\nПродолжение",
    );
  });

  it("BrowserStorageAdapter: экспорт/импорт .json сохраняет матрёшку, метки °/↩ и эмодзи", async () => {
    const storage = new MemoryStorage();
    const lib = sampleLibrary();
    storage.setItem(STORAGE_KEY, JSON.stringify(lib));

    const adapter = new BrowserStorageAdapter(storage);
    const loaded = await adapter.loadLibrary();
    expect(loaded.books.bРус01.name).toBe("Роман с пробелами 🌱");

    const exported = await adapter.exportBook("bРус01");
    const data = JSON.parse(exported);
    expect(data.format).toBe("plot-blueprint-book");
    expect(data.root.nodes.nPage.child.nodes.nChild.text).toBe("Вложенный ↳ блок");
    expect(data.root.nodes.nPage.termMarks[0].term).toBe("герой");

    const imported = await adapter.importBook(exported);
    expect(imported.id).not.toBe("bРус01");
    const importedPage = Object.values(imported.root.nodes).find(
      (n) => n.pageTitle === "Заметка героя 🌙",
    );
    expect(importedPage).toBeTruthy();
    const marks = importedPage?.termMarks || [];
    expect(marks).toHaveLength(1);
    expect(marks[0].term).toBe("герой");
    expect(marks[0].targetBookId).toBe(imported.id);
    const markTarget = Object.values(imported.root.nodes).find(
      (n) => n.id === marks[0].targetNodeId,
    );
    expect(markTarget?.text).toContain("Конфликт в сюжете");
    const importedChild = Object.values(importedPage?.child?.nodes || {}).find(
      (n) => n.text === "Вложенный ↳ блок",
    );
    expect(importedChild).toBeTruthy();
    const nums = Object.values(imported.root.nodes)
      .map((n) => n.num)
      .sort((a, b) => a - b);
    expect(nums).toEqual([1, 2]);
    expect(importedChild?.num).toBe(3);
  });

  it("импортирует legacy {books} и {nodes, edges} с нормализацией и без порчи библиотеки", async () => {
    const storage = new MemoryStorage();
    const adapter = new BrowserStorageAdapter(storage);
    const lib = await adapter.loadLibrary();
    const before = JSON.stringify(lib);

    await expect(adapter.importBook("{broken json")).rejects.toThrow();
    await expect(adapter.importBook(JSON.stringify({ unknown: true }))).rejects.toThrow();
    expect(JSON.stringify(lib)).toBe(before);

    const booksPayload = JSON.stringify({
      books: {
        oldId: {
          name: "Импорт «Книга» 🌙",
          status: "weird",
          root: {
            nodes: {
              x: { id: "x", num: 7, text: "строка 1\nстрока 2 😀", x: 0, y: 0 },
            },
            edges: [],
          },
        },
      },
      archive: [
        {
          id: "a1",
          title: "Архив",
          preview: "",
          origin: "Книга → §1",
          fragment: {
            nodes: {
              c: { id: "c", num: 1, text: "↳", x: 0, y: 0, w: 240, h: 56 },
            },
            edges: [],
          },
        },
      ],
    });
    const created = await adapter.importBook(booksPayload);
    expect(created.name).toBe("Импорт «Книга» 🌙");
    expect(created.status).toBe("progress");
    const importedNode = Object.values(created.root.nodes).find(
      (n) => n.text === "строка 1\nстрока 2 😀",
    );
    expect(importedNode?.num).toBe(1);
    expect(importedNode?.w).toBe(240);
    expect(lib.currentBookId).toBe(created.id);
    expect(lib.archive).toHaveLength(1);
    expect(lib.archive[0].id).not.toBe("a1");
    const archiveNode = Object.values(lib.archive[0].fragment.nodes).find(
      (n) => n.text === "↳",
    );
    expect(archiveNode).toBeTruthy();

    const graph = await adapter.importBook(
      JSON.stringify({
        nodes: { g: { id: "g", num: 5, text: "Граф 🐉", x: 0, y: 0, w: 240, h: 56 } },
        edges: [],
        view: { x: 1, y: 2, z: 1.5 },
      }),
    );
    expect(graph.name).toBe("Импорт");
    const graphNode = Object.values(graph.root.nodes).find((n) => n.text === "Граф 🐉");
    expect(graphNode?.num).toBe(1);
    expect(graph.root.view).toEqual({ x: 1, y: 2, z: 1.5 });
  });

  it("normalizeLibrary чинит повреждённые legacy-структуры", () => {
    const broken = {
      version: 12,
      currentBookId: "missing",
      pinnedEmojis: ["🔥"],
      books: {
        b1: {
          name: "Старая",
          status: "bad",
          root: {
            nodes: {
              a: { id: "a", num: 5, text: "один", x: 0, y: 0 },
              b: { id: "b", num: 9, text: "два", x: 10, y: 0 },
            },
          },
        },
      },
    } as unknown as Library;
    normalizeLibrary(broken);
    expect(broken.version).toBe(194);
    expect(broken.currentBookId).toBe("b1");
    expect(broken.archive).toEqual([]);
    expect(broken.recentBlocks).toEqual([]);
    expect(broken.lastEdited).toBeNull();
    const book = broken.books.b1;
    expect(book.status).toBe("progress");
    expect(book.pinnedEmojis).toEqual(["🔥"]);
    expect(book.root.edges).toEqual([]);
    const nums = Object.values(book.root.nodes)
      .map((n) => n.num)
      .sort((a, b) => a - b);
    expect(nums).toEqual([1, 2]);
  });

  it("поиск BrowserStorageAdapter: кириллица, #N, голый номер, эмодзи и области", async () => {
    const storage = new MemoryStorage();
    const lib = sampleLibrary();
    const book2: Book = {
      id: "b2",
      name: "Второй",
      root: {
        nodes: {
          other: {
            id: "other",
            num: 42,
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
      nextNum: 43,
      status: "done",
      pinnedEmojis: [],
    };
    lib.books.b2 = book2;
    lib.books.bРус01.root.nodes.n42 = {
      id: "n42",
      num: 42,
      text: "Ответ 142 в тексте",
      x: 0,
      y: 100,
      w: 240,
      h: 56,
    };
    storage.setItem(STORAGE_KEY, JSON.stringify(lib));
    const adapter = new BrowserStorageAdapter(storage);
    await adapter.loadLibrary();
    // normalizeLibrary перенумеровала бы все num; проверим поиск на согласованных данных.
    const normalized = await adapter.loadLibrary();
    normalized.books.bРус01.root.nodes.n42.num = 42;
    await adapter.saveLibrary(normalized);

    const ru = await adapter.search({ text: "КОНФЛИКТ", scope: "all" });
    expect(ru.map((r) => r.nodeId).sort()).toEqual(["n1", "other"]);

    const title = await adapter.search({ text: "героя 🌙", scope: "book" });
    expect(title.map((r) => r.nodeId)).toEqual(["nPage"]);

    const exact = await adapter.search({ text: "#42", scope: "book" });
    expect(exact.map((r) => r.nodeId)).toEqual(["n42"]);

    const bare = await adapter.search({ text: "42", scope: "book" });
    expect(bare.map((r) => r.nodeId)).toEqual(["n42"]);

    const emoji = await adapter.search({ emoji: "👑", scope: "all" });
    expect(emoji.map((r) => r.nodeId).sort()).toEqual(["n1", "other"]);

    // Ветка: рекурсивный обход вложенных узлов и ограничение текущим разделом.
    const branch = await adapter.search({ text: "вложенный", scope: "branch" });
    expect(branch.map((r) => r.nodeId)).toEqual(["nChild"]);
    expect(branch[0].path).toEqual(["nPage"]);
    const branchMiss = await adapter.search({ text: "другом", scope: "branch" });
    expect(branchMiss).toHaveLength(0);

    normalized.currentBookId = "bРус01";
    normalized.currentPath = ["nPage"];
    await adapter.saveLibrary(normalized);
    const branchNested = await adapter.search({ text: "вложенный", scope: "branch" });
    expect(branchNested.map((r) => r.nodeId)).toEqual(["nChild"]);
    expect(branchNested[0].path).toEqual(["nPage"]);
  });

  it("восстанавливает кириллическое/эмодзи-сохранение с сохранением termMarks и child", async () => {
    const storage = new MemoryStorage();
    storage.setItem(STORAGE_KEY, JSON.stringify(sampleLibrary()));
    const adapter = new BrowserStorageAdapter(storage);
    const lib = await adapter.loadLibrary();
    const page: Node = lib.books.bРус01.root.nodes.nPage;
    expect(page.pageTitle).toBe("Заметка героя 🌙");
    expect(page.child?.nodes.nChild.termMarks?.[0].term).toBe("конфликт");
  });
});
