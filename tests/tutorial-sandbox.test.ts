import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLIPBOARD_KEY } from "../src/domain/constants";
import { createEmptyLibrary } from "../src/domain/library";
import type { Book, Library } from "../src/domain/types";
import type { IStorageAdapter } from "../src/storage/IStorageAdapter";
import { Store } from "../src/state/store";
import { t } from "../src/i18n";

class MemoryStorage {
  map = new Map<string, string>();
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

class RecordingAdapter implements IStorageAdapter {
  lib: Library;
  saves: string[] = [];
  failSave = false;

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
  async saveLibrary(lib: Library): Promise<void> {
    if (this.failSave) throw new Error("disk full");
    this.saves.push(JSON.stringify(lib));
  }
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
    name: "Моя библиотека",
    status: "progress",
    nextNum: 2,
    pinnedEmojis: [],
    root: {
      nodes: {
        n1: { id: "n1", num: 1, text: "Реальный блок", x: 0, y: 0, w: 240, h: 56 },
      },
      edges: [],
    },
  };
  return { ...createEmptyLibrary(), currentBookId: "b1", books: { b1: book } };
}

let storage: MemoryStorage;

function stubWindow(): void {
  storage = new MemoryStorage();
  vi.stubGlobal("window", {
    localStorage: storage,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
  });
}

describe("Песочница обучения", () => {
  beforeEach(() => {
    stubWindow();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("beginSandbox сохраняет библиотеку, подменяет её в памяти и сбрасывает историю/выделение", async () => {
    const adapter = new RecordingAdapter(makeLibrary());
    const store = new Store();
    await store.init(adapter);
    const originalLibrary = store.library;
    store.view = { x: 55, y: 66, z: 1.5 };
    store.path = [];
    store.selected = "n1";
    store.selectedNodes.add("n1");
    store.library.books.b1.root.nodes.n1.text = "изменено до обучения";
    store.scheduleSave();

    const ok = await store.beginSandbox();
    expect(ok).toBe(true);
    expect(store.isSandbox).toBe(true);
    expect(adapter.saves).toHaveLength(1);
    expect(JSON.parse(adapter.saves[0]).books.b1.root.nodes.n1.text).toBe(
      "изменено до обучения",
    );
    expect(store.library).not.toBe(originalLibrary);
    expect(store.currentBook()?.name).toBe(t("tutorial.sectionName"));
    expect(store.selected).toBeNull();
    expect(store.selectedNodes.size).toBe(0);
    expect(store.canUndo()).toBe(false);
    expect(store.clipboard).toBeNull();
  });

  it("beginSandbox отказывает, если сохранить изменения не удалось", async () => {
    vi.useFakeTimers();
    const adapter = new RecordingAdapter(makeLibrary());
    const store = new Store();
    await store.init(adapter);
    const original = store.library;
    store.library.books.b1.root.nodes.n1.text = "несохранённое";
    store.scheduleSave();
    adapter.failSave = true;

    const ok = await store.beginSandbox();
    expect(ok).toBe(false);
    expect(store.isSandbox).toBe(false);
    expect(store.library).toBe(original);
    expect(store.currentBook()?.root.nodes.n1.text).toBe("несохранённое");
    vi.clearAllTimers();
  });

  it("в песочнице scheduleSave/doSave/persistClipboard/reloadFromDisk ничего не делают", async () => {
    const adapter = new RecordingAdapter(makeLibrary());
    const store = new Store();
    await store.init(adapter);
    storage.setItem(CLIPBOARD_KEY, "original-clipboard");
    await store.beginSandbox();
    expect(adapter.saves).toHaveLength(1);

    const created = store.createNode(10, 10);
    store.selected = created.id;
    store.copySelection();
    store.scheduleSave();
    store.navigateTo([]);
    await store.saveNow();
    await store.reloadFromDisk();

    expect(adapter.saves).toHaveLength(1);
    expect(storage.getItem(CLIPBOARD_KEY)).toBe("original-clipboard");
    expect(store.isSandbox).toBe(true);
    expect(store.currentGraph().nodes[created.id]).toBeTruthy();
  });

  it("поиск в песочнице ищет по учебной библиотеке без адаптера и не видит реальные заметки", async () => {
    const adapter = new RecordingAdapter(makeLibrary());
    const spy = vi.spyOn(adapter, "search");
    const store = new Store();
    await store.init(adapter);
    await store.beginSandbox();
    const created = store.createNode(10, 10);
    created.text = "учебный маяк";
    created.icon = "star";
    store.recordEdit(created, "text");
    store.library.currentPath = [];
    const word = await store.search({ text: "маяк", scope: "book" });
    expect(word.map((r) => r.nodeId)).toEqual([created.id]);
    const emoji = await store.search({ emoji: "⭐", scope: "book" });
    expect(emoji.map((r) => r.nodeId)).toEqual([created.id]);
    const real = await store.search({ text: "Реальный блок", scope: "all" });
    expect(real).toEqual([]);
    expect(spy).not.toHaveBeenCalled();
    expect(store.library.currentPath).toEqual([]);
  });

  it("endSandbox возвращает library/path/view/clipboard и сбрасывает историю", async () => {
    const adapter = new RecordingAdapter(makeLibrary());
    const store = new Store();
    await store.init(adapter);
    const originalLibrary = store.library;
    const originalView = { x: 55, y: 66, z: 1.5 };
    const originalClipboard = {
      nodes: { c1: { id: "c1", num: 0, text: "clip", x: 0, y: 0, w: 240, h: 56 } },
      edges: [],
    };
    store.view = { ...originalView };
    store.clipboard = originalClipboard;
    await store.beginSandbox();

    store.createNode(10, 10);
    store.createNode(20, 20);
    expect(store.canUndo()).toBe(true);
    store.endSandbox();

    expect(store.isSandbox).toBe(false);
    expect(store.library).toBe(originalLibrary);
    expect(store.currentBook()?.root.nodes.n1.text).toBe("Реальный блок");
    expect(store.view).toEqual(originalView);
    expect(store.clipboard).toBe(originalClipboard);
    expect(store.canUndo()).toBe(false);
    expect(adapter.saves).toHaveLength(1);
  });
});
