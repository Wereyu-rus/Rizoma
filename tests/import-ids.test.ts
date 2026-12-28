import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { STORAGE_KEY } from "../src/domain/constants";
import type { Graph, Library, Node, TermMark } from "../src/domain/types";
import { BrowserStorageAdapter, type StorageLike } from "../src/storage/BrowserStorageAdapter";
import type { IStorageAdapter } from "../src/storage/IStorageAdapter";
import { TauriStorageAdapter } from "../src/storage/TauriStorageAdapter";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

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

interface InvokeState {
  raw: string;
  saveCount: number;
  calls: { cmd: string; args?: Record<string, unknown> }[];
}

let state: InvokeState;

function duplicateNodeKey(lib: Library): string | null {
  const seen = new Set<string>();
  let duplicate: string | null = null;
  const walk = (g: Graph | undefined): void => {
    if (!g || !g.nodes) return;
    for (const [key, node] of Object.entries(g.nodes)) {
      if (seen.has(key)) duplicate = duplicate ?? key;
      seen.add(key);
      if (node && node.child) walk(node.child);
    }
  };
  for (const book of Object.values(lib.books || {})) walk(book.root);
  return duplicate;
}

function installInvoke(): void {
  (invoke as Mock).mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
    state.calls.push({ cmd, args });
    switch (cmd) {
      case "migrate":
        return undefined;
      case "load_library":
        return state.raw;
      case "save_library": {
        const json = String(args?.json ?? "");
        const lib = JSON.parse(json) as Library;
        if (duplicateNodeKey(lib)) {
          throw new Error("UNIQUE constraint failed: nodes.id");
        }
        state.raw = json;
        state.saveCount += 1;
        return undefined;
      }
      default:
        throw new Error("unexpected command: " + cmd);
    }
  });
}

function makeLibrary(): Library {
  return {
    version: 194,
    currentBookId: "bOrig",
    books: {
      bOrig: {
        id: "bOrig",
        name: "Роман",
        root: {
          nodes: {
            nConflict: {
              id: "nConflict",
              num: 1,
              text: "Конфликт",
              x: 10,
              y: 20,
              w: 240,
              h: 56,
              icon: "👑",
            },
            nPage: {
              id: "nPage",
              num: 2,
              text: "Герой идёт",
              x: 300,
              y: 20,
              w: 252,
              h: 84,
              type: "page",
              pageTitle: "Заметка",
              termMarks: [
                { term: "герой", targetBookId: "bOrig", targetPath: [], targetNodeId: "nConflict" },
                {
                  term: "внешний",
                  targetBookId: "bOther",
                  targetPath: ["oldAncestor"],
                  targetNodeId: "nExternal",
                },
              ],
              sceneVersions: [
                {
                  id: "vOld1",
                  name: "Вариант",
                  createdAt: 123,
                  scope: "branch",
                  words: 2,
                  nodes: 2,
                  preview: "Старый текст",
                  snapshot: {
                    id: "nPage",
                    num: 2,
                    text: "Старый текст",
                    x: 0,
                    y: 0,
                    w: 252,
                    h: 84,
                    termMarks: [
                      {
                        term: "герой",
                        targetBookId: "bOrig",
                        targetPath: [],
                        targetNodeId: "nConflict",
                      },
                      {
                        term: "вложенный",
                        targetBookId: "bOrig",
                        targetPath: ["nPage"],
                        targetNodeId: "nChild",
                      },
                    ],
                    child: {
                      nodes: {
                        nChild: {
                          id: "nChild",
                          num: 3,
                          text: "Вложенный в снимке",
                          x: 0,
                          y: 0,
                          w: 240,
                          h: 56,
                        },
                      },
                      edges: [],
                    },
                  },
                },
              ],
              child: {
                nodes: {
                  nChild: {
                    id: "nChild",
                    num: 3,
                    text: "Вложенный",
                    x: 0,
                    y: 0,
                    w: 240,
                    h: 56,
                    termMarks: [
                      {
                        term: "вложенный",
                        targetBookId: "bOrig",
                        targetPath: ["nPage"],
                        targetNodeId: "nConflict",
                      },
                    ],
                  },
                },
                edges: [],
              },
            },
          },
          edges: [{ from: "nConflict", to: "nPage", style: { thickness: 2, dash: "dashed" } }],
          view: { x: 50, y: 60, z: 1.25 },
        },
        nextNum: 4,
        status: "progress",
        pinnedEmojis: ["👑"],
      },
      bOther: {
        id: "bOther",
        name: "Другой",
        root: {
          nodes: {
            nOtherRoot: {
              id: "nOtherRoot",
              num: 1,
              text: "Другой узел",
              x: 0,
              y: 0,
              w: 240,
              h: 56,
            },
            nExternal: {
              id: "nExternal",
              num: 2,
              text: "Внешняя цель",
              x: 0,
              y: 100,
              w: 240,
              h: 56,
            },
          },
          edges: [],
        },
        nextNum: 3,
        status: "done",
        pinnedEmojis: [],
      },
    },
    archive: [],
    currentPath: [],
    recentBlocks: [],
    lastEdited: null,
  };
}

