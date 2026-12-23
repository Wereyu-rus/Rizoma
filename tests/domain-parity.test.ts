import { describe, expect, it } from "vitest";
import { DASH_STYLES, NODE_COLORS, resolveIcon, resolveDash } from "../src/domain/constants";
import {
  chooseSides,
  cloneGraphFragment,
  computeEdgePath,
  findFreePosition,
  findNodeInBook,
  isPositionFree,
  traverseGraph,
} from "../src/domain/graph";
import { recordEdit } from "../src/domain/history";
import { renumberBook } from "../src/domain/renumbering";
import { START_TEMPLATES, buildStartTemplate } from "../src/domain/templates";
import { applyTermMark, resolveTermTarget } from "../src/domain/termMarks";
import type { Book, Library, Node } from "../src/domain/types";

function findInBook(book: Book, nodeId: string): Node | null {
  const found = findNodeInBook(book, nodeId);
  return found ? found.node : null;
}

describe("Шаблоны первого запуска — целостность графов и меток", () => {
  for (const meta of START_TEMPLATES) {
    it(`шаблон «${meta.name}» валиден (узлы, связи, номера, метки °)`, () => {
      const book = buildStartTemplate(meta.id);
      expect(book.id).toMatch(/^b/);
      expect(book.name.length).toBeGreaterThan(0);
      expect(book.status).toBe("progress");

      const allNodes: Node[] = [];
      traverseGraph(book.root, (n) => allNodes.push(n));
      const ids = new Set(allNodes.map((n) => n.id));
      expect(ids.size).toBe(allNodes.length);

      const nums = allNodes.map((n) => n.num).sort((a, b) => a - b);
      expect(nums).toEqual(allNodes.map((_, i) => i + 1));
      expect(book.nextNum).toBe(allNodes.length + 1);

      const checkEdges = (g: { nodes: Record<string, Node>; edges: { from: string; to: string }[] }): void => {
        for (const e of g.edges) {
          expect(e.from).not.toBe(e.to);
          expect(g.nodes[e.from]).toBeTruthy();
          expect(g.nodes[e.to]).toBeTruthy();
        }
        for (const n of Object.values(g.nodes)) {
          if (n.child) checkEdges(n.child);
        }
      };
      checkEdges(book.root);

      for (const n of allNodes) {
        if (n.termMarks && n.termMarks.length) {
          expect(n.type).toBe("page");
          for (const mark of n.termMarks) {
            expect(mark.term.length).toBeGreaterThan(0);
            expect(mark.targetBookId).toBe(book.id);
            expect(findInBook(book, mark.targetNodeId), `цель метки ${mark.term}`).toBeTruthy();
          }
        }
      }

      if (meta.id === "empty") {
        expect(allNodes).toHaveLength(0);
      } else {
        expect(allNodes.length).toBeGreaterThanOrEqual(3);
        expect(allNodes.some((n) => !!n.child)).toBe(true);
        expect(allNodes.some((n) => n.termMarks && n.termMarks.length > 0)).toBe(true);
      }
    });
  }
});

