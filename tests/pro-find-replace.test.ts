import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyLibrary } from "../src/domain/library";
import type { Book, Library, Node } from "../src/domain/types";
import type { IStorageAdapter } from "../src/storage/IStorageAdapter";
import { Store } from "../src/state/store";
import { applyReplace, previewReplace } from "../src/pro/findReplace";
import type { ReplaceOptions } from "../src/pro/findReplace";

function node(id: string, num: number, text: string, extra: Partial<Node> = {}): Node {
  return { id, num, text, x: 0, y: 0, w: 240, h: 56, ...extra };
}

function makeLibrary(nodes: Record<string, Node>): Library {
  const book: Book = {
    id: "b1",
    name: "Книга",
    status: "progress",
    nextNum: 100,
    pinnedEmojis: [],
    root: { nodes, edges: [] },
  };
  return { ...createEmptyLibrary(), currentBookId: "b1", books: { b1: book } };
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

const loose = { caseSensitive: false, wholeWord: false };
const opts = (extra: Partial<ReplaceOptions> = {}): ReplaceOptions => ({
  caseSensitive: false,
  wholeWord: false,
  updateTerms: true,
  ...extra,
});

describe("Поиск и замена", () => {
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

  it("previewReplace считает вхождения по вложенным блокам", () => {
    const lib = makeLibrary({
      n1: node("n1", 1, "Кот и кот", {
        child: {
          nodes: {
            n2: node("n2", 2, "кот внутри"),
          },
          edges: [],
        },
      }),
      n3: node("n3", 3, "пёс"),
    });
    const preview = previewReplace(lib.books.b1, "кот", loose);
    expect(preview.total).toBe(3);
    expect(preview.blocks).toBe(2);
    const nested = preview.hits.find((hit) => hit.nodeId === "n2");
    expect(nested?.path).toEqual(["n1"]);
    expect(nested?.count).toBe(1);
    expect(nested?.quotes).toHaveLength(1);
  });

  it("применяет замену только к выбранным блокам", async () => {
    const store = new Store();
    await store.init(
      fakeAdapter(
        makeLibrary({
          n1: node("n1", 1, "Кот и кот"),
          n2: node("n2", 2, "кот"),
        }),
      ),
    );
    const result = applyReplace(store, "кот", "пёс", opts(), new Set(["n1"]));
    expect(result).toEqual({ replaced: 2, blocks: 1 });
    expect(store.currentGraph().nodes.n1.text).toBe("пёс и пёс");
    expect(store.currentGraph().nodes.n2.text).toBe("кот");
  });

  it("меняет pageTitle вместе с текстом", async () => {
    const store = new Store();
    await store.init(
      fakeAdapter(
        makeLibrary({
          n1: node("n1", 1, "без совпадений", { pageTitle: "Старый кот" }),
        }),
      ),
    );
    const result = applyReplace(store, "кот", "лев", opts(), new Set(["n1"]));
    expect(result).toEqual({ replaced: 1, blocks: 1 });
    expect(store.currentGraph().nodes.n1.text).toBe("без совпадений");
    expect(store.currentGraph().nodes.n1.pageTitle).toBe("Старый лев");
  });

  it("updateTerms обновляет и удаляет °-метки, а при отключении не трогает их", async () => {
    const mark = {
      term: "кот",
      targetBookId: "b1",
      targetPath: [],
      targetNodeId: "nTarget",
    };
    const onStore = new Store();
    await onStore.init(
      fakeAdapter(
        makeLibrary({
          n1: node("n1", 1, "кот здесь", { termMarks: [mark] }),
          nTarget: node("nTarget", 2, "Цель"),
        }),
      ),
    );
    applyReplace(onStore, "кот", "котик", opts(), new Set(["n1"]));
    expect(onStore.currentGraph().nodes.n1.text).toBe("котик здесь");
    expect(onStore.currentGraph().nodes.n1.termMarks).toEqual([
      { ...mark, term: "котик" },
    ]);

    const offStore = new Store();
    await offStore.init(
      fakeAdapter(
        makeLibrary({
          n1: node("n1", 2, "кот здесь", { termMarks: [mark] }),
          nTarget: node("nTarget", 3, "Цель"),
        }),
      ),
    );
    applyReplace(
      offStore,
      "кот",
      "котик",
      opts({ updateTerms: false }),
      new Set(["n1"]),
    );
    expect(offStore.currentGraph().nodes.n1.text).toBe("котик здесь");
    expect(offStore.currentGraph().nodes.n1.termMarks).toEqual([mark]);

    const emptyStore = new Store();
    await emptyStore.init(
      fakeAdapter(
        makeLibrary({
          n1: node("n1", 1, "кот", { termMarks: [mark] }),
          nTarget: node("nTarget", 2, "Цель"),
        }),
      ),
    );
    applyReplace(emptyStore, "кот", "котик", opts(), new Set(["n1"]));
    applyReplace(emptyStore, "котик", "", opts(), new Set(["n1"]));
    expect(emptyStore.currentGraph().nodes.n1.text).toBe("");
    expect(emptyStore.currentGraph().nodes.n1.termMarks).toEqual([]);
  });

  it("сливает одинаковые термины после замены, оставляя первую метку", async () => {
    const store = new Store();
    await store.init(
      fakeAdapter(
        makeLibrary({
          n1: node("n1", 1, "кот", {
            termMarks: [
              { term: "кот", targetBookId: "b1", targetPath: [], targetNodeId: "t1" },
              { term: "пёс", targetBookId: "b1", targetPath: [], targetNodeId: "t2" },
            ],
          }),
          t1: node("t1", 2, "Цель 1"),
          t2: node("t2", 3, "Цель 2"),
        }),
      ),
    );
    applyReplace(store, "кот", "пёс", opts(), new Set(["n1"]));
    expect(store.currentGraph().nodes.n1.text).toBe("пёс");
    expect(store.currentGraph().nodes.n1.termMarks).toEqual([
      { term: "пёс", targetBookId: "b1", targetPath: [], targetNodeId: "t1" },
    ]);
  });

  it("пустая замена удаляет слова", async () => {
    const store = new Store();
    await store.init(
      fakeAdapter(makeLibrary({ n1: node("n1", 1, "кот и кот") })),
    );
    const result = applyReplace(store, "кот", "", opts(), new Set(["n1"]));
    expect(result).toEqual({ replaced: 2, blocks: 1 });
    expect(store.currentGraph().nodes.n1.text).toBe(" и ");
  });

  it("не изменяет архив и sceneVersions", async () => {
    const secretSnapshot: Node = node("nOther", 2, "кот в варианте");
    const lib = makeLibrary({
      n1: node("n1", 1, "кот", {
        sceneVersions: [
          {
            id: "v1",
            name: "Вариант",
            createdAt: 1,
            scope: "node",
            words: 3,
            nodes: 1,
            preview: "кот в варианте",
            snapshot: secretSnapshot,
          },
        ],
      }),
    });
    lib.archive.push({
      id: "a1",
      title: "Архив",
      preview: "кот в архиве",
      origin: "Книга",
      fragment: { nodes: { nArch: node("nArch", 1, "кот в архиве") }, edges: [] },
    });
    const store = new Store();
    await store.init(fakeAdapter(lib));
    expect(previewReplace(store.currentBook()!, "кот", loose).total).toBe(1);
    applyReplace(store, "кот", "пёс", opts(), new Set(["n1"]));
    expect(store.currentGraph().nodes.n1.text).toBe("пёс");
    expect(store.currentGraph().nodes.n1.sceneVersions?.[0].snapshot.text).toBe(
      "кот в варианте",
    );
    expect(store.library.archive[0].fragment.nodes.nArch.text).toBe("кот в архиве");
  });

  it("замена в 3 блоках — один undo() возвращает всё, redo() повторяет", async () => {
    const store = new Store();
    await store.init(
      fakeAdapter(
        makeLibrary({
          n1: node("n1", 1, "кот"),
          n2: node("n2", 2, "кот"),
          n3: node("n3", 3, "кот"),
        }),
      ),
    );
    const result = applyReplace(store, "кот", "пёс", opts(), new Set(["n1", "n2", "n3"]));
    expect(result).toEqual({ replaced: 3, blocks: 3 });
    for (const id of ["n1", "n2", "n3"]) {
      expect(store.currentGraph().nodes[id].text).toBe("пёс");
    }

    expect(store.undo()).toBe(true);
    for (const id of ["n1", "n2", "n3"]) {
      expect(store.currentGraph().nodes[id].text).toBe("кот");
    }

    expect(store.redo()).toBe(true);
    for (const id of ["n1", "n2", "n3"]) {
      expect(store.currentGraph().nodes[id].text).toBe("пёс");
    }
  });

  it("ноль замен не добавляет шаг истории", async () => {
    const store = new Store();
    await store.init(
      fakeAdapter(makeLibrary({ n1: node("n1", 1, "пёс") })),
    );
    expect(store.canUndo()).toBe(false);
    expect(applyReplace(store, "кот", "лев", opts(), new Set(["n1"]))).toEqual({
      replaced: 0,
      blocks: 0,
    });
    expect(applyReplace(store, "пёс", "пёс", opts(), new Set(["n1"]))).toEqual({
      replaced: 0,
      blocks: 0,
    });
    expect(store.canUndo()).toBe(false);
    expect(store.currentGraph().nodes.n1.text).toBe("пёс");
  });
});
