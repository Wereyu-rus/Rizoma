import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findNodeInBook } from "../src/domain/graph";
import { createEmptyLibrary } from "../src/domain/library";
import type { Book, Library, Node } from "../src/domain/types";
import type { IStorageAdapter } from "../src/storage/IStorageAdapter";
import { Store } from "../src/state/store";
import { collectWiki, createTermCard, filterWiki, termKey } from "../src/pro/wiki";
import type { WikiEntry } from "../src/pro/wiki";

function node(id: string, num: number, text: string, extra: Partial<Node> = {}): Node {
  return { id, num, text, x: 0, y: 0, w: 240, h: 56, ...extra };
}

function makeLibrary(): Library {
  const book: Book = {
    id: "b1",
    name: "Мир",
    status: "progress",
    nextNum: 10,
    pinnedEmojis: [],
    root: {
      nodes: {
        nHero: node("nHero", 1, "Герой"),
        nNote: node("nNote", 2, "Герой и лес", {
          termMarks: [
            { term: "Герой", targetBookId: "b1", targetPath: [], targetNodeId: "nHero" },
            { term: "Лес", targetBookId: "b1", targetPath: [], targetNodeId: "nGone" },
            { term: "Тень", targetBookId: "b1", targetPath: [], targetNodeId: "nGone" },
          ],
          child: {
            nodes: {
              nInner: node("nInner", 3, "герой в лесу и герой", {
                termMarks: [
                  { term: "герой", targetBookId: "b1", targetPath: [], targetNodeId: "nHero" },
                  { term: "лес", targetBookId: "b1", targetPath: [], targetNodeId: "nGone" },
                ],
              }),
            },
            edges: [],
          },
        }),
      },
      edges: [],
    },
  };
  const other: Book = {
    id: "b2",
    name: "Другой",
    status: "progress",
    nextNum: 5,
    pinnedEmojis: [],
    root: {
      nodes: {
        nOther: node("nOther", 1, "Мир"),
      },
      edges: [],
    },
  };
  return {
    ...createEmptyLibrary(),
    currentBookId: "b1",
    books: { b1: book, b2: other },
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

function findEntry(entries: WikiEntry[], key: string): WikiEntry {
  const entry = entries.find((item) => item.key === key);
  if (!entry) throw new Error("entry not found: " + key);
  return entry;
}

describe("Справочник мира", () => {
  beforeEach(() => {
    vi.stubGlobal("window", {
      localStorage: {
        getItem: () => null,
        setItem: () => {},
        removeItem: () => {},
      },
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("termKey нормализует пробелы, регистр и Unicode", () => {
    expect(termKey("  Герой ")).toBe("герой");
    expect(termKey("e\u0301")).toBe("\u00e9");
  });

  it("собирает термины из вложенных уровней и объединяет разные регистры", () => {
    const lib = makeLibrary();
    const entries = collectWiki(lib, lib.books.b1);
    const heroEntries = entries.filter((entry) => entry.key === "герой");
    expect(heroEntries).toHaveLength(1);
    const hero = heroEntries[0];
    expect(hero.term).toBe("Герой");
    const nested = hero.mentions.find((mention) => mention.loc.nodeId === "nInner");
    expect(nested).toBeTruthy();
    expect(nested?.loc.path).toEqual(["nNote"]);
    expect(nested?.count).toBe(2);
    expect(nested?.marked).toBe(true);
    expect(nested?.quotes.length).toBeLessThanOrEqual(3);
  });

  it("карточка-цель не считает сама себя упоминанием", () => {
    const lib = makeLibrary();
    const hero = findEntry(collectWiki(lib, lib.books.b1), "герой");
    expect(hero.target).toEqual({ bookId: "b1", path: [], nodeId: "nHero" });
    expect(hero.mentions.some((mention) => mention.loc.nodeId === "nHero")).toBe(false);
    expect(hero.mentions.map((mention) => mention.loc.nodeId).sort()).toEqual([
      "nInner",
      "nNote",
    ]);
  });

  it("удалённая цель даёт target === null (сирота)", () => {
    const lib = makeLibrary();
    const forest = findEntry(collectWiki(lib, lib.books.b1), "лес");
    expect(forest.target).toBeNull();
  });

  it("цель в другой книге считается связанной", () => {
    const lib = makeLibrary();
    const note = lib.books.b1.root.nodes.nNote;
    note.termMarks = [
      ...(note.termMarks ?? []),
      { term: "Мир", targetBookId: "b2", targetPath: [], targetNodeId: "nOther" },
    ];
    const world = findEntry(collectWiki(lib, lib.books.b1), "мир");
    expect(world.target).toEqual({ bookId: "b2", path: [], nodeId: "nOther" });
  });

  it("метка без слова в тексте попадает в упоминания с count: 0 и marked: true", () => {
    const lib = makeLibrary();
    const shadow = findEntry(collectWiki(lib, lib.books.b1), "тень");
    expect(shadow.mentions).toHaveLength(1);
    expect(shadow.mentions[0].loc.nodeId).toBe("nNote");
    expect(shadow.mentions[0].count).toBe(0);
    expect(shadow.mentions[0].marked).toBe(true);
    expect(shadow.mentions[0].quotes).toEqual([]);
  });

  it("filterWiki фильтрует по вкладке и подстроке термина", () => {
    const lib = makeLibrary();
    const entries = collectWiki(lib, lib.books.b1);
    expect(filterWiki(entries, "orphan", "").every((entry) => entry.target === null)).toBe(true);
    expect(filterWiki(entries, "linked", "").every((entry) => entry.target !== null)).toBe(true);
    expect(filterWiki(entries, "all", "ЛЕС").map((entry) => entry.key)).toEqual(["лес"]);
    expect(filterWiki(entries, "all", "неттакого")).toEqual([]);
  });

  it("createTermCard перепривязывает все метки и откатывается одним undo()", async () => {
    const store = new Store();
    await store.init(fakeAdapter(makeLibrary()));
    const entry = findEntry(collectWiki(store.library, store.currentBook()!), "лес");
    const created = createTermCard(store, entry);
    expect(created).toBeTruthy();
    expect(created?.text).toBe("Лес");
    expect(findNodeInBook(store.currentBook(), created!.id)).toBeTruthy();

    const book = store.currentBook()!;
    const noteMark = book.root.nodes.nNote.termMarks?.find((m) => termKey(m.term) === "лес");
    const innerMark = book.root.nodes.nNote.child?.nodes.nInner.termMarks?.find(
      (m) => termKey(m.term) === "лес",
    );
    expect(noteMark?.targetNodeId).toBe(created!.id);
    expect(noteMark?.targetBookId).toBe("b1");
    expect(noteMark?.targetPath).toEqual([]);
    expect(innerMark?.targetNodeId).toBe(created!.id);
    expect(innerMark?.targetBookId).toBe("b1");
    expect(innerMark?.targetPath).toEqual([]);

    expect(store.undo()).toBe(true);
    expect(findNodeInBook(store.currentBook(), created!.id)).toBeNull();
    const restoredBook = store.currentBook()!;
    const restoredNote = restoredBook.root.nodes.nNote.termMarks?.find(
      (m) => termKey(m.term) === "лес",
    );
    const restoredInner = restoredBook.root.nodes.nNote.child?.nodes.nInner.termMarks?.find(
      (m) => termKey(m.term) === "лес",
    );
    expect(restoredNote?.targetNodeId).toBe("nGone");
    expect(restoredInner?.targetNodeId).toBe("nGone");

    const linked = findEntry(collectWiki(store.library, restoredBook), "герой");
    expect(createTermCard(store, linked)).toBeNull();
  });
});