type AdapterKind = "browser" | "tauri";
const kinds: AdapterKind[] = ["browser", "tauri"];

async function openAdapter(
  kind: AdapterKind,
  lib: Library,
): Promise<{ adapter: IStorageAdapter; lib: Library }> {
  if (kind === "browser") {
    const storage = new MemoryStorage();
    storage.setItem(STORAGE_KEY, JSON.stringify(lib));
    const adapter = new BrowserStorageAdapter(storage);
    const loaded = await adapter.loadLibrary();
    return { adapter, lib: loaded };
  }
  state.raw = JSON.stringify(lib);
  const adapter = new TauriStorageAdapter();
  await adapter.init();
  const loaded = await adapter.loadLibrary();
  return { adapter, lib: loaded };
}

interface FlatNode {
  key: string;
  node: Node;
  parents: string[];
}

function flattenGraph(g: Graph | undefined, basePath: string[] = []): FlatNode[] {
  const out: FlatNode[] = [];
  if (!g || !g.nodes) return out;
  for (const [key, node] of Object.entries(g.nodes)) {
    out.push({ key, node, parents: basePath });
    if (node.child) out.push(...flattenGraph(node.child, basePath.concat(key)));
  }
  return out;
}

function allNodes(lib: Library): FlatNode[] {
  return Object.values(lib.books).flatMap((book) => flattenGraph(book.root));
}

function assertGloballyUniqueNodes(lib: Library): void {
  const flat = allNodes(lib);
  const keys = flat.map((item) => item.key);
  expect(new Set(keys).size).toBe(keys.length);
  for (const item of flat) {
    expect(item.node.id).toBe(item.key);
  }
}

