// Copyright (c) 2026 Wereyu-rus. All rights reserved. Proprietary — see src/pro/LICENSE
import { createNode, traverseGraph } from "../domain/graph";
import { resolveTermTarget } from "../domain/termMarks";
import type { Book, Library, Node, TermMark } from "../domain/types";
import type { Store } from "../state/store";
import { findMatches, quoteAround } from "./textMatch";
import type { Quote } from "./textMatch";

export interface NodeLoc {
  bookId: string;
  path: string[];
  nodeId: string;
}

export interface WikiMention {
  loc: NodeLoc;
  num: number;
  title: string;
  count: number;
  quotes: Quote[];
  marked: boolean;
}

export interface WikiEntry {
  key: string;
  term: string;
  mentionCount: number;
  target: NodeLoc | null;
  mentions: WikiMention[];
}

export type WikiFilter = "all" | "linked" | "orphan";

interface NodeInfo {
  node: Node;
  path: string[];
  markKeys: Set<string>;
}

interface TargetCandidate {
  loc: NodeLoc;
  count: number;
}

export function termKey(term: string): string {
  return (term || "").trim().normalize("NFC").toLowerCase();
}

function blockTitle(node: Node): string {
  const title = (node.pageTitle || "").trim();
  if (title) return title;
  const firstLine = (node.text || "").trim().split(/\r?\n/)[0] || "";
  return firstLine.length > 60 ? firstLine.slice(0, 60) + "…" : firstLine;
}

function resolveTarget(
  library: Library,
  book: Book,
  marks: readonly TermMark[],
  paths: Map<string, string[]>,
): NodeLoc | null {
  const candidates = new Map<string, TargetCandidate>();
  const order: string[] = [];
  for (const mark of marks) {
    let loc: NodeLoc | null = null;
    if (mark.targetBookId === book.id) {
      const path = paths.get(mark.targetNodeId);
      if (path) {
        loc = { bookId: book.id, path: path.slice(), nodeId: mark.targetNodeId };
      }
    } else {
      const resolved = resolveTermTarget(library, mark);
      if (resolved.exists) {
        loc = {
          bookId: resolved.bookId,
          path: resolved.path.slice(),
          nodeId: resolved.nodeId,
        };
      }
    }
    if (!loc) continue;
    const id = loc.bookId + "\u0000" + loc.nodeId;
    const existing = candidates.get(id);
    if (existing) {
      existing.count += 1;
    } else {
      candidates.set(id, { loc, count: 1 });
      order.push(id);
    }
  }
  let best: NodeLoc | null = null;
  let bestCount = 0;
  for (const id of order) {
    const candidate = candidates.get(id);
    if (candidate && candidate.count > bestCount) {
      bestCount = candidate.count;
      best = candidate.loc;
    }
  }
  return best;
}

export function collectWiki(library: Library, book: Book): WikiEntry[] {
  const nodes: NodeInfo[] = [];
  const paths = new Map<string, string[]>();
  const termSpellings = new Map<string, string>();
  const marksByKey = new Map<string, TermMark[]>();

  traverseGraph(book.root, (node, path) => {
    const ownPath = path.slice();
    const markKeys = new Set<string>();
    const marks = Array.isArray(node.termMarks) ? node.termMarks : [];
    for (const mark of marks) {
      if (!mark) continue;
      const key = termKey(mark.term);
      if (!key) continue;
      if (!termSpellings.has(key)) termSpellings.set(key, mark.term.trim());
      let list = marksByKey.get(key);
      if (!list) {
        list = [];
        marksByKey.set(key, list);
      }
      list.push(mark);
      markKeys.add(key);
    }
    nodes.push({ node, path: ownPath, markKeys });
    paths.set(node.id, ownPath);
  });

  const entries: WikiEntry[] = [];
  const matchOpts = { caseSensitive: false, wholeWord: true };
  for (const [key, term] of termSpellings) {
    const target = resolveTarget(library, book, marksByKey.get(key) ?? [], paths);
    const mentions: WikiMention[] = [];
    for (const info of nodes) {
      if (target && target.bookId === book.id && target.nodeId === info.node.id) continue;
      const text = info.node.text || "";
      const pageTitle = info.node.pageTitle || "";
      const textMatches = findMatches(text, term, matchOpts);
      const titleMatches = pageTitle ? findMatches(pageTitle, term, matchOpts) : [];
      const count = textMatches.length + titleMatches.length;
      const marked = info.markKeys.has(key);
      if (count === 0 && !marked) continue;
      const quotes: Quote[] = [];
      for (const match of textMatches) {
        if (quotes.length >= 3) break;
        quotes.push(quoteAround(text, match));
      }
      for (const match of titleMatches) {
        if (quotes.length >= 3) break;
        quotes.push(quoteAround(pageTitle, match));
      }
      mentions.push({
        loc: { bookId: book.id, path: info.path.slice(), nodeId: info.node.id },
        num: info.node.num,
        title: blockTitle(info.node),
        count,
        quotes,
        marked,
      });
    }
    entries.push({
      key,
      term,
      mentionCount: mentions.length,
      target,
      mentions,
    });
  }

  entries.sort((a, b) => a.term.localeCompare(b.term));
  return entries;
}

export function filterWiki(entries: WikiEntry[], filter: WikiFilter, query: string): WikiEntry[] {
  const keyQuery = termKey(query);
  return entries.filter((entry) => {
    if (filter === "linked" && !entry.target) return false;
    if (filter === "orphan" && entry.target) return false;
    if (keyQuery && !termKey(entry.term).includes(keyQuery)) return false;
    return true;
  });
}

export function createTermCard(store: Store, entry: WikiEntry): Node | null {
  if (entry.target !== null) return null;
  let created: Node | null = null;
  store.applyBatch(() => {
    const book = store.currentBook();
    if (!book) return false;
    const graph = store.currentGraph();
    const node = createNode(graph, book, 0, 0);
    node.text = entry.term;
    const targetBookId = book.id;
    const targetPath = store.path.slice();
    traverseGraph(book.root, (candidate) => {
      if (!Array.isArray(candidate.termMarks)) return;
      for (const mark of candidate.termMarks) {
        if (!mark) continue;
        if (termKey(mark.term) !== entry.key) continue;
        if (resolveTermTarget(store.library, mark).exists) continue;
        mark.targetBookId = targetBookId;
        mark.targetPath = targetPath.slice();
        mark.targetNodeId = node.id;
      }
    });
    created = node;
    return true;
  });
  return created;
}
