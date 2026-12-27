import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyLibrary } from "../src/domain/library";
import type { Book, Library, Node } from "../src/domain/types";
import type { IStorageAdapter } from "../src/storage/IStorageAdapter";
import { HISTORY_LIMIT, HistoryStack, TEXT_COALESCE_MS } from "../src/state/history";
import { Store } from "../src/state/store";

function harness(initial: Record<string, unknown> | string) {
  let state = typeof initial === "string" ? initial : JSON.stringify(initial);
  const stack = new HistoryStack(() => state);
  return {
    stack,
    set(next: Record<string, unknown> | string): void {
      state = typeof next === "string" ? next : JSON.stringify(next);
    },
  };
}

describe("HistoryStack", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("записывает снимки, откатывает и повторяет", () => {
    const h = harness({ v: 1 });
    h.set({ v: 2 });
    h.stack.record();
    h.set({ v: 3 });
    h.stack.record();

    expect(h.stack.canUndo()).toBe(true);
    expect(h.stack.undo()).toBe('{"v":2}');
    expect(h.stack.canRedo()).toBe(true);
    expect(h.stack.undo()).toBe('{"v":1}');
    expect(h.stack.undo()).toBeNull();

    expect(h.stack.redo()).toBe('{"v":2}');
    expect(h.stack.redo()).toBe('{"v":3}');
    expect(h.stack.redo()).toBeNull();
  });

  it("пропускает одинаковые снимки", () => {
    const h = harness({ v: 1 });
    h.stack.record();
    h.stack.record();
    expect(h.stack.canUndo()).toBe(false);
  });

  it("очищает redo при новом действии", () => {
    const h = harness({ v: 1 });
    h.set({ v: 2 });
    h.stack.record();
    h.set({ v: 3 });
    h.stack.record();
    expect(h.stack.undo()).toBe('{"v":2}');
    expect(h.stack.canRedo()).toBe(true);

    h.set({ v: 4 });
    h.stack.record();
    expect(h.stack.canRedo()).toBe(false);
    expect(h.stack.undo()).toBe('{"v":2}');
    expect(h.stack.undo()).toBe('{"v":1}');
  });

  it("ограничивает историю HISTORY_LIMIT шагами", () => {
    const h = harness({ v: 0 });
    for (let i = 1; i <= HISTORY_LIMIT + 5; i++) {
      h.set({ v: i });
      h.stack.record();
    }
    let steps = 0;
    while (h.stack.undo() !== null) steps++;
    expect(steps).toBe(HISTORY_LIMIT);
  });

  it("coalesce-ит ввод с одинаковым ключом за 600 мс", () => {
    vi.useFakeTimers();
    const h = harness({ text: "" });
    h.set({ text: "a" });
    h.stack.record("book:path:n1:text");
    vi.advanceTimersByTime(100);
    h.set({ text: "ab" });
    h.stack.record("book:path:n1:text");

    expect(h.stack.undo()).toBe('{"text":""}');
    expect(h.stack.redo()).toBe('{"text":"ab"}');
  });

  it("начинает новый шаг после паузы 600 мс", () => {
    vi.useFakeTimers();
    const h = harness({ text: "" });
    h.set({ text: "a" });
    h.stack.record("k");
    vi.advanceTimersByTime(TEXT_COALESCE_MS);
    h.set({ text: "ab" });
    h.stack.record("k");

    expect(h.stack.undo()).toBe('{"text":"a"}');
    expect(h.stack.undo()).toBe('{"text":""}');
  });

  it("начинает новый шаг при смене ключа и после flush", () => {
    vi.useFakeTimers();
    const h = harness({ text: "" });
    h.set({ text: "a" });
    h.stack.record("k1");
    h.set({ text: "ab" });
    h.stack.record("k1");
    h.set({ text: "abc" });
    h.stack.record("k2");

    expect(h.stack.undo()).toBe('{"text":"ab"}');
    h.stack.redo();
    h.stack.flush();
    h.set({ text: "abcd" });
    h.stack.record("k2");
    expect(h.stack.undo()).toBe('{"text":"abc"}');
    expect(h.stack.undo()).toBe('{"text":"ab"}');
    expect(h.stack.undo()).toBe('{"text":""}');
  });

  it("reset задаёт новую базовую точку и очищает историю", () => {
    const h = harness({ v: 1 });
    h.set({ v: 2 });
    h.stack.record();
    h.stack.reset();
    expect(h.stack.canUndo()).toBe(false);
    expect(h.stack.canRedo()).toBe(false);

    h.set({ v: 3 });
    h.stack.record();
    expect(h.stack.undo()).toBe('{"v":2}');
    expect(h.stack.undo()).toBeNull();
  });

  it("dispose снимает таймер coalesce", () => {
    vi.useFakeTimers();
    const h = harness({ text: "" });
    h.set({ text: "a" });
    h.stack.record("k");
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    h.stack.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
});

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

async function setupStore(): Promise<Store> {
  const lib = createEmptyLibrary();
  const node: Node = { id: "n1", num: 1, text: "", x: 10, y: 20, w: 200, h: 56 };
  const book: Book = {
    id: "b1",
    name: "Test",
    root: { nodes: { n1: node }, edges: [] },
    nextNum: 2,
    status: "progress",
    pinnedEmojis: [],
  };
  lib.books = { b1: book };
  lib.currentBookId = "b1";
  const store = new Store();
  await store.init(fakeAdapter(lib));
  return store;
}

describe("Store — Undo / Redo", () => {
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

  it("coalesce-ит ввод в один шаг и откатывает текст", async () => {
    const store = await setupStore();
    const node = store.currentBook()!.root.nodes.n1;
    node.text = "H";
    store.recordEdit(node, "text");
    vi.advanceTimersByTime(100);
    node.text = "He";
    store.recordEdit(node, "text");

    expect(store.canUndo()).toBe(true);
    expect(store.undo()).toBe(true);
    expect(store.currentBook()!.root.nodes.n1.text).toBe("");
    expect(store.canUndo()).toBe(false);
    expect(store.canRedo()).toBe(true);
    expect(store.redo()).toBe(true);
    expect(store.currentBook()!.root.nodes.n1.text).toBe("He");
  });

  it("откатывает геометрию, сохраняя камеру и сбрасывая выделение", async () => {
    const store = await setupStore();
    const node = store.currentBook()!.root.nodes.n1;
    store.view = { x: 33, y: 44, z: 1.25 };
    store.flushHistory();
    store.moveNodes(new Map([["n1", { x: node.x, y: node.y }]]), 50, 25);
    store.recordHistory();
    expect(store.currentBook()!.root.nodes.n1.x).toBe(60);
    expect(store.currentBook()!.root.nodes.n1.y).toBe(45);

    store.selected = "n1";
    store.selectedEdge = { from: "n1", to: "n1" };
    store.selectedNodes.add("n1");
    store.isSelectMode = true;

    expect(store.undo()).toBe(true);
    const restored = store.currentBook()!.root.nodes.n1;
    expect(restored.x).toBe(10);
    expect(restored.y).toBe(20);
    expect(store.view).toEqual({ x: 33, y: 44, z: 1.25 });
    expect(store.selected).toBeNull();
    expect(store.selectedEdge).toBeNull();
    expect(store.selectedNodes.size).toBe(0);
    expect(store.isSelectMode).toBe(false);
  });

  it("не записывает в историю одну только камеру", async () => {
    const store = await setupStore();
    store.view = { x: 500, y: 400, z: 2 };
    store.saveView();
    store.recordHistory();
    expect(store.canUndo()).toBe(false);
  });

  it("откатывает дискретные мутации и сбрасывает историю шаблоном", async () => {
    const store = await setupStore();
    store.setNodeColor("n1", "red");
    expect(store.currentBook()!.root.nodes.n1.color).toBe("red");
    expect(store.undo()).toBe(true);
    expect(store.currentBook()!.root.nodes.n1.color).toBeUndefined();

    store.setNodeColor("n1", "blue");
    expect(store.canUndo()).toBe(true);
    store.applyTemplate("novel");
    expect(store.canUndo()).toBe(false);
    expect(store.canRedo()).toBe(false);
  });

  it("resetHistory отключает откат и повтор", async () => {
    const store = await setupStore();
    const node = store.currentBook()!.root.nodes.n1;
    node.text = "x";
    store.recordEdit(node, "text");
    expect(store.canUndo()).toBe(true);
    store.resetHistory();
    expect(store.canUndo()).toBe(false);
    expect(store.canRedo()).toBe(false);
  });
});
