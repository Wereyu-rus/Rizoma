import { genId } from "./ids";
import { NODE_H, NODE_W, PAGE_NODE_H, PAGE_NODE_W } from "./constants";
import type { Book, Edge, Graph, Node, NodeRef, Side, ViewState } from "./types";

/** Создать пустой граф уровня. */
export function newGraph(): Graph {
  return { nodes: {}, edges: [] };
}

export function isPositionFree(g: Graph, x: number, y: number, w: number, h: number): boolean {
  for (const id of Object.keys(g.nodes)) {
    const n = g.nodes[id];
    if (!(x + w + 6 <= n.x || x >= n.x + n.w + 6 || y + h + 6 <= n.y || y >= n.y + n.h + 6)) {
      return false;
    }
  }
  return true;
}

export interface Point {
  x: number;
  y: number;
}

export function findFreePosition(g: Graph, x: number, y: number, w: number, h: number): Point {
  if (isPositionFree(g, x, y, w, h)) return { x, y };
  const stepX = w + 24;
  const stepY = h + 24;
  for (let row = 0; row < 30; row++) {
    for (let col = 0; col < 30; col++) {
      if (row === 0 && col === 0) continue;
      const tx = x + col * stepX;
      const ty = y + row * stepY;
      if (isPositionFree(g, tx, ty, w, h)) return { x: tx, y: ty };
    }
  }
  return { x, y };
}

export function getNextNum(book: Book): number {
  if (!book.nextNum) book.nextNum = 1;
  return book.nextNum++;
}

/** Создать узел на графе с бесколлизионным размещением (без DOM-эффектов). */
export function createNode(
  g: Graph,
  book: Book,
  x: number,
  y: number,
  type?: "page",
): Node {
  const id = genId();
  const w = type === "page" ? PAGE_NODE_W : NODE_W;
  const h = type === "page" ? PAGE_NODE_H : NODE_H;
  const pos = findFreePosition(g, x, y, w, h);
  const n: Node = { id, num: getNextNum(book), text: "", x: pos.x, y: pos.y, w, h };
  if (type === "page") n.type = "page";
  g.nodes[id] = n;
  return n;
}

export function deleteNodeFromGraph(g: Graph, id: string): void {
  delete g.nodes[id];
  const kept: Edge[] = [];
  for (const e of g.edges) {
    if (e.from !== id && e.to !== id) kept.push(e);
  }
  g.edges = kept;
}

/** Узлы, чьи прямоугольники пересекаются с рамкой между точками a и b (в любом порядке). */
export function nodesInRect(g: Graph, a: Point, b: Point): string[] {
  const x1 = Math.min(a.x, b.x);
  const x2 = Math.max(a.x, b.x);
  const y1 = Math.min(a.y, b.y);
  const y2 = Math.max(a.y, b.y);
  const ids: string[] = [];
  for (const id of Object.keys(g.nodes)) {
    const n = g.nodes[id];
    const w = n.w || NODE_W;
    const h = n.h || NODE_H;
    if (!(x2 < n.x || x1 > n.x + w || y2 < n.y || y1 > n.y + h)) ids.push(id);
  }
  return ids;
}

/** Рекурсивный обход всех узлов вложенного графа. */
export function traverseGraph(
  g: Graph,
  visit: (node: Node, path: string[]) => void,
  basePath: string[] = [],
): void {
  for (const id of Object.keys(g.nodes)) {
    const node = g.nodes[id];
    visit(node, basePath);
    if (node.child) traverseGraph(node.child, visit, basePath.concat([id]));
  }
}

export function findNodeInBook(book: Book | null | undefined, nodeId: string): NodeRef | null {
  if (!book) return null;
  let found: NodeRef | null = null;
  const walk = (g: Graph, path: string[]): void => {
    for (const id of Object.keys(g.nodes)) {
      if (found) return;
      if (id === nodeId) {
        found = { node: g.nodes[id], path: path.slice() };
        return;
      }
      if (g.nodes[id].child) walk(g.nodes[id].child, path.concat([id]));
    }
  };
  walk(book.root, []);
  return found;
}

/** Разрешить граф по пути от корня книги (аналог currentGraph). */
export function resolveGraphByPath(book: Book | null | undefined, path: string[]): Graph {
  if (!book) return newGraph();
  let g: Graph = book.root;
  for (let i = 0; i < path.length; i++) {
    const n = g.nodes[path[i]];
    if (!n || !n.child) return g;
    g = n.child;
  }
  return g;
}

export function sanitizePath(book: Book | null | undefined, path: string[] | null | undefined): string[] {
  if (!book || !Array.isArray(path)) return [];
  let g: Graph = book.root;
  const out: string[] = [];
  for (const id of path) {
    if (g && g.nodes && g.nodes[id] && g.nodes[id].child) {
      out.push(id);
      g = g.nodes[id].child!;
    } else {
      break;
    }
  }
  return out;
}

