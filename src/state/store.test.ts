import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { traverseGraph } from "../domain/graph";
import { createEmptyLibrary } from "../domain/library";
import type { Book, Library, Node } from "../domain/types";
import type { IStorageAdapter } from "../storage/IStorageAdapter";
import { Store } from "./store";

function fakeAdapter(save: (lib: Library) => Promise<void>): IStorageAdapter {
  const lib = createEmptyLibrary();
  return {
    init: async () => {},
    loadLibrary: async () => lib,
    reload: async () => lib,
    saveLibrary: save,
    saveNode: async () => {},
    deleteNode: async () => {},
    search: async () => [],
    exportBook: async () => "",
    importBook: async (): Promise<Book> => {
      throw new Error("не используется");
    },
  };
}

describe("Store.doSave — обработка ошибок сохранения (#3)", () => {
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

  it("уведомляет об ошибке сохранения и делает ретрай", async () => {
    const store = new Store();
    const errors: string[] = [];
    store.onSaveError = (m) => errors.push(m);

    let attempts = 0;
    const adapter = fakeAdapter(async () => {
      attempts += 1;
      throw new Error("FOREIGN KEY constraint failed");
    });

    await store.init(adapter);
    await store.saveNow();

    expect(attempts).toBe(1);
    expect(errors).toEqual(["FOREIGN KEY constraint failed"]);

    // Ретрай с паузой 500 мс.
    await vi.advanceTimersByTimeAsync(500);
    expect(attempts).toBe(2);
    expect(errors).toHaveLength(2);
  });

  it("не бросает исключение наружу и не уведомляет при успехе", async () => {
    const store = new Store();
    const errors: string[] = [];
    store.onSaveError = (m) => errors.push(m);

    let attempts = 0;
    const adapter = fakeAdapter(async () => {
      attempts += 1;
    });

    await store.init(adapter);
    await expect(store.saveNow()).resolves.toBeUndefined();

    expect(attempts).toBe(1);
    expect(errors).toHaveLength(0);
  });
});

describe("Store — копирование/вставка без дыр в нумерации (#17)", () => {
  beforeEach(() => {
    vi.stubGlobal("window", {
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const node = (id: string, num: number): Node => ({
    id,
    num,
    text: id,
    x: 0,
    y: 0,
    w: 200,
    h: 56,
  });

  it("копирование блока с вложенными и вставка дают номера 1..N без пропусков", async () => {
    const store = new Store();
    await store.init(fakeAdapter(async () => {}));

    const parent = node("a", 1);
    parent.child = {
      nodes: { c1: node("c1", 2), c2: node("c2", 3) },
      edges: [],
    };
    const sibling = node("b", 4);
    const book: Book = {
      id: "b1",
      name: "Test",
      root: { nodes: { a: parent, b: sibling }, edges: [] },
      nextNum: 5,
      status: "progress",
      pinnedEmojis: [],
    };
    store.library.books = { b1: book };
    store.library.currentBookId = "b1";
    store.path = [];

    store.selected = "a";
    store.isSelectMode = false;
    expect(store.copySelection()).toBe(1);

    store.selected = null;
    store.paste(0, 0);

    const nums: number[] = [];
    traverseGraph(book.root, (n) => nums.push(n.num));
    nums.sort((x, y) => x - y);
    expect(nums).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
});
