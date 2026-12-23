import { describe, expect, it } from "vitest";
import { BrowserStorageAdapter, type StorageLike } from "./BrowserStorageAdapter";
import { STORAGE_KEY } from "../domain/constants";
import type { Library } from "../domain/types";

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

/** Реалистичное сохранение v1.9.4 (ключ plot_blueprint_v194). */
function makeV194Save(): Library {
  return {
    version: 194,
    currentBookId: "bABCDEF12",
    books: {
      bABCDEF12: {
        id: "bABCDEF12",
        name: "Мой роман",
        root: {
          nodes: {
            nNODE0001: { id: "nNODE0001", num: 1, text: "Глава 1", x: 100, y: 100, w: 240, h: 56 },
            nNODE0002: {
              id: "nNODE0002",
              num: 2,
              text: "Герой",
              x: 400,
              y: 100,
              w: 252,
              h: 84,
              type: "page",
              pageTitle: "Протагонист",
              termMarks: [
                { term: "герой", targetBookId: "bABCDEF12", targetPath: [], targetNodeId: "nNODE0001" },
              ],
            },
          },
          edges: [{ from: "nNODE0001", to: "nNODE0002", style: { thickness: 2, dash: "dashed" } }],
          view: { x: 50, y: 60, z: 1.5 },
        },
        nextNum: 3,
        status: "progress",
        pinnedEmojis: ["👑", "⭐"],
      },
    },
    archive: [],
    currentPath: [],
    recentBlocks: [],
    lastEdited: null,
  };
}

describe("BrowserStorageAdapter", () => {
  it("загружает валидное сохранение v194 без потерь", async () => {
    const storage = new MemoryStorage();
    storage.setItem(STORAGE_KEY, JSON.stringify(makeV194Save()));

    const adapter = new BrowserStorageAdapter(storage);
    const lib = await adapter.loadLibrary();

    expect(lib.version).toBe(194);
    expect(lib.currentBookId).toBe("bABCDEF12");
    const book = lib.books.bABCDEF12;
    expect(book.name).toBe("Мой роман");
    expect(book.status).toBe("progress");
    expect(book.pinnedEmojis).toEqual(["👑", "⭐"]);
    expect(Object.keys(book.root.nodes)).toHaveLength(2);
    expect(book.root.edges).toHaveLength(1);
    expect(book.root.view).toEqual({ x: 50, y: 60, z: 1.5 });

    const page = book.root.nodes.nNODE0002;
    expect(page.type).toBe("page");
    expect(page.termMarks).toHaveLength(1);
    expect(page.termMarks?.[0].targetNodeId).toBe("nNODE0001");
  });

  it("автомигрирует старый ключ v12: достраивает недостающие поля и пишет v194", async () => {
    const storage = new MemoryStorage();
    // Старое сохранение: нет archive/recentBlocks/lastEdited, pinnedEmojis на верхнем уровне.
    const legacy = {
      version: 12,
      currentBookId: "bOLD00001",
      books: {
        bOLD00001: {
          id: "bOLD00001",
          name: "Старый раздел",
          root: { nodes: { nOLD1: { id: "nOLD1", num: 5, text: "старый", x: 0, y: 0, w: 240, h: 56 } }, edges: [] },
          nextNum: 6,
          status: "done",
        },
      },
      pinnedEmojis: ["🔥"],
    };
    storage.setItem("plot_blueprint_v12", JSON.stringify(legacy));

    const adapter = new BrowserStorageAdapter(storage);
    const lib = await adapter.loadLibrary();

    expect(lib.version).toBe(194);
    expect(lib.archive).toEqual([]);
    expect(lib.recentBlocks).toEqual([]);
    expect(lib.lastEdited).toBeNull();
    expect(lib.books.bOLD00001.status).toBe("done");
    // Верхнеуровневые эмодзи переносятся в текущую книгу.
    expect(lib.books.bOLD00001.pinnedEmojis).toEqual(["🔥"]);
    expect((lib as Library & { pinnedEmojis?: string[] }).pinnedEmojis).toBeUndefined();

    // Миграция должна быть записана обратно в актуальный ключ.
    const migrated = storage.getItem(STORAGE_KEY);
    expect(migrated).toBeTruthy();
    expect(JSON.parse(migrated as string).version).toBe(194);
  });

  it("создаёт раздел по умолчанию при пустом хранилище", async () => {
    const adapter = new BrowserStorageAdapter(new MemoryStorage());
    const lib = await adapter.loadLibrary();

    expect(lib.version).toBe(194);
    expect(Object.keys(lib.books)).toHaveLength(1);
    const book = lib.books[lib.currentBookId as string];
    expect(book.name).toBe("Мой раздел");
    expect(book.root.nodes).toEqual({});
    expect(book.nextNum).toBe(1);
  });

  it("перенумеровывает блоки при загрузке (renumberBook)", async () => {
    const storage = new MemoryStorage();
    const save = makeV194Save();
    save.books.bABCDEF12.root.nodes.nNODE0001.num = 10;
    save.books.bABCDEF12.root.nodes.nNODE0002.num = 3;
    save.books.bABCDEF12.nextNum = 99;
    storage.setItem(STORAGE_KEY, JSON.stringify(save));

    const adapter = new BrowserStorageAdapter(storage);
    const lib = await adapter.loadLibrary();
    const book = lib.books.bABCDEF12;

    const nums = Object.values(book.root.nodes)
      .map((n) => n.num)
      .sort((a, b) => a - b);
    expect(nums).toEqual([1, 2]);
    expect(book.nextNum).toBe(3);
  });

  it("сохраняет библиотеку в ключ plot_blueprint_v194", async () => {
    const storage = new MemoryStorage();
    const adapter = new BrowserStorageAdapter(storage);
    const lib = await adapter.loadLibrary();
    lib.books[lib.currentBookId as string].name = "Переименовано";

    await adapter.saveLibrary(lib);
    const raw = storage.getItem(STORAGE_KEY);
    expect(raw).toBeTruthy();
    expect(JSON.parse(raw as string).books[lib.currentBookId as string].name).toBe("Переименовано");
  });

  it("экспортирует книгу в legacy-формат и импортирует обратно", async () => {
    const storage = new MemoryStorage();
    const adapter = new BrowserStorageAdapter(storage);
    const lib = await adapter.loadLibrary();
    const bookId = lib.currentBookId as string;
    lib.books[bookId].name = "Экспортируемая";
    lib.books[bookId].status = "frozen";
    await adapter.saveLibrary(lib);

    const exported = await adapter.exportBook(bookId);
    const data = JSON.parse(exported);
    expect(data.format).toBe("plot-blueprint-book");
    expect(data.version).toBe(194);
    expect(data.name).toBe("Экспортируемая");
    expect(data.status).toBe("frozen");
    expect(data.root).toBeTruthy();

    const imported = await adapter.importBook(exported);
    expect(imported.name).toBe("Экспортируемая");
    expect(imported.status).toBe("frozen");
    expect(imported.id).not.toBe(bookId);
  });
});
