import { t } from "../i18n";
import { BOOK_STATUSES } from "../domain/constants";
import { genArchiveId, genBookId, genId } from "../domain/ids";
import type { ArchiveItem, Book, Edge, Graph, Library, Node, ViewState } from "../domain/types";
import { normalizeLibrary } from "./libraryNormalize";

export interface ImportResult {
  book: Book;
  kind: "section" | "sections" | "graph";
  count: number;
}

interface ImportedBookEntry {
  oldBookId: string | null;
  book: Book;
}

export interface ImportPayload {
  format?: string;
  name?: string;
  status?: string;
  pinnedEmojis?: string[];
  nextNum?: number;
  root?: Graph;
  nodes?: Record<string, Node>;
  edges?: Edge[];
  view?: ViewState;
  books?: Record<string, Book>;
  archive?: ArchiveItem[];
}

function normalizeStatus(value: unknown): Book["status"] {
  return typeof value === "string" && BOOK_STATUSES[value as keyof typeof BOOK_STATUSES]
    ? (value as Book["status"])
    : "progress";
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readPinned(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((e): e is string => typeof e === "string")
    : [];
}

function readPositiveInt(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : fallback;
}

/** Экспорт раздела в legacy-формат `plot-blueprint-book` (v1.9.4). */
export function serializeBookExport(book: Book): string {
  const data = {
    format: "plot-blueprint-book",
    version: 194,
    name: book.name,
    status: book.status,
    pinnedEmojis: book.pinnedEmojis || [],
    nextNum: book.nextNum,
    root: book.root,
  };
  return JSON.stringify(data, null, 1);
}

function addGraphIds(value: unknown, used: Set<string>): void {
  const graph = asObject(value);
  if (!graph) return;
  const nodes = asObject(graph.nodes);
  if (!nodes) return;
  for (const key of Object.keys(nodes)) {
    used.add(key);
    const node = asObject(nodes[key]);
    if (!node) continue;
    if (typeof node.id === "string") used.add(node.id);
    if (node.child !== undefined && node.child !== null) addGraphIds(node.child, used);
  }
}

function collectUsedNodeIds(lib: Library, entries: ImportedBookEntry[], archive: ArchiveItem[]): Set<string> {
  const used = new Set<string>();
  for (const book of Object.values(lib.books ?? {})) {
    if (book && typeof book === "object") addGraphIds(book.root, used);
  }
  for (const item of lib.archive ?? []) {
    const raw = asObject(item);
    if (raw && raw.fragment !== undefined) addGraphIds(raw.fragment, used);
  }
  for (const entry of entries) addGraphIds(entry.book.root, used);
  for (const item of archive) addGraphIds(item.fragment, used);
  return used;
}

function freshNodeId(used: Set<string>): string {
  let id = genId();
  while (used.has(id)) id = genId();
  used.add(id);
  return id;
}

function freshBookId(used: Set<string>): string {
  let id = genBookId();
  while (used.has(id)) id = genBookId();
  used.add(id);
  return id;
}

function regenerateGraph(
  value: unknown,
  used: Set<string>,
  bookMap: Map<string, string>,
): void {
  const graph = asObject(value);
  if (!graph) return;
  const rawNodes = asObject(graph.nodes);
  const nodes: Record<string, unknown> = rawNodes ?? {};
  if (!rawNodes) graph.nodes = nodes;
  const entries: { oldId: string; node: Record<string, unknown> }[] = [];
  for (const oldId of Object.keys(nodes)) {
    const node = asObject(nodes[oldId]);
    delete nodes[oldId];
    if (node) entries.push({ oldId, node });
  }
  const idMap = new Map<string, string>();
  for (const { oldId, node } of entries) {
    const newId = freshNodeId(used);
    idMap.set(oldId, newId);
    if (!bookMap.has(oldId)) bookMap.set(oldId, newId);
    node.id = newId;
    nodes[newId] = node;
    if (node.child !== undefined && node.child !== null) {
      if (asObject(node.child)) {
        regenerateGraph(node.child, used, bookMap);
      } else {
        delete node.child;
      }
    }
  }
  const rawEdges = Array.isArray(graph.edges) ? graph.edges : [];
  const edges: Edge[] = [];
  for (const rawEdge of rawEdges) {
    const edge = asObject(rawEdge);
    if (!edge) continue;
    const from = typeof edge.from === "string" ? idMap.get(edge.from) : undefined;
    const to = typeof edge.to === "string" ? idMap.get(edge.to) : undefined;
    if (!from || !to) continue;
    const next: Edge = { from, to };
    if (edge.style !== undefined && edge.style !== null) {
      next.style = edge.style as Edge["style"];
    }
    edges.push(next);
  }
  graph.edges = edges;
}

function remapSnapshotGraph(
  graph: Record<string, unknown>,
  nodeMap: Map<string, string>,
  used: Set<string>,
): void {
  const nodes = asObject(graph.nodes);
  if (!nodes) return;
  const entries: Array<{ oldId: string; node: Record<string, unknown> }> = [];
  for (const oldId of Object.keys(nodes)) {
    const node = asObject(nodes[oldId]);
    if (node) entries.push({ oldId, node });
    delete nodes[oldId];
  }
  for (const { oldId, node } of entries) {
    let newId = nodeMap.get(oldId);
    if (!newId) {
      newId = freshNodeId(used);
      nodeMap.set(oldId, newId);
    }
    node.id = newId;
    nodes[newId] = node;
    if (node.child !== undefined && node.child !== null) {
      const child = asObject(node.child);
      if (child) remapSnapshotGraph(child, nodeMap, used);
      else delete node.child;
    }
  }
  if (Array.isArray(graph.edges)) {
    for (const rawEdge of graph.edges) {
      const edge = asObject(rawEdge);
      if (!edge) continue;
      if (typeof edge.from === "string") {
        const mapped = nodeMap.get(edge.from);
        if (mapped) edge.from = mapped;
      }
      if (typeof edge.to === "string") {
        const mapped = nodeMap.get(edge.to);
        if (mapped) edge.to = mapped;
      }
    }
  }
}

function remapSceneVersions(
  graph: unknown,
  nodeMap: Map<string, string>,
  used: Set<string>,
): void {
  const g = asObject(graph);
  if (!g) return;
  const nodes = asObject(g.nodes);
  if (!nodes) return;
  for (const rawNode of Object.values(nodes)) {
    const node = asObject(rawNode);
    if (!node) continue;
    if (Array.isArray(node.sceneVersions)) {
      for (const rawVersion of node.sceneVersions) {
        const version = asObject(rawVersion);
        if (!version) continue;
        const snapshot = asObject(version.snapshot);
        if (!snapshot) continue;
        if (typeof node.id === "string") snapshot.id = node.id;
        if (snapshot.child !== undefined && snapshot.child !== null) {
          const child = asObject(snapshot.child);
          if (child) remapSnapshotGraph(child, nodeMap, used);
        }
      }
    }
    if (node.child !== undefined && node.child !== null) {
      remapSceneVersions(node.child, nodeMap, used);
    }
  }
}

function remapGraphMarks(value: unknown, visit: (mark: Record<string, unknown>) => void): void {
  const graph = asObject(value);
  if (!graph) return;
  const nodes = asObject(graph.nodes);
  if (!nodes) return;
  for (const rawNode of Object.values(nodes)) {
    const node = asObject(rawNode);
    if (!node) continue;
    if (Array.isArray(node.termMarks)) {
      for (const rawMark of node.termMarks) {
        const mark = asObject(rawMark);
        if (mark) visit(mark);
      }
    }
    if (node.child !== undefined && node.child !== null) {
      remapGraphMarks(node.child, visit);
    }
    if (Array.isArray(node.sceneVersions)) {
      for (const rawVersion of node.sceneVersions) {
        const version = asObject(rawVersion);
        if (!version) continue;
        const snapshot = asObject(version.snapshot);
        if (snapshot) remapGraphMarks({ nodes: { s: snapshot } }, visit);
      }
    }
  }
}

function remapMark(
  mark: Record<string, unknown>,
  entries: ImportedBookEntry[],
  single: ImportedBookEntry | null,
  maps: Map<ImportedBookEntry, Map<string, string>>,
): void {
  if (typeof mark.targetNodeId !== "string") return;
  const target = single ?? entries.find((e) => e.oldBookId === mark.targetBookId);
  if (!target) return;
  const nodeMap = maps.get(target);
  if (!nodeMap) return;
  const targetNodeId = nodeMap.get(mark.targetNodeId);
  if (!targetNodeId) return;
  mark.targetBookId = target.book.id;
  mark.targetNodeId = targetNodeId;
  if (Array.isArray(mark.targetPath)) {
    mark.targetPath = mark.targetPath.map((id) =>
      typeof id === "string" ? (nodeMap.get(id) ?? id) : id,
    );
  }
}

function regenerateIds(
  lib: Library,
  entries: ImportedBookEntry[],
  archive: ArchiveItem[],
): void {
  const usedNodeIds = collectUsedNodeIds(lib, entries, archive);
  const nodeMaps = new Map<ImportedBookEntry, Map<string, string>>();
  for (const entry of entries) {
    const nodeMap = new Map<string, string>();
    nodeMaps.set(entry, nodeMap);
    regenerateGraph(entry.book.root, usedNodeIds, nodeMap);
    remapSceneVersions(entry.book.root, nodeMap, usedNodeIds);
  }

  const single = entries.length === 1 && entries[0].oldBookId === null ? entries[0] : null;
  for (const entry of entries) {
    remapGraphMarks(entry.book.root, (mark) => remapMark(mark, entries, single, nodeMaps));
  }

  if (archive.length > 0) {
    const usedArchiveIds = new Set<string>();
    for (const item of lib.archive ?? []) {
      const raw = asObject(item);
      if (raw && typeof raw.id === "string") usedArchiveIds.add(raw.id);
    }
    for (const item of archive) {
      if (typeof item.id === "string") usedArchiveIds.add(item.id);
    }
    for (const item of archive) {
      let id = genArchiveId();
      while (usedArchiveIds.has(id)) id = genArchiveId();
      usedArchiveIds.add(id);
      item.id = id;
      remapGraphMarks(item.fragment, (mark) => remapMark(mark, entries, null, nodeMaps));
    }
  }
}

/**
 * Общий импорт раздела для обоих адаптеров. Валидирует входной JSON до
 * мутации библиотеки, переназначает ID узлов/архива, перенаправляет метки
 * и рёбра, нормализует статусы/корни и перенумеровывает блоки.
 */
export function applyBookImport(
  lib: Library,
  jsonData: string,
  fallbackName?: string,
): ImportResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonData);
  } catch {
    throw new Error(t("io.invalidJson"));
  }
  const obj = asObject(parsed);
  if (!obj) throw new Error(t("io.unknownFormat"));

  let kind: ImportResult["kind"];
  let entries: ImportedBookEntry[] = [];
  let archive: ArchiveItem[] = [];
  const usedBookIds = new Set<string>(Object.keys(lib.books ?? {}));

  if (obj.format === "plot-blueprint-book" && asObject(obj.root)) {
    const id = freshBookId(usedBookIds);
    const book: Book = {
      id,
      name:
        typeof obj.name === "string" && obj.name
          ? obj.name
          : fallbackName || t("io.importName"),
      root: obj.root as Graph,
      nextNum: readPositiveInt(obj.nextNum, 1),
      status: normalizeStatus(obj.status),
      pinnedEmojis: readPinned(obj.pinnedEmojis),
    };
    entries = [{ oldBookId: null, book }];
    kind = "section";
  } else if (asObject(obj.books)) {
    const books = asObject(obj.books) as Record<string, unknown>;
    const keys = Object.keys(books);
    if (keys.length === 0) throw new Error(t("io.noSections"));
    for (const bid of keys) {
      const raw = asObject(books[bid]);
      if (!raw) continue;
      const nid = freshBookId(usedBookIds);
      const rootRaw = asObject(raw.root);
      const book: Book = {
        id: nid,
        name: typeof raw.name === "string" && raw.name ? raw.name : t("io.importName"),
        root: rootRaw ? (rootRaw as unknown as Graph) : { nodes: {}, edges: [] },
        nextNum: readPositiveInt(raw.nextNum, 1),
        status: normalizeStatus(raw.status),
        pinnedEmojis: readPinned(raw.pinnedEmojis),
      };
      entries.push({ oldBookId: bid, book });
    }
    if (entries.length === 0) throw new Error(t("io.noSections"));
    if (Array.isArray(obj.archive)) {
      archive = (obj.archive as unknown[]).filter(
        (item) => asObject(item) !== null,
      ) as unknown as ArchiveItem[];
    }
    kind = "sections";
  } else if (asObject(obj.nodes) && Array.isArray(obj.edges)) {
    const id = freshBookId(usedBookIds);
    const root: Graph = {
      nodes: asObject(obj.nodes) as Record<string, Node>,
      edges: obj.edges as Edge[],
    };
    const view = asObject(obj.view);
    if (
      view &&
      typeof view.x === "number" &&
      typeof view.y === "number" &&
      typeof view.z === "number"
    ) {
      root.view = { x: view.x, y: view.y, z: view.z };
    }
    const book: Book = {
      id,
      name: fallbackName || t("io.importName"),
      root,
      nextNum: 1,
      status: "progress",
      pinnedEmojis: [],
    };
    entries = [{ oldBookId: null, book }];
    kind = "graph";
  } else {
    throw new Error(t("io.unknownFormat"));
  }

  regenerateIds(lib, entries, archive);

  for (const entry of entries) lib.books[entry.book.id] = entry.book;
  if (archive.length > 0) lib.archive = lib.archive.concat(archive);
  const first = entries[0].book;
  lib.currentBookId = first.id;
  lib.currentPath = [];

  normalizeLibrary(lib);
  const created = lib.books[first.id] ?? first;
  return {
    book: created,
    kind,
    count: kind === "sections" ? entries.length : 1,
  };
}