export function pathStringFromIds(book: Book | null | undefined, path: string[] | null | undefined): string {
  if (!book) return "";
  const parts = [book.name];
  let g: Graph = book.root;
  for (const id of path || []) {
    const n = g && g.nodes ? g.nodes[id] : null;
    if (!n) break;
    parts.push("§" + (n.num || "?"));
    g = n.child ?? newGraph();
  }
  return parts.join(" › ");
}

// ===== Геометрия рёбер =====

export function getPortPoint(node: Node, side: Side): Point {
  if (side === "left") return { x: node.x, y: node.y + node.h / 2 };
  if (side === "right") return { x: node.x + node.w, y: node.y + node.h / 2 };
  if (side === "top") return { x: node.x + node.w / 2, y: node.y };
  return { x: node.x + node.w / 2, y: node.y + node.h };
}

export function chooseSides(a: Node, b: Node): { a: Side; b: Side } {
  const acx = a.x + a.w / 2;
  const acy = a.y + a.h / 2;
  const bcx = b.x + b.w / 2;
  const bcy = b.y + b.h / 2;
  const dx = bcx - acx;
  const dy = bcy - acy;
  if (Math.abs(dy) > Math.abs(dx) * 1.4 && Math.abs(dy) > 40) {
    return dy >= 0 ? { a: "bottom", b: "top" } : { a: "top", b: "bottom" };
  }
  return dx >= 0 ? { a: "right", b: "left" } : { a: "left", b: "right" };
}

export function computeEdgePath(a: Node, b: Node): string {
  const sides = chooseSides(a, b);
  const ap = getPortPoint(a, sides.a);
  const bp = getPortPoint(b, sides.b);
  const dist = Math.hypot(bp.x - ap.x, bp.y - ap.y);
  const k = Math.max(30, Math.min(120, dist * 0.45));
  const c1: Point = { x: ap.x, y: ap.y };
  const c2: Point = { x: bp.x, y: bp.y };
  if (sides.a === "left" || sides.a === "right") c1.x += sides.a === "right" ? k : -k;
  else c1.y += sides.a === "bottom" ? k : -k;
  if (sides.b === "left" || sides.b === "right") c2.x += sides.b === "right" ? k : -k;
  else c2.y += sides.b === "bottom" ? k : -k;
  return (
    "M" + ap.x + "," + ap.y +
    " C" + c1.x + "," + c1.y + " " + c2.x + "," + c2.y + " " + bp.x + "," + bp.y
  );
}

// ===== Клонирование фрагментов =====

export function cloneGraphFragment(
  g: Graph,
  ids: string[],
  genNum: () => number,
  keepVersions = false,
  keepLock = false,
): Graph {
  const newG: Graph = { nodes: {}, edges: [] };
  const idMap: Record<string, string> = {};
  for (const oldId of ids) {
    const n = g.nodes[oldId];
    if (!n) continue;
    const nid = genId();
    idMap[oldId] = nid;
    const copy: Node = {
      id: nid,
      num: genNum(),
      text: n.text || "",
      x: n.x,
      y: n.y,
      w: n.w || NODE_W,
      h: n.h || NODE_H,
      customSize: !!n.customSize,
      color: n.color || null,
      icon: n.icon || null,
      type: n.type || null,
      pageTitle: n.pageTitle || null,
      pageTheme: n.pageTheme || null,
      pageFontSize: n.pageFontSize || null,
      pageAlign: n.pageAlign || null,
      termMarks: n.termMarks ? JSON.parse(JSON.stringify(n.termMarks)) : null,
    };
    if (keepLock && n.locked === true) copy.locked = true;
    if (keepVersions && n.sceneVersions?.length) {
      copy.sceneVersions = JSON.parse(JSON.stringify(n.sceneVersions));
    }
    if (n.child) {
      copy.child = cloneGraphFragment(
        n.child,
        Object.keys(n.child.nodes),
        genNum,
        keepVersions,
        true,
      );
    }
    newG.nodes[nid] = copy;
  }
  for (const e of g.edges) {
    if (idMap[e.from] && idMap[e.to]) {
      const ne: Edge = { from: idMap[e.from], to: idMap[e.to] };
      if (e.style) ne.style = JSON.parse(JSON.stringify(e.style));
      newG.edges.push(ne);
    }
  }
  return newG;
}

export function cloneGraph(g: Graph, genNum: () => number): Graph {
  return cloneGraphFragment(g, Object.keys(g.nodes), genNum);
}

export function viewOrDefault(view: ViewState | null | undefined): ViewState {
  return view && typeof view.x === "number" ? view : { x: 120, y: 120, z: 1 };
}
