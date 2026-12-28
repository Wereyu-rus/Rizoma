import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findNodeInBook, traverseGraph } from "../src/domain/graph";
import { createEmptyLibrary } from "../src/domain/library";
import type { Book, Graph, Library, Node } from "../src/domain/types";
import type { IStorageAdapter } from "../src/storage/IStorageAdapter";
import { normalizeLibrary } from "../src/storage/libraryNormalize";
import { Store } from "../src/state/store";
import {
  MAX_SCENE_VERSIONS,
  deleteSceneVersion,
  makeSnapshot,
  restoreSceneVersion,
  saveSceneVersion,
} from "../src/pro/sceneVersions";

function node(id: string, num: number, text: string, extra: Partial<Node> = {}): Node {
  return { id, num, text, x: num * 100, y: num * 50, w: 240, h: 56, ...extra };
}

function makeLibrary(nodes: Record<string, Node>, edges: Graph["edges"] = []): Library {
  const book: Book = {
    id: "b1",
    name: "Книга",
    status: "progress",
    nextNum: 100,
    pinnedEmojis: [],
    root: { nodes, edges },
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

function collectIds(book: Book): string[] {
  const ids: string[] = [];
  traverseGraph(book.root, (item) => ids.push(item.id));
  return ids;
}

describe("Варианты сцены", () => {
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

  it("сохранить → изменить → восстановить: текст прежний, id, координаты и рёбра целы", async () => {
    const store = new Store();
    await store.init(
      fakeAdapter(
        makeLibrary(
          {
            n1: node("n1", 1, "Начало"),
            n2: node("n2", 2, "Другой"),
          },
          [{ from: "n1", to: "n2" }],
        ),
      ),
    );
    const version = saveSceneVersion(store, "n1", "Черновик", "node", 1234);
    expect(version).toBeTruthy();
    expect(version?.id).toMatch(/^v.{8}$/);
    expect(version?.createdAt).toBe(1234);
    expect(version?.preview).toBe("Начало");

    const current = store.currentGraph().nodes.n1;
    current.text = "Правка";
    current.x = 777;
    current.y = 888;
    store.recordHistory();

    expect(restoreSceneVersion(store, "n1", version!.id)).toBe(true);
    const restored = store.currentGraph().nodes.n1;
    expect(restored.text).toBe("Начало");
    expect(restored.id).toBe("n1");
    expect(restored.x).toBe(777);
    expect(restored.y).toBe(888);
    expect(store.currentGraph().edges).toEqual([{ from: "n1", to: "n2" }]);
    expect(restored.sceneVersions).toHaveLength(1);
  });

  it('scope "node" не трогает child, а "branch" возвращает удалённый вложенный блок с прежним id', async () => {
    const store = new Store();
    await store.init(
      fakeAdapter(
        makeLibrary({
          n1: node("n1", 1, "Ветка", {
            child: {
              nodes: { c1: node("c1", 2, "Дитя") },
              edges: [],
            },
          }),
        }),
      ),
    );
    const nodeVersion = saveSceneVersion(store, "n1", "Только блок", "node", 10)!;
    store.currentGraph().nodes.n1.text = "Новое";
    store.currentGraph().nodes.n1.child!.nodes.c1.text = "Изменено";
    store.recordHistory();

    expect(restoreSceneVersion(store, "n1", nodeVersion.id)).toBe(true);
    expect(store.currentGraph().nodes.n1.text).toBe("Ветка");
    expect(store.currentGraph().nodes.n1.child?.nodes.c1.text).toBe("Изменено");

    const branchVersion = saveSceneVersion(store, "n1", "Вся ветка", "branch", 20)!;
    delete store.currentGraph().nodes.n1.child;
    store.recordHistory();

    expect(restoreSceneVersion(store, "n1", branchVersion.id)).toBe(true);
    const restoredChild = store.currentGraph().nodes.n1.child;
    expect(restoredChild).toBeTruthy();
    expect(Object.keys(restoredChild!.nodes)).toEqual(["c1"]);
    expect(restoredChild!.nodes.c1.id).toBe("c1");
    expect(restoredChild!.nodes.c1.text).toBe("Изменено");
  });

  it("один undo() после восстановления возвращает текст, вариант остаётся в списке", async () => {
    const store = new Store();
    await store.init(fakeAdapter(makeLibrary({ n1: node("n1", 1, "Начало") })));
    const version = saveSceneVersion(store, "n1", "Черновик", "node", 1)!;
    store.currentGraph().nodes.n1.text = "Правка";
    store.recordHistory();

    expect(restoreSceneVersion(store, "n1", version.id)).toBe(true);
    expect(store.currentGraph().nodes.n1.text).toBe("Начало");

    expect(store.undo()).toBe(true);
    const undone = store.currentGraph().nodes.n1;
    expect(undone.text).toBe("Правка");
    expect(undone.sceneVersions).toHaveLength(1);
    expect(undone.sceneVersions?.[0].id).toBe(version.id);
  });

  it("сохранить вариант → undo() нескольких правок → новая правка: вариант на месте", async () => {
    const store = new Store();
    await store.init(fakeAdapter(makeLibrary({ n1: node("n1", 1, "A") })));
    const version = saveSceneVersion(store, "n1", "V1", "node", 1)!;
    store.currentGraph().nodes.n1.text = "B";
    store.recordHistory();
    store.currentGraph().nodes.n1.text = "C";
    store.recordHistory();

    expect(store.undo()).toBe(true);
    expect(store.undo()).toBe(true);
    expect(store.currentGraph().nodes.n1.text).toBe("A");
    expect(store.currentGraph().nodes.n1.sceneVersions?.map((v) => v.id)).toEqual([
      version.id,
    ]);

    store.currentGraph().nodes.n1.text = "D";
    store.recordHistory();
    expect(store.currentGraph().nodes.n1.sceneVersions?.map((v) => v.id)).toEqual([
      version.id,
    ]);
  });

  it("удалить блок → undo(): варианты вернулись", async () => {
    const store = new Store();
    await store.init(
      fakeAdapter(
        makeLibrary({ n1: node("n1", 1, "Текст"), n2: node("n2", 2, "Второй") }),
      ),
    );
    const version = saveSceneVersion(store, "n1", "V1", "node", 1)!;
    store.deleteNode("n1");
    expect(findNodeInBook(store.currentBook(), "n1")).toBeNull();

    expect(store.undo()).toBe(true);
    const found = findNodeInBook(store.currentBook(), "n1");
    expect(found?.node.text).toBe("Текст");
    expect(found?.node.sceneVersions?.map((v) => v.id)).toEqual([version.id]);
  });

  it("удалённый вариант не появляется после undo()", async () => {
    const store = new Store();
    await store.init(fakeAdapter(makeLibrary({ n1: node("n1", 1, "A") })));
    const version = saveSceneVersion(store, "n1", "V1", "node", 1)!;
    store.currentGraph().nodes.n1.text = "B";
    store.recordHistory();
    expect(deleteSceneVersion(store, "n1", version.id)).toBe(true);
    expect(store.currentGraph().nodes.n1.sceneVersions).toEqual([]);
    expect(store.sceneVersionsOf("n1")).toEqual([]);

    expect(store.undo()).toBe(true);
    const restored = store.currentGraph().nodes.n1;
    expect(restored.text).toBe("A");
    expect(restored.sceneVersions ?? []).toEqual([]);
    expect(store.sceneVersionsOf("n1")).toEqual([]);
  });

  it("в снимке нет sceneVersions и view, а лимит равен 20 вариантам", async () => {
    const store = new Store();
    await store.init(
      fakeAdapter(
        makeLibrary({
          n1: node("n1", 1, "Текст", {
            sceneVersions: [
              {
                id: "vold",
                name: "Старый",
                createdAt: 1,
                scope: "node",
                words: 1,
                nodes: 1,
                preview: "Текст",
                snapshot: node("n1", 1, "Старый", { sceneVersions: [] }),
              },
            ],
            child: {
              nodes: { c1: node("c1", 2, "Дитя") },
              edges: [],
              view: { x: 1, y: 2, z: 3 },
            },
          }),
        }),
      ),
    );
    const source = store.currentGraph().nodes.n1;
    const branchSnapshot = makeSnapshot(source, "branch");
    expect("sceneVersions" in branchSnapshot).toBe(false);
    expect(branchSnapshot.child).toBeTruthy();
    expect("view" in branchSnapshot.child!).toBe(false);
    const nodeSnapshot = makeSnapshot(source, "node");
    expect(nodeSnapshot.child).toBeUndefined();
    expect("sceneVersions" in nodeSnapshot).toBe(false);

    store.currentGraph().nodes.n1.sceneVersions = [];
    for (let i = 0; i < MAX_SCENE_VERSIONS; i++) {
      expect(saveSceneVersion(store, "n1", "V" + i, "node", i)).toBeTruthy();
    }
    expect(store.currentGraph().nodes.n1.sceneVersions).toHaveLength(MAX_SCENE_VERSIONS);
    expect(saveSceneVersion(store, "n1", "Лишний", "node", 999)).toBeNull();
    expect(saveSceneVersion(store, "missing", "Нет узла", "node", 999)).toBeNull();
    expect(saveSceneVersion(store, "n1", "   ", "node", 999)).toBeNull();
  });

  it("конфликт id с другой веткой даёт новый id, сохраняет рёбра и уникальность id", async () => {
    const store = new Store();
    await store.init(
      fakeAdapter(
        makeLibrary({
          nA: node("nA", 1, "A", {
            child: {
              nodes: {
                c1: node("c1", 2, "Первое"),
                c2: node("c2", 3, "Второе"),
              },
              edges: [{ from: "c1", to: "c2" }],
            },
          }),
          nB: node("nB", 4, "B"),
        }),
      ),
    );
    const version = saveSceneVersion(store, "nA", "Ветка", "branch", 1)!;
    const nA = store.currentGraph().nodes.nA;
    delete nA.child;
    store.currentGraph().nodes.nB.child = {
      nodes: { c1: node("c1", 5, "Чужое") },
      edges: [],
    };

    expect(restoreSceneVersion(store, "nA", version.id)).toBe(true);
    const restored = store.currentGraph().nodes.nA.child!;
    const newFirst = Object.values(restored.nodes).find((item) => item.text === "Первое");
    const second = Object.values(restored.nodes).find((item) => item.text === "Второе");
    expect(newFirst).toBeTruthy();
    expect(second).toBeTruthy();
    expect(newFirst!.id).not.toBe("c1");
    expect(second!.id).toBe("c2");
    expect(restored.edges).toEqual([{ from: newFirst!.id, to: "c2" }]);
    expect(store.currentGraph().nodes.nB.child?.nodes.c1.id).toBe("c1");
    const ids = collectIds(store.currentBook()!);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("архив → восстановление сохраняет варианты, копирование — нет", async () => {
    const store = new Store();
    await store.init(
      fakeAdapter(makeLibrary({ n1: node("n1", 1, "Текст"), n2: node("n2", 2, "Второй") })),
    );
    const version = saveSceneVersion(store, "n1", "V1", "node", 1)!;
    store.selected = "n1";
    store.archiveSelection();
    const archived = store.library.archive[0];
    const archivedNode = Object.values(archived.fragment.nodes)[0];
    expect(archivedNode.sceneVersions?.map((v) => v.id)).toEqual([version.id]);

    store.restoreArchiveItem(archived.id, 300, 300);
    const restoredNode = Object.values(store.currentGraph().nodes).find(
      (item) => item.text === "Текст" && item.id !== "n1",
    );
    expect(restoredNode).toBeTruthy();
    expect(restoredNode?.sceneVersions?.map((v) => v.id)).toEqual([version.id]);

    store.selected = "n2";
    saveSceneVersion(store, "n2", "V2", "node", 2);
    expect(store.copySelection()).toBe(1);
    const pasted = store.paste(500, 500);
    expect(pasted).toHaveLength(1);
    expect(pasted[0].sceneVersions).toBeUndefined();
  });

  it("JSON round-trip и normalizeLibrary сохраняют варианты и отбрасывают битые записи", () => {
    const valid = {
      id: "v1",
      name: "Валидный",
      createdAt: 50,
      scope: "node",
      words: 2,
      nodes: 1,
      preview: "Привет",
      snapshot: {
        id: "wrong",
        num: 1,
        text: "Привет",
        x: 0,
        y: 0,
        w: 240,
        h: 56,
        child: { nodes: {}, edges: [] },
        sceneVersions: [],
      },
    };
    const lib = makeLibrary({
      n1: {
        ...node("n1", 1, "Текст"),
        sceneVersions: [
          valid,
          null as unknown as never,
          { id: 7, name: "Плохой id", snapshot: {} } as unknown as never,
          { id: "v2", name: "Без снимка" } as unknown as never,
          { id: "v3", name: "Снимок-массив", snapshot: [] } as unknown as never,
        ],
      },
      n2: {
        ...node("n2", 2, "Без поля"),
      },
    });

    const roundTrip = JSON.parse(JSON.stringify(lib)) as Library;
    const normalized = normalizeLibrary(roundTrip);
    const n1 = normalized.books.b1.root.nodes.n1;
    expect(n1.sceneVersions).toHaveLength(1);
    const version = n1.sceneVersions![0];
    expect(version.id).toBe("v1");
    expect(version.snapshot.id).toBe("n1");
    expect("sceneVersions" in version.snapshot).toBe(false);
    expect("child" in version.snapshot).toBe(false);
    const n2 = normalized.books.b1.root.nodes.n2;
    expect("sceneVersions" in n2).toBe(false);
  });
});
