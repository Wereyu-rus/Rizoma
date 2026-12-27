import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nodesInRect } from "../src/domain/graph";
import { createEmptyLibrary } from "../src/domain/library";
import type { Book, Edge, Graph, Library, Node } from "../src/domain/types";
import type { IStorageAdapter } from "../src/storage/IStorageAdapter";
import { Store } from "../src/state/store";

function node(id: string, num: number, x: number, y: number, w = 240, h = 56): Node {
  return { id, num, text: id, x, y, w, h };
}

function makeBook(graph: Graph): Book {
  return {
    id: "b1",
    name: "Test",
    root: graph,
    nextNum: 10,
    status: "progress",
    pinnedEmojis: [],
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

describe("nodesInRect", () => {
  const graph: Graph = {
    nodes: {
      a: node("a", 1, 0, 0),
      b: node("b", 2, 300, 100),
      c: node("c", 3, 500, 0),
    },
    edges: [],
  };

  it("находит узлы в рамке и понимает обратный порядок точек", () => {
    expect(nodesInRect(graph, { x: 10, y: 10 }, { x: 320, y: 120 })).toEqual(["a", "b"]);
    expect(nodesInRect(graph, { x: 320, y: 120 }, { x: 10, y: 10 })).toEqual(["a", "b"]);
  });

  it("учитывает касание границы и пустую область", () => {
    expect(nodesInRect(graph, { x: 240, y: 0 }, { x: 300, y: 56 })).toEqual(["a"]);
    expect(nodesInRect(graph, { x: 1000, y: 1000 }, { x: 1200, y: 1200 })).toEqual([]);
  });
});

describe("Store.moveNodes и deleteNodes", () => {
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
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function setup(edges: Edge[] = []): Promise<Store> {
    const graph: Graph = {
      nodes: {
        a: node("a", 1, 10, 20),
        b: node("b", 2, 100, 200),
        c: node("c", 3, 400, 400),
      },
      edges,
    };
    const lib = createEmptyLibrary();
    lib.books.b1 = makeBook(graph);
    lib.currentBookId = "b1";
    const store = new Store();
    await store.init(fakeAdapter(lib));
    return store;
  }

  it("сдвигает только указанные узлы от исходных координат и не сохраняет", async () => {
    const store = await setup();
    const spy = vi.spyOn(store, "scheduleSave");
    store.moveNodes(
      new Map([
        ["a", { x: 10, y: 20 }],
        ["c", { x: 400, y: 400 }],
      ]),
      15,
      -5,
    );
    const g = store.currentGraph();
    expect(g.nodes.a.x).toBe(25);
    expect(g.nodes.a.y).toBe(15);
    expect(g.nodes.c.x).toBe(415);
    expect(g.nodes.c.y).toBe(395);
    expect(g.nodes.b.x).toBe(100);
    expect(g.nodes.b.y).toBe(200);
    expect(spy).not.toHaveBeenCalled();

    store.moveNodes(new Map([["a", { x: 10, y: 20 }]]), 30, 10);
    expect(g.nodes.a.x).toBe(40);
    expect(g.nodes.a.y).toBe(30);
  });

  it("удаляет группу с рёбрами, сжимает нумерацию и сохраняет один раз", async () => {
    const edges: Edge[] = [
      { from: "a", to: "b" },
      { from: "b", to: "c" },
      { from: "a", to: "c" },
    ];
    const store = await setup(edges);
    store.isSelectMode = true;
    store.selectedNodes = new Set(["a", "b", "missing"]);
    store.selected = "a";
    const spy = vi.spyOn(store, "scheduleSave");

    expect(store.deleteNodes(["a", "b", "missing", "a"])).toBe(2);
    const g = store.currentGraph();
    expect(Object.keys(g.nodes)).toEqual(["c"]);
    expect(g.nodes.c.num).toBe(1);
    expect(g.edges).toEqual([]);
    expect(store.selected).toBeNull();
    expect(Array.from(store.selectedNodes)).toEqual([]);
    expect(spy).toHaveBeenCalledTimes(1);

    expect(store.deleteNodes(["nope"])).toBe(0);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
