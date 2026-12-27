import type { Locale } from "../../i18n";
import { getLocale } from "../../i18n";
import type { Book, Node, TermMark } from "../../domain/types";

/**
 * Рендеринг книги в чистый HTML/XHTML для печати и EPUB.
 * Только доменные структуры и строки: никакого DOM, кроме опционального
 * использования в printBook().
 */

export function sanitizeXmlText(input: unknown): string {
  const value = String(input ?? "");
  let out = "";
  for (const ch of value) {
    const cp = ch.codePointAt(0) ?? 0;
    if (
      cp === 0x09 ||
      cp === 0x0a ||
      cp === 0x0d ||
      (cp >= 0x20 && cp <= 0xd7ff) ||
      (cp >= 0xe000 && cp <= 0xfffd) ||
      (cp >= 0x10000 && cp <= 0x10ffff)
    ) {
      out += ch;
    }
  }
  return out;
}

export function escapeXml(input: unknown): string {
  const map: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  };
  return sanitizeXmlText(input).replace(/[&<>"']/g, (ch) => map[ch]);
}

export function nodeAnchorId(nodeId: string): string {
  const safe = String(nodeId ?? "").replace(/[^A-Za-z0-9_.-]/g, "_");
  return "b-" + (safe || "node");
}

export function nodeTitle(node: Node): string {
  const title = sanitizeXmlText(node.pageTitle || "").trim();
  if (title) return title;
  const first = sanitizeXmlText(node.text || "")
    .replace(/\r\n?/g, "\n")
    .split("\n")[0]
    .trim();
  if (first) return first;
  return "§" + (node.num ?? "?");
}

function normalizedTextLines(node: Node): string[] {
  return sanitizeXmlText(node.text || "")
    .replace(/\r\n?/g, "\n")
    .split("\n");
}

function titleIsFirstLine(node: Node): boolean {
  const first = normalizedTextLines(node)[0].trim();
  return first.length > 0 && first === nodeTitle(node);
}

export function nodeBody(node: Node): string {
  const lines = normalizedTextLines(node);
  if (!titleIsFirstLine(node)) return lines.join("\n");
  return lines.slice(1).join("\n");
}

export interface ChapterNode {
  node: Node;
  depth: number;
  anchorId: string;
  title: string;
}

export interface BookChapter {
  index: number;
  id: string;
  fileName: string;
  title: string;
  nodes: ChapterNode[];
}

export interface AnchorTarget {
  chapterIndex: number;
  chapterId: string;
  fileName: string;
  anchorId: string;
}

function collectChapterNodes(node: Node, depth: number, out: ChapterNode[]): void {
  out.push({
    node,
    depth,
    anchorId: nodeAnchorId(node.id),
    title: nodeTitle(node),
  });
  if (node.child) {
    for (const childId of Object.keys(node.child.nodes)) {
      collectChapterNodes(node.child.nodes[childId], depth + 1, out);
    }
  }
}

/** Одна глава (XHTML-файл) на каждый корневой блок книги. */
export function collectBookChapters(book: Book): BookChapter[] {
  const chapters: BookChapter[] = [];
  const rootNodes = book.root && book.root.nodes ? book.root.nodes : {};
  Object.keys(rootNodes).forEach((id, i) => {
    const node = rootNodes[id];
    if (!node) return;
    const nodes: ChapterNode[] = [];
    collectChapterNodes(node, 0, nodes);
    const index = i + 1;
    chapters.push({
      index,
      id: "chapter-" + index,
      fileName: "chapter-" + String(index).padStart(3, "0") + ".xhtml",
      title: nodes[0].title,
      nodes,
    });
  });
  return chapters;
}

export function buildAnchorIndex(chapters: BookChapter[]): Map<string, AnchorTarget> {
  const map = new Map<string, AnchorTarget>();
  for (const chapter of chapters) {
    for (const entry of chapter.nodes) {
      if (!map.has(entry.node.id)) {
        map.set(entry.node.id, {
          chapterIndex: chapter.index,
          chapterId: chapter.id,
          fileName: chapter.fileName,
          anchorId: entry.anchorId,
        });
      }
    }
  }
  return map;
}

export type TermLinkResolver = (mark: TermMark) => string | null;

interface MarkOccurrence {
  start: number;
  end: number;
  mark: TermMark;
}

function findOccurrences(line: string, marks: TermMark[] | null | undefined): MarkOccurrence[] {
  if (!marks || !marks.length) return [];
  const lower = line.toLowerCase();
  const candidates: Array<MarkOccurrence & { len: number }> = [];
  for (const mark of marks) {
    const term = sanitizeXmlText(mark.term || "");
    if (!term) continue;
    const termLower = term.toLowerCase();
    let pos = 0;
    while (true) {
      const idx = lower.indexOf(termLower, pos);
      if (idx === -1) break;
      candidates.push({ start: idx, end: idx + term.length, mark, len: term.length });
      pos = idx + term.length;
    }
  }
  candidates.sort((a, b) => (a.start !== b.start ? a.start - b.start : b.len - a.len));
  const chosen: MarkOccurrence[] = [];
  let lastEnd = 0;
  for (const c of candidates) {
    if (c.start >= lastEnd) {
      chosen.push({ start: c.start, end: c.end, mark: c.mark });
      lastEnd = c.end;
    }
  }
  return chosen;
}

function renderInline(
  line: string,
  marks: TermMark[] | null | undefined,
  resolveLink: TermLinkResolver,
): string {
  const occurrences = findOccurrences(line, marks);
  if (!occurrences.length) return escapeXml(line);
  let html = "";
  let cursor = 0;
  for (const occ of occurrences) {
    if (occ.start > cursor) html += escapeXml(line.slice(cursor, occ.start));
    const term = line.slice(occ.start, occ.end);
    const href = resolveLink(occ.mark);
    if (href) {
      html +=
        '<a class="term-mark" href="' +
        escapeXml(href) +
        '">' +
        escapeXml(term) +
        "</a>";
    } else {
      html += escapeXml(term);
    }
    cursor = occ.end;
  }
  if (cursor < line.length) html += escapeXml(line.slice(cursor));
  return html;
}

function renderParagraphs(node: Node, resolveLink: TermLinkResolver): string {
  const body = nodeBody(node);
  if (!body.trim()) return "";
  const lines = body.split("\n");
  const out: string[] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    out.push("<p>" + renderInline(line, node.termMarks, resolveLink) + "</p>");
  }
  return out.join("\n");
}

