// Copyright (c) 2026 Wereyu-rus. All rights reserved. Proprietary — see src/pro/LICENSE
import { findNodeInBook, getNextNum, traverseGraph } from "../domain/graph";
import { genId } from "../domain/ids";
import { previewText } from "../domain/history";
import { renumberBook } from "../domain/renumbering";
import type { Book, Graph, Library, Node, SceneVersion, SceneVersionScope } from "../domain/types";
import type { Store } from "../state/store";
import { collectStats } from "./stats";

export const MAX_SCENE_VERSIONS = 20;
export const MAX_VERSION_NAME = 80;

interface SavedTreeEntry {
  num: number;
  view: Graph["view"];
}

export function makeSnapshot(node: Node, scope: SceneVersionScope): Node {
  const raw = JSON.stringify(node, (_key: string, value: unknown) => {
    if (_key === "sceneVersions" || _key === "view") return undefined;
    return value;
  });
  const snapshot = JSON.parse(raw) as Node;
  if (scope === "node") delete snapshot.child;
  return snapshot;
}

export function measure(node: Node, scope: SceneVersionScope): { words: number; nodes: number } {
  let target = node;
  if (scope === "node") {
    target = { ...node };
    delete target.child;
  }
  const stats = collectStats({ nodes: { [node.id]: target }, edges: [] });
  return { words: stats.words, nodes: stats.nodes };
}

function readVersions(store: Store, node: Node | null | undefined, nodeId: string): SceneVersion[] {
  if (node && Array.isArray(node.sceneVersions)) return node.sceneVersions;
  return store.sceneVersionsOf(nodeId);
}

function makeVersionId(existing: readonly SceneVersion[]): string {
  let id = "";
  do {
    id = "v" + Math.random().toString(36).slice(2, 10).padEnd(8, "0");
  } while (existing.some((version) => version.id === id));
  return id;
}

export function saveSceneVersion(
  store: Store,
  nodeId: string,
  name: string,
  scope: SceneVersionScope,
  now: number = Date.now(),
): SceneVersion | null {
  const clean = (name || "").trim().slice(0, MAX_VERSION_NAME);
  if (!clean) return null;
  const found = findNodeInBook(store.currentBook(), nodeId);
  if (!found) return null;
  const node = found.node;
  const old = readVersions(store, node, nodeId);
  if (old.length >= MAX_SCENE_VERSIONS) return null;
  const metrics = measure(node, scope);
  const version: SceneVersion = {
    id: makeVersionId(old),
    name: clean,
    createdAt: now,
    scope,
    words: metrics.words,
    nodes: metrics.nodes,
    preview: previewText(node),
    snapshot: makeSnapshot(node, scope),
  };
  node.sceneVersions = [...old, version];
  store.recordHistory();
  store.scheduleSave();
  return version;
}

export function deleteSceneVersion(store: Store, nodeId: string, versionId: string): boolean {
  const found = findNodeInBook(store.currentBook(), nodeId);
  if (!found) return false;
  const node = found.node;
  const old = readVersions(store, node, nodeId);
  const next = old.filter((version) => version.id !== versionId);
  if (next.length === old.length) return false;
  node.sceneVersions = next;
  store.recordHistory();
  store.scheduleSave();
  return true;
}

function collectLibraryIds(library: Library): Set<string> {
  const used = new Set<string>();
  for (const bookId of Object.keys(library.books)) {
    const book = library.books[bookId];
    if (!book || !book.root) continue;
    traverseGraph(book.root, (node) => {
      if (typeof node.id === "string") used.add(node.id);
    });
  }
  return used;
}

function collectGraphIds(g: Graph | null | undefined, out: Set<string>): void {
  if (!g) return;
  traverseGraph(g, (node) => {
    if (typeof node.id === "string") out.add(node.id);
  });
}

