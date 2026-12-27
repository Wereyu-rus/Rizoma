import { describe, expect, it } from "vitest";
import type { Graph, Node } from "../src/domain/types";
import { collectStats, previewNumber } from "../src/pro/stats";

function makeNode(id: string, text: string, child?: Graph): Node {
  return { id, num: 1, text, x: 0, y: 0, w: 120, h: 40, child };
}

function makeGraph(...nodes: Node[]): Graph {
  const g: Graph = { nodes: {}, edges: [] };
  for (const n of nodes) g.nodes[n.id] = n;
  return g;
}

function manyWords(count: number): string {
  return Array.from({ length: count }, () => "слово").join(" ");
}

describe("Статистика графа", () => {
  it("пустой граф даёт нули", () => {
    expect(collectStats({ nodes: {}, edges: [] })).toEqual({
      nodes: 0,
      words: 0,
      chars: 0,
      charsNoSpaces: 0,
      minutes: 0,
    });
  });

  it("обходит три уровня вложенности ↳", () => {
    const c = makeNode("c", "четыре пять");
    const b = makeNode("b", "три", makeGraph(c));
    const a = makeNode("a", "один два", makeGraph(b));
    const stats = collectStats(makeGraph(a));
    expect(stats).toEqual({
      nodes: 3,
      words: 5,
      chars: 22,
      charsNoSpaces: 20,
      minutes: 1,
    });
  });

  it("ветка считается меньше книги", () => {
    const c = makeNode("c", "четыре пять");
    const b = makeNode("b", "три", makeGraph(c));
    const a = makeNode("a", "один два", makeGraph(b));
    const book = makeGraph(a, makeNode("d", "ещё один узел"));
    const branch = makeGraph(b);
    const bookStats = collectStats(book);
    const branchStats = collectStats(branch);
    expect(branchStats.nodes).toBeLessThan(bookStats.nodes);
    expect(branchStats.words).toBeLessThan(bookStats.words);
    expect(branchStats.nodes).toBe(2);
    expect(branchStats.words).toBe(3);
  });

  it("учитывает пробелы, переводы строк и табуляцию", () => {
    const n = makeNode("n", "раз\nдва\tтри");
    const stats = collectStats(makeGraph(n));
    expect(stats.nodes).toBe(1);
    expect(stats.words).toBe(3);
    expect(stats.chars).toBe(11);
    expect(stats.charsNoSpaces).toBe(9);
  });

  it("минуты чтения: 0, 1, 200 и 201 слово", () => {
    const minutes = (count: number): number =>
      collectStats(makeGraph(makeNode("n", count ? manyWords(count) : ""))).minutes;
    expect(minutes(0)).toBe(0);
    expect(minutes(1)).toBe(1);
    expect(minutes(200)).toBe(1);
    expect(minutes(201)).toBe(2);
  });

  it("previewNumber округляет вниз до тысяч и отделяет разряды", () => {
    expect(previewNumber(0)).toBe("0");
    expect(previewNumber(999)).toBe("999");
    expect(previewNumber(1000)).toBe("≈1 000");
    expect(previewNumber(1999)).toBe("≈1 000");
    expect(previewNumber(12345)).toBe("≈12 000");
    expect(previewNumber(1000000)).toBe("≈1 000 000");
  });
});