export function renderChapterContent(
  chapter: BookChapter,
  resolveLink: TermLinkResolver,
): string {
  const parts: string[] = [];
  for (const entry of chapter.nodes) {
    const level = Math.min(6, entry.depth + 1);
    const heading = titleIsFirstLine(entry.node)
      ? renderInline(entry.title, entry.node.termMarks, resolveLink)
      : escapeXml(entry.title);
    parts.push(
      "<h" + level + ' id="' + escapeXml(entry.anchorId) + '">' + heading + "</h" + level + ">",
    );
    const paragraphs = renderParagraphs(entry.node, resolveLink);
    if (paragraphs) parts.push(paragraphs);
  }
  return parts.join("\n");
}

export const BOOK_PRINT_CSS = `
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #fff; color: #111; }
body { font: 16px/1.55 Georgia, "Times New Roman", serif; }
.book-print { max-width: 760px; margin: 0 auto; padding: 32px 24px; }
.book-cover { margin-bottom: 32px; border-bottom: 1px solid #ccc; padding-bottom: 16px; }
.book-cover h1 { font-size: 32px; margin: 0; }
.book-chapter { margin-bottom: 32px; }
.book-print h1, .book-print h2, .book-print h3,
.book-print h4, .book-print h5, .book-print h6 { line-height: 1.25; margin: 1.2em 0 .5em; }
.book-print h1 { font-size: 26px; }
.book-print h2 { font-size: 22px; }
.book-print h3 { font-size: 19px; }
.book-print h4 { font-size: 17px; }
.book-print h5, .book-print h6 { font-size: 16px; }
.book-print p { margin: 0 0 .75em; }
.book-print a.term-mark { color: #1a4f9c; text-decoration: underline; }
@media print {
  html, body { height: auto !important; overflow: visible !important; }
  .book-print { max-width: none; padding: 0; }
  .book-chapter { page-break-before: always; }
  .book-chapter:first-child { page-break-before: auto; }
  h1, h2, h3, h4, h5, h6 { page-break-after: avoid; }
}
`;

function wrapDocument(
  title: string,
  locale: Locale,
  bodyHtml: string,
  withPrintRoot: boolean,
): string {
  const main = withPrintRoot
    ? '<main id="printRoot" class="book-print">\n' + bodyHtml + "\n</main>"
    : bodyHtml;
  return (
    "<!DOCTYPE html>\n" +
    '<html lang="' +
    escapeXml(locale) +
    '">\n' +
    "<head>\n" +
    '<meta charset="utf-8">\n' +
    "<title>" +
    escapeXml(title) +
    "</title>\n" +
    "<style>" +
    BOOK_PRINT_CSS +
    "</style>\n" +
    "</head>\n" +
    "<body>\n" +
    main +
    "\n</body>\n</html>\n"
  );
}

function bookTitle(book: Book): string {
  return sanitizeXmlText(book.name || "").trim() || "Rizoma";
}

function renderChaptersBody(book: Book, onlyFirstChapter: boolean): string {
  const chapters = collectBookChapters(book);
  const anchors = buildAnchorIndex(chapters);
  const limitChapter = onlyFirstChapter && chapters.length ? chapters[0].index : Infinity;
  const resolveLink: TermLinkResolver = (mark) => {
    if (mark.targetBookId !== book.id) return null;
    const target = anchors.get(mark.targetNodeId);
    if (!target || target.chapterIndex > limitChapter) return null;
    return "#" + target.anchorId;
  };
  const body: string[] = [
    '<header class="book-cover"><h1>' + escapeXml(bookTitle(book)) + "</h1></header>",
  ];
  for (const chapter of chapters) {
    if (chapter.index > limitChapter) break;
    body.push(
      '<section class="book-chapter" id="' +
        escapeXml(chapter.id) +
        '">\n' +
        renderChapterContent(chapter, resolveLink) +
        "\n</section>",
    );
  }
  return body.join("\n");
}

/** Полная книга как самостоятельный HTML-документ (для печати/предпросмотра). */
export function renderBookHtml(book: Book): string {
  return wrapDocument(bookTitle(book), getLocale(), renderChaptersBody(book, false), true);
}

/** Превью первой главы книги для незаблокированного просмотра. */
export function renderBookPreviewHtml(book: Book): string {
  return wrapDocument(bookTitle(book), getLocale(), renderChaptersBody(book, true), true);
}

/** HTML-содержимое книги без обёртки документа (для `#printRoot`). */
export function renderBookBodyHtml(book: Book): string {
  return renderChaptersBody(book, false);
}
