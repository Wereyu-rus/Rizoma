// Copyright (c) 2026 Wereyu-rus. All rights reserved. Proprietary — see src/pro/LICENSE
import { traverseGraph } from "../domain/graph";
import type { Book, Node, TermMark } from "../domain/types";
import type { Store } from "../state/store";
import { replaceMatches, findMatches, quoteAround } from "./textMatch";
import type { MatchOptions, Quote } from "./textMatch";
import { termKey } from "./wiki";

export interface ReplaceOptions extends MatchOptions {
  updateTerms: boolean;
}

export interface ReplaceHit {
  nodeId: string;
  path: string[];
  num: number;
  title: string;
  count: number;
  quotes: Quote[];
}

export interface ReplacePreview {
  hits: ReplaceHit[];
  total: number;
  blocks: number;
}

function blockTitle(node: Node): string {
  const title = (node.pageTitle || "").trim();
  if (title) return title;
  const firstLine = (node.text || "").trim().split(/\r?\n/)[0] || "";
  return firstLine.length > 60 ? firstLine.slice(0, 60) + "…" : firstLine;
}

export function previewReplace(book: Book, query: string, opts: MatchOptions): ReplacePreview {
  const hits: ReplaceHit[] = [];
  let total = 0;
  if (!query) return { hits, total: 0, blocks: 0 };
  traverseGraph(book.root, (node, path) => {
    const text = node.text || "";
    const textMatches = findMatches(text, query, opts);
    const pageTitle = node.pageTitle || "";
    const titleMatches = pageTitle ? findMatches(pageTitle, query, opts) : [];
    const count = textMatches.length + titleMatches.length;
    if (count === 0) return;
    const quotes: Quote[] = [];
    for (const match of textMatches) {
      if (quotes.length >= 3) break;
      quotes.push(quoteAround(text, match));
    }
    for (const match of titleMatches) {
      if (quotes.length >= 3) break;
      quotes.push(quoteAround(pageTitle, match));
    }
    hits.push({
      nodeId: node.id,
      path: path.slice(),
      num: node.num,
      title: blockTitle(node),
      count,
      quotes,
    });
    total += count;
  });
  return { hits, total, blocks: hits.length };
}

function updateNodeTerms(
  node: Node,
  query: string,
  replacement: string,
  opts: MatchOptions,
): void {
  if (!Array.isArray(node.termMarks) || node.termMarks.length === 0) return;
  const next: TermMark[] = [];
  const seen = new Set<string>();
  for (const mark of node.termMarks) {
    let term = mark.term || "";
    const result = replaceMatches(term, query, replacement, opts);
    if (result.count > 0) term = result.text;
    if (!term.trim()) continue;
    const key = termKey(term);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    if (term !== mark.term) next.push({ ...mark, term });
    else next.push(mark);
  }
  node.termMarks = next;
}

export function applyReplace(
  store: Store,
  query: string,
  replacement: string,
  opts: ReplaceOptions,
  nodeIds: ReadonlySet<string>,
): { replaced: number; blocks: number } {
  const empty = { replaced: 0, blocks: 0 };
  if (!query || query === replacement) return empty;
  let result = empty;
  const applied = store.applyBatch(() => {
    const book = store.currentBook();
    if (!book) return false;
    const selected: Node[] = [];
    traverseGraph(book.root, (node) => {
      if (nodeIds.has(node.id)) selected.push(node);
    });
    let replaced = 0;
    let blocks = 0;
    for (const node of selected) {
      let changed = false;
      const text = node.text || "";
      const textResult = replaceMatches(text, query, replacement, opts);
      if (textResult.count > 0) {
        node.text = textResult.text;
        replaced += textResult.count;
        changed = true;
      }
      if (typeof node.pageTitle === "string") {
        const titleResult = replaceMatches(node.pageTitle, query, replacement, opts);
        if (titleResult.count > 0) {
          node.pageTitle = titleResult.text;
          replaced += titleResult.count;
          changed = true;
        }
      }
      if (changed) blocks++;
    }
    if (replaced === 0) return false;
    if (opts.updateTerms) {
      for (const node of selected) updateNodeTerms(node, query, replacement, opts);
    }
    result = { replaced, blocks };
    return true;
  });
  return applied ? result : empty;
}
