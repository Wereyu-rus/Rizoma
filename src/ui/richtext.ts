import { t } from "../i18n";
import type { Node as DomainNode } from "../domain/types";
import { escapeHtml } from "./dom";

/**
 * Достать плоский текст из contenteditable.
 * Переносы строки кодируются как `\n` вне зависимости от того, как браузер
 * представил их в DOM: текстовый `\n`, `<br>` или блочный разделитель абзацев
 * `<div>`/`<p>` (дефолтный `defaultParagraphSeparator` contenteditable).
 * NBSP превращается в обычный пробел.
 */
export function extractPlainText(root: Node): string {
  let out = "";
  const walk = (node: Node): void => {
    if (node.nodeType === 3) {
      out += node.nodeValue || "";
      return;
    }
    if (node.nodeType === 1) {
      const elNode = node as HTMLElement;
      const tag = elNode.tagName;
      if (tag === "BR") {
        out += "\n";
        return;
      }
      // Блочный разделитель абзацев (DIV/P) — как перенос строки между строками.
      const isBlock = tag === "DIV" || tag === "P";
      if (isBlock && out.length > 0 && !out.endsWith("\n")) out += "\n";
      for (let i = 0; i < node.childNodes.length; i++) walk(node.childNodes[i]);
    }
  };
  walk(root);
  return out.replace(/\u00a0/g, " ");
}

/** Экранировать текст, превращая переносы строки (\n) в явные <br>. */
function escapeWithBreaks(text: string): string {
  return escapeHtml(text).replace(/\n/g, "<br>");
}

/** Собрать HTML с подсветкой меток-терминов (.term-mark) без перекрытий. */
export function buildRichHtml(text: string, node: DomainNode | null | undefined): string {
  if (!text) return "";
  const marks = node && node.termMarks ? node.termMarks : [];
  if (!marks.length) return escapeWithBreaks(text);

  const lower = text.toLowerCase();
  interface Candidate {
    start: number;
    end: number;
    markIdx: number;
    len: number;
  }
  const candidates: Candidate[] = [];
  for (let i = 0; i < marks.length; i++) {
    const term = (marks[i].term || "").trim();
    if (!term) continue;
    const tLow = term.toLowerCase();
    let pos = 0;
    while (true) {
      const idx = lower.indexOf(tLow, pos);
      if (idx === -1) break;
      candidates.push({ start: idx, end: idx + term.length, markIdx: i, len: term.length });
      pos = idx + term.length;
    }
  }
  candidates.sort((a, b) => (a.start !== b.start ? a.start - b.start : b.len - a.len));
  const chosen: Candidate[] = [];
  let lastEnd = 0;
  for (const c of candidates) {
    if (c.start >= lastEnd) {
      chosen.push(c);
      lastEnd = c.end;
    }
  }
  let html = "";
  let cur = 0;
  for (const ch of chosen) {
    if (ch.start > cur) html += escapeWithBreaks(text.slice(cur, ch.start));
    html +=
      '<span class="term-mark" data-mark-idx="' +
      ch.markIdx +
      '" contenteditable="false">' +
      escapeHtml(text.slice(ch.start, ch.end)) +
      "</span>";
    cur = ch.end;
  }
  if (cur < text.length) html += escapeWithBreaks(text.slice(cur));
  return html;
}

/** Подсветить первое вхождение запроса в тексте (для выдачи поиска/линковки). */
export function highlightMatch(text: string, q: string): string {
  if (!q) return escapeHtml(text);
  const lower = text.toLowerCase();
  const idx = lower.indexOf(q);
  if (idx === -1) return escapeHtml(text);
  const before = text.slice(0, idx);
  const match = text.slice(idx, idx + q.length);
  const after = text.slice(idx + q.length);
  const pre = before.length > 30 ? "…" + before.slice(-30) : before;
  const post = after.length > 60 ? after.slice(0, 60) + "…" : after;
  return escapeHtml(pre) + "<mark>" + escapeHtml(match) + "</mark>" + escapeHtml(post);
}

/** SVG-превью штриховки для попапа настройки линии. */
export function stylePreviewSvg(k: string): string {
  const lineCommon = 'x1="3" y1="8" x2="45" y2="8" stroke="currentColor" stroke-width="2.2"';
  if (k === "solid") return '<svg width="48" height="16" viewBox="0 0 48 16"><line ' + lineCommon + "/></svg>";
  if (k === "dashed")
    return '<svg width="48" height="16" viewBox="0 0 48 16"><line ' + lineCommon + ' stroke-dasharray="8 4"/></svg>';
  if (k === "dotted")
    return '<svg width="48" height="16" viewBox="0 0 48 16"><line ' + lineCommon + ' stroke-dasharray="2 4" stroke-linecap="round"/></svg>';
  if (k === "dashdot")
    return '<svg width="48" height="16" viewBox="0 0 48 16"><line ' + lineCommon + ' stroke-dasharray="8 3 2 3"/></svg>';
  return '<svg width="48" height="16" viewBox="0 0 48 16"><line ' + lineCommon + ' stroke-width="2.6" stroke-dasharray="11 5 4 5" stroke-linecap="round"/></svg>';
}

/** Заголовок карточки заметки (pageTitle, либо первая строка, либо «Заметка #N»). */
export function getPageTitleText(n: DomainNode): string {
  const title = (n.pageTitle || "").trim();
  if (!title) {
    const firstLine = (n.text || "").trim().split("\n")[0].trim();
    if (firstLine) return firstLine.length > 28 ? firstLine.slice(0, 28) + "…" : firstLine;
    return t("note.titleFallback", { num: n.num || "?" });
  }
  return title;
}
