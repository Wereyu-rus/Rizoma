import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyLibrary } from "../src/domain/library";
import type { Book, Library } from "../src/domain/types";
import type { IStorageAdapter } from "../src/storage/IStorageAdapter";
import { normalizeLibrary } from "../src/storage/libraryNormalize";
import { Store } from "../src/state/store";

class RecordingAdapter implements IStorageAdapter {
  lib: Library;
  saves: string[] = [];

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
    name: "Test",
    status: "progress",
    nextNum: 3,
    pinnedEmojis: [],
    root: {
      nodes: {
        n1: { id: "n1", num: 1, text: "A", x: 10, y: 20, w: 240, h: 56 },
        n2: { id: "n2", num: 2, text: "B", x: 400, y: 20, w: 240, h: 56 },
      },
      edges: [{ from: "n1", to: "n2", style: { color: "orange" } }],
    },
  };
  return { ...createEmptyLibrary(), currentBookId: "b1", books: { b1: book } };
}

function stubWindow(): void {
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

describe("Пользовательские шаблоны", () => {
  let adapter: RecordingAdapter;
  let store: Store;

  beforeEach(async () => {
    stubWindow();
    adapter = new RecordingAdapter(makeLibrary());
    store = new Store();
    await store.init(adapter);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("нормализация: не-массив userTemplates превращается в []", () => {
    const lib = createEmptyLibrary();
    (lib as unknown as { userTemplates: unknown }).userTemplates = { broken: true };
    const out = normalizeLibrary(lib);
    expect(Array.isArray(out.userTemplates)).toBe(true);
    expect(out.userTemplates).toEqual([]);

    const lib2 = createEmptyLibrary();
    (lib2 as unknown as { userTemplates: unknown }).userTemplates = null;
    expect(normalizeLibrary(lib2).userTemplates).toEqual([]);
  });

  it("saveSelectionAsTemplate сохраняет фрагмент с нормализованными координатами и не входит в undo", async () => {
    store.selected = "n1";
    const before = snapshot(store);
    const tpl = store.saveSelectionAsTemplate("Мой блок");
    expect(tpl).not.toBeNull();
    expect(tpl!.name).toBe("Мой блок");
    expect(tpl!.id).toBeTruthy();
    expect(tpl!.createdAt).toBeGreaterThan(0);
    const nodes = Object.values(tpl!.fragment.nodes);
    expect(nodes).toHaveLength(1);
    expect(nodes[0].x).toBe(0);
    expect(nodes[0].y).toBe(0);
    expect(nodes[0].num).toBe(0);
    expect(store.library.userTemplates).toHaveLength(1);
    expect(store.canUndo()).toBe(false);
    expect(store.library.books).toEqual(before);

    await store.saveNow();
    expect(adapter.saves).toHaveLength(1);
    const persisted = JSON.parse(adapter.saves[0]) as Library;
    expect(persisted.userTemplates?.[0].name).toBe("Мой блок");
    expect(persisted.userTemplates?.[0].fragment.nodes).toBeTruthy();
  });

  it("saveSelectionAsTemplate без выделения и с пустым именем возвращает null", () => {
    expect(store.saveSelectionAsTemplate("Имя")).toBeNull();
    store.selected = "n1";
    expect(store.saveSelectionAsTemplate("   ")).toBeNull();
  });

  it("saveSelectionAsTemplate из мультивыделения сохраняет связи и цвет рёбер", () => {
    store.isSelectMode = true;
    store.selectedNodes.add("n1");
    store.selectedNodes.add("n2");
    const tpl = store.saveSelectionAsTemplate("Пара");
    expect(tpl).not.toBeNull();
    expect(Object.keys(tpl!.fragment.nodes)).toHaveLength(2);
    expect(tpl!.fragment.edges).toHaveLength(1);
    expect(tpl!.fragment.edges[0].style?.color).toBe("orange");
  });

  it("saveTextAsTemplate создаёт одно-блочный шаблон с текстом", () => {
    const tpl = store.saveTextAsTemplate("  Заметка  ", "Текст заметки");
    expect(tpl).not.toBeNull();
    expect(tpl!.name).toBe("Заметка");
    const nodes = Object.values(tpl!.fragment.nodes);
    expect(nodes).toHaveLength(1);
    expect(nodes[0].text).toBe("Текст заметки");
    expect(nodes[0].x).toBe(0);
    expect(nodes[0].y).toBe(0);
    expect(store.saveTextAsTemplate("", "x")).toBeNull();
  });

  it("insertUserTemplate вставляет через insertGraph, сохраняет стиль рёбер и откатывается", () => {
    store.isSelectMode = true;
    store.selectedNodes.add("n1");
    store.selectedNodes.add("n2");
    const tpl = store.saveSelectionAsTemplate("Пара")!;
    store.isSelectMode = false;
    store.selectedNodes.clear();

    const inserted = store.insertUserTemplate(tpl.id, 200, 300);
    expect(inserted).toHaveLength(2);
    expect(inserted[0].id).not.toBe("n1");
    expect(store.currentGraph().edges).toHaveLength(2);
    const newEdge = store.currentGraph().edges[1];
    expect(newEdge.style?.color).toBe("orange");
    expect(store.insertUserTemplate("missing", 0, 0)).toEqual([]);
    expect(store.canUndo()).toBe(true);
    expect(store.undo()).toBe(true);
    expect(store.currentGraph().edges).toHaveLength(1);
  });

  it("deleteUserTemplate удаляет шаблон и не создаёт шаг undo", () => {
    const tpl = store.saveTextAsTemplate("Удаляемый", "x")!;
    const undoBefore = store.canUndo();
    store.deleteUserTemplate(tpl.id);
    expect(store.library.userTemplates).toEqual([]);
    expect(store.canUndo()).toBe(undoBefore);
  });
});

function snapshot(store: Store): unknown {
  return JSON.parse(JSON.stringify(store.library.books)) as unknown;
}
