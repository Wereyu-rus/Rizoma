// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_EDGE_COLOR, NODE_COLORS, resolveEdgeColor } from "../src/domain/constants";
import { createEmptyLibrary } from "../src/domain/library";
import { STORAGE_KEY } from "../src/domain/constants";
import type { Book, Library } from "../src/domain/types";
import type { IStorageAdapter } from "../src/storage/IStorageAdapter";
import { BrowserStorageAdapter, type StorageLike } from "../src/storage/BrowserStorageAdapter";
import { Store } from "../src/state/store";
import { applyEdgeStyle } from "../src/ui/canvas";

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

function makeLibrary(): Library {
  const book: Book = {
    id: "b1",
    name: "Test",
    status: "progress",
    nextNum: 3,
    pinnedEmojis: [],
    root: {
      nodes: {
        n1: { id: "n1", num: 1, text: "A", x: 0, y: 0, w: 240, h: 56 },
        n2: { id: "n2", num: 2, text: "B", x: 400, y: 0, w: 240, h: 56 },
      },
      edges: [{ from: "n1", to: "n2" }],
    },
  };
  return {
    ...createEmptyLibrary(),
    currentBookId: "b1",
    books: { b1: book },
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

describe("Цвет связей", () => {
  beforeEach(() => {
    vi.stubGlobal("window", {
      localStorage: new MemoryStorage(),
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("applyEdgeStyle пишет path.style.stroke для ключа NODE_COLORS, сброса и неизвестного ключа", () => {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path") as SVGPathElement;
    const red = NODE_COLORS.find((c) => c.key === "red")!;
    const toRgb = (hex: string): string => {
      const n = parseInt(hex.replace("#", ""), 16);
      return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
    };
    applyEdgeStyle(path, { color: "red", thickness: 2, dash: "dashed" });
    expect(path.style.stroke).toBe(toRgb(red.hex));
    expect(path.getAttribute("stroke-width")).toBe("2");
    expect(path.getAttribute("stroke-dasharray")).toBe("10 5");

    applyEdgeStyle(path, { color: "unknown-color" });
    expect(path.style.stroke).toBe(toRgb(DEFAULT_EDGE_COLOR));
    expect(resolveEdgeColor("unknown-color")).toBe(DEFAULT_EDGE_COLOR);

    applyEdgeStyle(path, {});
    expect(path.style.stroke).toBe(toRgb(DEFAULT_EDGE_COLOR));
  });

  it("Store.setEdgeStyle задаёт цвет, сбрасывает через undefined и откатывается в undo", async () => {
    const store = new Store();
    await store.init(fakeAdapter(makeLibrary()));
    const edge = store.currentGraph().edges[0];
    store.setEdgeStyle(edge, { thickness: 2, color: "green" });
    expect(edge.style).toEqual({ thickness: 2, color: "green" });
    expect(store.canUndo()).toBe(true);

    expect(store.undo()).toBe(true);
    const restored = store.currentGraph().edges[0];
    expect(restored.style?.color).toBeUndefined();

    store.redo();
    const redone = store.currentGraph().edges[0];
    expect(redone.style?.color).toBe("green");

    store.setEdgeStyle(redone, { color: undefined });
    expect(redone.style?.color).toBeUndefined();
    expect(redone.style?.thickness).toBe(2);
  });

  it("цвет переживает сохранение, перезапуск и копирование/вставку", async () => {
    const storage = new MemoryStorage();
    const seed = makeLibrary();
    storage.setItem(STORAGE_KEY, JSON.stringify(seed));

    const first = new BrowserStorageAdapter(storage);
    const loaded = await first.loadLibrary();
    loaded.books.b1.root.edges[0].style = { color: "blue" };
    await first.saveLibrary(loaded);

    const second = new BrowserStorageAdapter(storage);
    const reloaded = await second.loadLibrary();
    expect(reloaded.books.b1.root.edges[0].style?.color).toBe("blue");

    const store = new Store();
    await store.init(fakeAdapter(JSON.parse(JSON.stringify(reloaded)) as Library));
    store.isSelectMode = true;
    store.selectedNodes.add("n1");
    store.selectedNodes.add("n2");
    expect(store.copySelection()).toBe(2);
    const pasted = store.paste(100, 100);
    expect(pasted).toHaveLength(2);
    const newIds = new Set(pasted.map((n) => n.id));
    const copiedEdge = store.currentGraph().edges.find(
      (e) => newIds.has(e.from) && newIds.has(e.to),
    );
    expect(copiedEdge?.style?.color).toBe("blue");
  });

  it("выделенная линия остаётся заметной поверх пользовательского цвета", () => {
    const css = readFileSync(join(process.cwd(), "src", "ui", "styles", "base.css"), "utf8");
    expect(css).toMatch(/\.edge\.sel\s*\{[^}]*stroke:var\(--edge-sel\)\s*!important/);
  });
});