function prepareChildGraph(
  g: Graph,
  used: Set<string>,
  snapshotIds: Set<string>,
  saved: Map<string, SavedTreeEntry>,
): void {
  if (!g.nodes || typeof g.nodes !== "object" || Array.isArray(g.nodes)) g.nodes = {};
  if (!Array.isArray(g.edges)) g.edges = [];
  const nodes = g.nodes;
  const entries: Array<{ oldKey: string; node: Node }> = [];
  for (const oldKey of Object.keys(nodes)) {
    const node = nodes[oldKey];
    delete nodes[oldKey];
    if (node && typeof node === "object") entries.push({ oldKey, node });
  }
  const idMap = new Map<string, string>();
  for (const { oldKey, node } of entries) {
    const oldId = typeof node.id === "string" && node.id ? node.id : oldKey;
    let newId = oldId;
    if (used.has(newId)) {
      do {
        newId = genId();
      } while (used.has(newId) || snapshotIds.has(newId) || saved.has(newId));
    }
    used.add(newId);
    idMap.set(oldKey, newId);
    idMap.set(oldId, newId);
    node.id = newId;
    nodes[newId] = node;
    if (node.child && typeof node.child === "object" && !Array.isArray(node.child)) {
      prepareChildGraph(node.child, used, snapshotIds, saved);
    }
  }
  for (const edge of g.edges) {
    if (!edge || typeof edge !== "object") continue;
    const from = idMap.get(edge.from);
    const to = idMap.get(edge.to);
    if (from) edge.from = from;
    if (to) edge.to = to;
  }
}

function restoreTreeMeta(
  g: Graph,
  saved: Map<string, SavedTreeEntry>,
  book: Book,
  store: Store,
): void {
  for (const id of Object.keys(g.nodes)) {
    const node = g.nodes[id];
    const prev = saved.get(node.id);
    node.num = prev ? prev.num : getNextNum(book);
    if (node.child && node.child.nodes) {
      if (prev && prev.view) {
        node.child.view = JSON.parse(JSON.stringify(prev.view)) as Graph["view"];
      }
      restoreTreeMeta(node.child, saved, book, store);
    }
    const cached = store.sceneVersionsOf(node.id);
    if (cached.length > 0) node.sceneVersions = cached;
  }
}

const RESTORED_FIELDS = [
  "text",
  "w",
  "h",
  "customSize",
  "color",
  "icon",
  "type",
  "pageTitle",
  "pageTheme",
  "pageFontSize",
  "pageAlign",
  "termMarks",
] as const;

export function restoreSceneVersion(store: Store, nodeId: string, versionId: string): boolean {
  const initial = findNodeInBook(store.currentBook(), nodeId);
  if (!initial) return false;
  const initialVersions = readVersions(store, initial.node, nodeId);
  const initialVersion = initialVersions.find((version) => version.id === versionId);
  if (!initialVersion || !initialVersion.snapshot) return false;
  let restored = false;
  store.applyBatch(() => {
    const book = store.currentBook();
    const found = findNodeInBook(book, nodeId);
    if (!book || !found) return false;
    const node = found.node;
    const versions = readVersions(store, node, nodeId);
    const version = versions.find((item) => item.id === versionId);
    if (!version || !version.snapshot) return false;
    const snapshot = JSON.parse(JSON.stringify(version.snapshot)) as Node;
    const record = node as unknown as Record<string, unknown>;
    const snapRecord = snapshot as unknown as Record<string, unknown>;
    for (const field of RESTORED_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(snapshot, field)) {
        record[field] = snapRecord[field];
      } else {
        delete record[field];
      }
    }
    if (version.scope === "branch") {
      const oldChild = node.child;
      const saved = new Map<string, SavedTreeEntry>();
      const saveTree = (g: Graph | null | undefined): void => {
        if (!g || !g.nodes) return;
        for (const id of Object.keys(g.nodes)) {
          const childNode = g.nodes[id];
          saved.set(childNode.id, {
            num: childNode.num,
            view: childNode.child?.view,
          });
          if (childNode.child) saveTree(childNode.child);
        }
      };
      saveTree(oldChild);
      const oldRootChildView = oldChild?.view;
      const used = collectLibraryIds(store.library);
      const replacedIds = new Set<string>();
      collectGraphIds(oldChild, replacedIds);
      for (const id of replacedIds) used.delete(id);
      if (snapshot.child && typeof snapshot.child === "object" && snapshot.child.nodes) {
        const snapshotIds = new Set<string>();
        collectGraphIds(snapshot.child, snapshotIds);
        prepareChildGraph(snapshot.child, used, snapshotIds, saved);
        if (oldRootChildView) {
          snapshot.child.view = JSON.parse(JSON.stringify(oldRootChildView)) as Graph["view"];
        } else {
          delete snapshot.child.view;
        }
        node.child = snapshot.child;
        restoreTreeMeta(node.child, saved, book, store);
      } else {
        delete node.child;
      }
      renumberBook(book);
    }
    restored = true;
    return true;
  });
  return restored;
}
