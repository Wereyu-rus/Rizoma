import { describe, expect, it } from "vitest";
import { resolveIcon } from "../src/domain/constants";
import { resolveGraphByPath, traverseGraph } from "../src/domain/graph";
import { generateSyntheticLibrary } from "../src/domain/syntheticGraph";
import type { Book, Graph, Node, SearchResult } from "../src/domain/types";
import { BrowserStorageAdapter, type StorageLike } from "../src/storage/BrowserStorageAdapter";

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

interface TimedResult {
  results: SearchResult[];
  ms: number;
}

async function timed(fn: () => Promise<SearchResult[]>): Promise<TimedResult> {
  const start = performance.now();
  const results = await fn();
  return { results, ms: performance.now() - start };
}

function collectNodes(book: Book): { node: Node; path: string[] }[] {
  const out: { node: Node; path: string[] }[] = [];
  traverseGraph(book.root, (node, path) => {
    out.push({ node, path: path.slice() });
  });
  return out;
}

function findBranchPath(book: Book): string[] {
  let found: string[] = [];
  const walk = (g: Graph, path: string[]): boolean => {
    for (const id of Object.keys(g.nodes)) {
      const n = g.nodes[id];
      const nextPath = path.concat([id]);
      if (nextPath.length === 3 && n.child && Object.keys(n.child.nodes).length > 0) {
        found = nextPath;
        return true;
      }
      if (n.child && walk(n.child, nextPath)) return true;
    }
    return false;
  };
  walk(book.root, []);
  return found;
}

describe("Стресс-тест синтетической библиотеки на 1500 узлов", () => {
  it("генератор создаёт 1500 узлов, 5 уровней, 50 меток и сквозную нумерацию", () => {
    const lib = generateSyntheticLibrary(1500);
    const book = lib.books[lib.currentBookId ?? ""];
    expect(book).toBeTruthy();

    const all = collectNodes(book);
    expect(all).toHaveLength(1500);

    const nums = all.map((x) => x.node.num).sort((a, b) => a - b);
    expect(nums[0]).toBe(1);
    expect(nums[1499]).toBe(1500);
    expect(new Set(nums).size).toBe(1500);

    const depthCounts = [0, 0, 0, 0, 0];
    for (const x of all) depthCounts[x.path.length] += 1;
    expect(depthCounts).toEqual([300, 500, 400, 200, 100]);

    const marks = all.flatMap((x) => x.node.termMarks ?? []);
    expect(marks).toHaveLength(50);
    for (const mark of marks) {
      expect(book.root).toBeTruthy();
      const target = all.find((x) => x.node.id === mark.targetNodeId);
      expect(target, "цель метки должна существовать").toBeTruthy();
      expect(target?.path).toEqual(mark.targetPath);
      expect(mark.targetBookId).toBe(book.id);
    }
    const sources = all.filter((x) => (x.node.termMarks ?? []).length > 0);
    for (const s of sources) {
      for (const mark of s.node.termMarks ?? []) {
        expect(s.node.text).toContain("°" + mark.term);
      }
    }

    const icons = new Set(all.map((x) => resolveIcon(x.node.icon)));
    for (const emoji of ["👑", "🌿", "🎯", "💡", "📝", "🔍", "⚡", "🌙"]) {
      expect(icons.has(emoji), "должен встретиться эмодзи " + emoji).toBe(true);
    }

    const texts = all.map((x) => x.node.text);
    expect(texts.some((t) => t.includes("архитектура"))).toBe(true);
    expect(texts.some((t) => t.includes("описание архитектуры узла"))).toBe(true);
    expect(texts.some((t) => t.includes("°Термин_50"))).toBe(true);
    expect(texts.some((t) => t.length >= 10 && t.length <= 60)).toBe(true);
    expect(texts.some((t) => t.length >= 100 && t.length <= 250)).toBe(true);
    expect(texts.some((t) => t.length >= 300 && t.length <= 520)).toBe(true);
  });

  it("поиск и фильтрация по 1500 узлам укладываются в 50 мс и находят нужные узлы", async () => {
    const lib = generateSyntheticLibrary(1500);
    const storage = new MemoryStorage();
    const adapter = new BrowserStorageAdapter(storage);
    await adapter.saveLibrary(lib);
    const loaded = await adapter.loadLibrary();
    const book = loaded.books[loaded.currentBookId ?? ""];

    const exact = await timed(() => adapter.search({ text: "#750", scope: "all" }));
    expect(exact.ms).toBeLessThan(50);
    expect(exact.results.map((r) => r.nodeId)).toEqual(["n750"]);
    expect(Number(exact.results[0].num)).toBe(750);

    const bare = await timed(() => adapter.search({ text: "750", scope: "all" }));
    expect(bare.ms).toBeLessThan(50);
    expect(bare.results.map((r) => r.nodeId)).toContain("n750");

    const word = await timed(() => adapter.search({ text: "архитектура", scope: "all" }));
    expect(word.ms).toBeLessThan(50);
    expect(word.results.map((r) => r.nodeId)).toContain("n11");

    const phrase = await timed(() =>
      adapter.search({ text: "описание архитектуры узла", scope: "all" }),
    );
    expect(phrase.ms).toBeLessThan(50);
    expect(phrase.results.map((r) => r.nodeId)).toContain("n21");

    const term = await timed(() => adapter.search({ text: "Термин_25", scope: "all" }));
    expect(term.ms).toBeLessThan(50);
    expect(term.results.map((r) => r.nodeId)).toContain("n736");

    // Ветка на глубине 3 уровней: currentPath = [уровень0, уровень1, уровень2].
    const branchPath = findBranchPath(book);
    expect(branchPath).toHaveLength(3);
    loaded.currentBookId = book.id;
    loaded.currentPath = branchPath;
    await adapter.saveLibrary(loaded);

    const branch = await timed(() => adapter.search({ scope: "branch" }));
    expect(branch.ms).toBeLessThan(50);
    const expectedBranchIds: string[] = [];
    traverseGraph(resolveGraphByPath(book, branchPath), (node) => {
      expectedBranchIds.push(node.id);
    });
    expect(branch.results.map((r) => r.nodeId).sort()).toEqual(expectedBranchIds.sort());
    expect(branch.results.length).toBeGreaterThan(0);

    const emoji = await timed(() => adapter.search({ emoji: "👑", scope: "all" }));
    expect(emoji.ms).toBeLessThan(50);
    const expectedEmojiIds = collectNodes(book)
      .filter((x) => resolveIcon(x.node.icon) === "👑")
      .map((x) => x.node.id)
      .sort();
    expect(emoji.results.map((r) => r.nodeId).sort()).toEqual(expectedEmojiIds);
  });
});
