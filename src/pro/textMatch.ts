// Copyright (c) 2026 Wereyu-rus. All rights reserved. Proprietary — see src/pro/LICENSE
import { escapeHtml } from "../ui/dom";

export interface MatchOptions {
  caseSensitive: boolean;
  wholeWord: boolean;
}

export interface TextMatch {
  start: number;
  end: number;
}

export interface Quote {
  before: string;
  hit: string;
  after: string;
}

const WORD_BEFORE = /[\p{L}\p{N}\p{M}_]$/u;
const WORD_AFTER = /^[\p{L}\p{N}\p{M}_]/u;

export function findMatches(text: string, query: string, opts: MatchOptions): TextMatch[] {
  const out: TextMatch[] = [];
  if (!query) return out;
  const escaped = query.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  const re = new RegExp(escaped, opts.caseSensitive ? "gu" : "giu");
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    if (opts.wholeWord) {
      const before = text.slice(Math.max(0, start - 2), start);
      const after = text.slice(end, end + 2);
      if (WORD_BEFORE.test(before) || WORD_AFTER.test(after)) {
        const cp = text.codePointAt(start);
        const step = cp !== undefined && cp > 0xffff ? 2 : 1;
        re.lastIndex = start + step;
        continue;
      }
    }
    out.push({ start, end });
  }
  return out;
}

export function replaceMatches(
  text: string,
  query: string,
  replacement: string,
  opts: MatchOptions,
): { text: string; count: number } {
  const matches = findMatches(text, query, opts);
  if (matches.length === 0) return { text, count: 0 };
  let out = "";
  let pos = 0;
  for (const match of matches) {
    out += text.slice(pos, match.start) + replacement;
    pos = match.end;
  }
  out += text.slice(pos);
  return { text: out, count: matches.length };
}

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, " ");
}

export function quoteAround(text: string, match: TextMatch, radius = 40): Quote {
  const start = Math.max(0, match.start - radius);
  const end = Math.min(text.length, match.end + radius);
  const before = collapseWhitespace(text.slice(start, match.start));
  const hit = collapseWhitespace(text.slice(match.start, match.end));
  const after = collapseWhitespace(text.slice(match.end, end));
  return {
    before: (start > 0 ? "…" : "") + before,
    hit,
    after: after + (end < text.length ? "…" : ""),
  };
}

export function quoteHtml(q: Quote): string {
  return escapeHtml(q.before) + "<mark>" + escapeHtml(q.hit) + "</mark>" + escapeHtml(q.after);
}