describe("GraphEngine, нумерация, метки и история — паритет механик", () => {
  const node = (id: string, num: number, x = 0, y = 0): Node => ({
    id,
    num,
    text: id,
    x,
    y,
    w: 240,
    h: 56,
  });

  it("findFreePosition не накладывает новый блок на существующие", () => {
    const g = { nodes: { a: node("a", 1, 0, 0) }, edges: [] };
    expect(isPositionFree(g, 0, 0, 240, 56)).toBe(false);
    const pos = findFreePosition(g, 0, 0, 240, 56);
    expect(isPositionFree(g, pos.x, pos.y, 240, 56)).toBe(true);
  });

  it("chooseSides и computeEdgePath выбирают стороны и строят Безье", () => {
    const a = node("a", 1, 0, 0);
    const b = node("b", 2, 500, 0);
    expect(chooseSides(a, b)).toEqual({ a: "right", b: "left" });
    const below = node("c", 3, 0, 300);
    expect(chooseSides(a, below)).toEqual({ a: "bottom", b: "top" });
    const d = computeEdgePath(a, b);
    expect(d).toBe("M240,28 C357,28 383,28 500,28");
  });

  it("renumberBook сжимает номера без пропусков после удаления и вложенности", () => {
    const book: Book = {
      id: "b1",
      name: "Тест",
      status: "progress",
      nextNum: 99,
      pinnedEmojis: [],
      root: {
        nodes: {
          a: {
            ...node("a", 5),
            child: { nodes: { c: node("c", 2) }, edges: [] },
          },
          b: node("b", 9),
        },
        edges: [],
      },
    };
    renumberBook(book);
    const nums: number[] = [];
    traverseGraph(book.root, (n) => nums.push(n.num));
    expect(nums.sort((x, y) => x - y)).toEqual([1, 2, 3]);
    expect(book.nextNum).toBe(4);
  });

  it("cloneGraphFragment регенерирует ID, сохраняет связи, матрёшку и метки", () => {
    const a: Node = {
      ...node("a", 1),
      termMarks: [{ term: "цель", targetBookId: "b1", targetPath: [], targetNodeId: "b" }],
      child: { nodes: { c: node("c", 3) }, edges: [] },
    };
    const b = node("b", 2);
    const g = { nodes: { a, b }, edges: [{ from: "a", to: "b" }] };
    const frag = cloneGraphFragment(g, ["a", "b"], () => 0);
    expect(frag.nodes.a).toBeUndefined();
    const cloneIds = Object.keys(frag.nodes);
    expect(cloneIds).toHaveLength(2);
    expect(cloneIds).not.toContain("a");
    expect(frag.edges).toHaveLength(1);
    expect(frag.nodes[frag.edges[0].from]).toBeTruthy();
    expect(frag.nodes[frag.edges[0].to]).toBeTruthy();
    const clonedA = Object.values(frag.nodes).find((n) => n.termMarks && n.termMarks.length > 0);
    expect(clonedA?.termMarks?.[0].term).toBe("цель");
    expect(clonedA?.child?.nodes && Object.keys(clonedA.child.nodes).length).toBe(1);
  });

  it("applyTermMark обновляет термин без учёта регистра, resolveTermTarget переживает удаление", () => {
    const n = node("page", 1);
    applyTermMark(n, "Герой", "b1", [], "t1");
    applyTermMark(n, "герой", "b1", ["p"], "t2");
    expect(n.termMarks).toHaveLength(1);
    expect(n.termMarks?.[0].targetNodeId).toBe("t2");
    expect(n.termMarks?.[0].targetPath).toEqual(["p"]);
    applyTermMark(n, "герой", "b1", [], "t3", 0);
    expect(n.termMarks?.[0].targetNodeId).toBe("t3");

    const target = node("t1", 2);
    const book: Book = {
      id: "b1",
      name: "Книга",
      status: "progress",
      nextNum: 3,
      pinnedEmojis: [],
      root: { nodes: { [target.id]: target }, edges: [] },
    };
    const lib: Library = {
      version: 194,
      currentBookId: "b1",
      books: { b1: book },
      archive: [],
      currentPath: [],
      recentBlocks: [],
      lastEdited: null,
    };
    const resolved = resolveTermTarget(lib, {
      term: "цель",
      targetBookId: "b1",
      targetPath: [],
      targetNodeId: "t1",
    });
    expect(resolved.exists).toBe(true);
    expect(resolved.path).toEqual([]);
    const dangling = resolveTermTarget(lib, {
      term: "цель",
      targetBookId: "missing",
      targetPath: ["p"],
      targetNodeId: "gone",
    });
    expect(dangling.exists).toBe(false);
    expect(dangling.path).toEqual(["p"]);
  });

  it("recordEdit хранит lastEdited и не более 5 уникальных недавних блоков", () => {
    const book: Book = {
      id: "b1",
      name: "Книга",
      status: "progress",
      nextNum: 1,
      pinnedEmojis: [],
      root: { nodes: {}, edges: [] },
    };
    const lib: Library = {
      version: 194,
      currentBookId: "b1",
      books: { b1: book },
      archive: [],
      currentPath: [],
      recentBlocks: [],
      lastEdited: null,
    };
    for (let i = 0; i < 7; i++) {
      const n = node(`n${i}`, i + 1);
      n.text = `Текст ${i}`;
      recordEdit(lib, book, [], n, 1000 + i);
    }
    expect(lib.lastEdited?.nodeId).toBe("n6");
    expect(lib.recentBlocks).toHaveLength(5);
    expect(lib.recentBlocks.map((r) => r.nodeId)).toEqual(["n6", "n5", "n4", "n3", "n2"]);
    // Повторное редактирование поднимает блок наверх без дублей.
    const n3 = node("n3", 4);
    n3.text = "обновлено";
    recordEdit(lib, book, [], n3, 2000);
    expect(lib.recentBlocks).toHaveLength(5);
    expect(lib.recentBlocks[0].nodeId).toBe("n3");
    expect(lib.recentBlocks.filter((r) => r.nodeId === "n3")).toHaveLength(1);
  });

  it("константы палитры, иконок и штриховок соответствуют чеклисту", () => {
    expect(NODE_COLORS).toHaveLength(6);
    expect(resolveIcon("crown")).toBe("👑");
    expect(resolveIcon("😀")).toBe("😀");
    expect(resolveIcon(null)).toBeNull();
    expect(resolveDash("chain")).toBe("chain");
    expect(resolveDash("unknown")).toBe("solid");
    expect(Object.keys(DASH_STYLES)).toHaveLength(5);
  });
});
