import { genBookId, genId } from "./ids";
import type { Book, Edge, Node, TermMark } from "./types";

export interface RawGraph {
  rootNodes: Node[];
  edges: Edge[];
}

/** Создать узел без номера (номер присвоит `makeBook`). */
export function mk(text: string, x: number, y: number, extra: Partial<Node> = {}): Node {
  return { id: genId(), num: 0, text, x, y, w: 240, h: 56, ...extra };
}

export function page(
  pageTitle: string,
  text: string,
  x: number,
  y: number,
  marks: TermMark[],
  extra: Partial<Node> = {},
): Node {
  return mk(text, x, y, {
    type: "page",
    pageTitle,
    w: 252,
    h: 84,
    termMarks: marks,
    ...extra,
  });
}

export function collectAllNodes(rootNodes: Node[]): Node[] {
  const all: Node[] = [];
  const collect = (list: Node[]): void => {
    for (const n of list) {
      all.push(n);
      if (n.child) collect(Object.values(n.child.nodes));
    }
  };
  collect(rootNodes);
  return all;
}

export function makeBook(name: string, build: (bookId: string) => RawGraph): Book {
  const bookId = genBookId();
  const { rootNodes, edges } = build(bookId);
  const all = collectAllNodes(rootNodes);
  for (let i = 0; i < all.length; i++) all[i].num = i + 1;

  const nodes: Record<string, Node> = {};
  for (const n of rootNodes) nodes[n.id] = n;
  return {
    id: bookId,
    name,
    root: { nodes, edges },
    nextNum: all.length + 1,
    status: "progress",
    pinnedEmojis: [],
  };
}