beforeEach(() => {
  state = { raw: "", saveCount: 0, calls: [] };
  installInvoke();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe.each(kinds)("импорт переназначает ID (%s)", (kind) => {
  it("повторный импорт экспорта сохраняет структуру, метки и последующие сохранения", async () => {
    const { adapter, lib } = await openAdapter(kind, makeLibrary());
    const exported = await adapter.exportBook("bOrig");
    const originalSnapshot = JSON.stringify(lib.books.bOrig);

    const first = await adapter.importBook(exported);
    const second = await adapter.importBook(exported);

    expect(first.id).not.toBe("bOrig");
    expect(second.id).not.toBe("bOrig");
    expect(first.id).not.toBe(second.id);
    expect(JSON.stringify(lib.books.bOrig)).toBe(originalSnapshot);
    assertGloballyUniqueNodes(lib);

    for (const copy of [first, second]) {
      const nodes = flattenGraph(copy.root);
      const conflict = nodes.find((item) => item.node.text === "Конфликт");
      const page = nodes.find((item) => item.node.pageTitle === "Заметка");
      const child = nodes.find((item) => item.node.text === "Вложенный");
      if (!conflict || !page || !child) throw new Error("imported nodes missing");

      expect(conflict.key).not.toBe("nConflict");
      expect(page.key).not.toBe("nPage");
      expect(child.key).not.toBe("nChild");
      expect(child.parents).toEqual([page.key]);
      expect(copy.root.edges).toEqual([
        { from: conflict.key, to: page.key, style: { thickness: 2, dash: "dashed" } },
      ]);

      const marks = page.node.termMarks || [];
      const internal = marks.find((m) => m.term === "герой");
      expect(internal).toEqual({
        term: "герой",
        targetBookId: copy.id,
        targetPath: [],
        targetNodeId: conflict.key,
      });
      const external = marks.find((m) => m.term === "внешний");
      expect(external).toEqual({
        term: "внешний",
        targetBookId: "bOther",
        targetPath: ["oldAncestor"],
        targetNodeId: "nExternal",
      });
      const childMark = (child.node.termMarks || []).find((m) => m.term === "вложенный");
      expect(childMark).toEqual({
        term: "вложенный",
        targetBookId: copy.id,
        targetPath: [page.key],
        targetNodeId: conflict.key,
      });
      const resolved = nodes.find((item) => item.key === internal?.targetNodeId);
      expect(resolved?.node.text).toBe("Конфликт");

      const version = page.node.sceneVersions?.[0];
      expect(version).toBeTruthy();
      expect(version?.snapshot.id).toBe(page.key);
      expect(version?.snapshot.child).toBeTruthy();
      const snapshotChild = version?.snapshot.child?.nodes[child.key];
      expect(snapshotChild?.id).toBe(child.key);
      expect(Object.keys(version?.snapshot.child?.nodes ?? {})).toEqual([child.key]);
      const snapshotMarks = version?.snapshot.termMarks ?? [];
      expect(snapshotMarks.find((m) => m.term === "герой")).toEqual({
        term: "герой",
        targetBookId: copy.id,
        targetPath: [],
        targetNodeId: conflict.key,
      });
      expect(snapshotMarks.find((m) => m.term === "вложенный")).toEqual({
        term: "вложенный",
        targetBookId: copy.id,
        targetPath: [page.key],
        targetNodeId: child.key,
      });
    }

    await expect(adapter.saveLibrary(await adapter.loadLibrary())).resolves.toBeUndefined();
  });

  it("формат {books} разводит одинаковые ID в разных книгах и перенаправляет метки", async () => {
    const { adapter, lib } = await openAdapter(kind, makeLibrary());
    const payload = {
      books: {
        oldA: {
          name: "A",
          status: "progress",
          root: {
            nodes: {
              shared: { id: "shared", num: 1, text: "A-base", x: 0, y: 0, w: 240, h: 56 },
              aOnly: { id: "aOnly", num: 2, text: "A-only", x: 0, y: 80, w: 240, h: 56 },
            },
            edges: [{ from: "shared", to: "aOnly", style: { dash: "dotted", thickness: 1 } }],
          },
        },
        oldB: {
          name: "B",
          status: "progress",
          root: {
            nodes: {
              shared: { id: "shared", num: 1, text: "B-base", x: 0, y: 0, w: 240, h: 56 },
              bOnly: { id: "bOnly", num: 2, text: "B-only", x: 0, y: 80, w: 240, h: 56 },
            },
            edges: [{ from: "shared", to: "bOnly", style: { dash: "chain" } }],
          },
        },
        oldC: {
          name: "C",
          status: "progress",
          root: {
            nodes: {
              c: {
                id: "c",
                num: 1,
                text: "C-node",
                x: 0,
                y: 0,
                w: 240,
                h: 56,
                termMarks: [
                  {
                    term: "cross",
                    targetBookId: "oldB",
                    targetPath: [],
                    targetNodeId: "shared",
                  },
                ],
              },
            },
            edges: [],
          },
        },
      },
      archive: [
        {
          id: "a1",
          title: "Arch",
          preview: "",
          origin: "A",
          fragment: {
            nodes: {
              fragNode: {
                id: "fragNode",
                num: 1,
                text: "frag",
                x: 0,
                y: 0,
                w: 240,
                h: 56,
                termMarks: [
                  {
                    term: "arch",
                    targetBookId: "oldA",
                    targetPath: ["shared"],
                    targetNodeId: "shared",
                  },
                  {
                    term: "external",
                    targetBookId: "bOther",
                    targetPath: [],
                    targetNodeId: "nExternal",
                  },
                ],
              },
            },
            edges: [],
          },
        },
      ],
    };

    const created = await adapter.importBook(JSON.stringify(payload));
    const books = Object.values(lib.books);
    const bookA = books.find((book) => book.name === "A");
    const bookB = books.find((book) => book.name === "B");
    const bookC = books.find((book) => book.name === "C");
    if (!bookA || !bookB || !bookC) throw new Error("imported books missing");
    expect(created.id).toBe(bookA.id);
    expect(new Set([bookA.id, bookB.id, bookC.id]).size).toBe(3);
    assertGloballyUniqueNodes(lib);

    const nodesA = Object.values(bookA.root.nodes);
    const sharedA = nodesA.find((node) => node.text === "A-base");
    const aOnly = nodesA.find((node) => node.text === "A-only");
    const nodesB = Object.values(bookB.root.nodes);
    const sharedB = nodesB.find((node) => node.text === "B-base");
    const bOnly = nodesB.find((node) => node.text === "B-only");
    if (!sharedA || !aOnly || !sharedB || !bOnly) throw new Error("shared nodes missing");
    expect(sharedA.id).not.toBe("shared");
    expect(sharedB.id).not.toBe("shared");
    expect(sharedA.id).not.toBe(sharedB.id);
    expect(bookA.root.edges).toEqual([
      { from: sharedA.id, to: aOnly.id, style: { dash: "dotted", thickness: 1 } },
    ]);
    expect(bookB.root.edges).toEqual([
      { from: sharedB.id, to: bOnly.id, style: { dash: "chain" } },
    ]);

    const cNode = Object.values(bookC.root.nodes).find((node) => node.text === "C-node");
    expect(cNode?.termMarks).toEqual<TermMark[]>([
      {
        term: "cross",
        targetBookId: bookB.id,
        targetPath: [],
        targetNodeId: sharedB.id,
      },
    ]);

    expect(lib.archive).toHaveLength(1);
    const archItem = lib.archive[0];
    expect(archItem.id).not.toBe("a1");
    const fragNode = Object.values(archItem.fragment.nodes).find(
      (node) => node.text === "frag",
    );
    const fragMarks = fragNode?.termMarks || [];
    expect(fragMarks.find((m) => m.term === "arch")).toEqual({
      term: "arch",
      targetBookId: bookA.id,
      targetPath: [sharedA.id],
      targetNodeId: sharedA.id,
    });
    expect(fragMarks.find((m) => m.term === "external")).toEqual({
      term: "external",
      targetBookId: "bOther",
      targetPath: [],
      targetNodeId: "nExternal",
    });
  });

  it("формат {nodes, edges} сохраняет view, рёбра и перенаправляет внутренние метки", async () => {
    const { adapter, lib } = await openAdapter(kind, makeLibrary());
    const payload = {
      nodes: {
        nConflict: {
          id: "nConflict",
          num: 5,
          text: "Граф A",
          x: 0,
          y: 0,
          w: 240,
          h: 56,
        },
        g2: {
          id: "g2",
          num: 6,
          text: "Граф B",
          x: 10,
          y: 10,
          w: 240,
          h: 56,
          termMarks: [
            {
              term: "inside",
              targetBookId: "anyOldBook",
              targetPath: [],
              targetNodeId: "nConflict",
            },
            {
              term: "outside",
              targetBookId: "bOther",
              targetPath: [],
              targetNodeId: "nExternal",
            },
          ],
        },
      },
      edges: [{ from: "nConflict", to: "g2", style: { thickness: 3, dash: "chain" } }],
      view: { x: 1, y: 2, z: 1.5 },
    };

    const graph = await adapter.importBook(JSON.stringify(payload));
    const nodes = Object.values(graph.root.nodes);
    const nodeA = nodes.find((node) => node.text === "Граф A");
    const nodeB = nodes.find((node) => node.text === "Граф B");
    if (!nodeA || !nodeB) throw new Error("graph nodes missing");
    expect(nodeA.id).not.toBe("nConflict");
    expect(nodeA.id).not.toBe("nExternal");
    expect(nodeB.id).not.toBe("g2");
    expect(graph.root.view).toEqual({ x: 1, y: 2, z: 1.5 });
    expect(graph.root.edges).toEqual([
      { from: nodeA.id, to: nodeB.id, style: { thickness: 3, dash: "chain" } },
    ]);
    expect(nodeB.termMarks).toEqual<TermMark[]>([
      {
        term: "inside",
        targetBookId: graph.id,
        targetPath: [],
        targetNodeId: nodeA.id,
      },
      {
        term: "outside",
        targetBookId: "bOther",
        targetPath: [],
        targetNodeId: "nExternal",
      },
    ]);
    expect(lib.books.bOrig.root.nodes.nConflict.text).toBe("Конфликт");
    assertGloballyUniqueNodes(lib);
  });
});
