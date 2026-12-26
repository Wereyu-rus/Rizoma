import { t } from "../i18n";
import { traverseGraph } from "./graph";
import type { Book, Graph, Node } from "./types";

/**
 * Читаемый иерархический экспорт раздела/заметки в .txt и .md.
 * Не зависит от платформы и рендера — только доменные структуры.
 */

function nodeTitle(node: Node): string {
  const first = (node.pageTitle || node.text || "").trim().split("\n")[0].trim();
  return first || t("export.blockNoText");
}

function nodeBody(node: Node): string {
  return (node.text || "").trim();
}

function emitText(g: Graph, depth: number, lines: string[]): void {
  const indent = "  ".repeat(depth);
  for (const id of Object.keys(g.nodes)) {
    const n = g.nodes[id];
    lines.push(indent + "§" + (n.num ?? "?") + " · " + nodeTitle(n));
    const body = nodeBody(n);
    if (body) {
      for (const line of body.split("\n")) lines.push(indent + "  " + line);
    }
    lines.push("");
    if (n.child) emitText(n.child, depth + 1, lines);
  }
}

/** Экспорт раздела (дерево блоков и тексты заметок) в читаемый .txt. */
export function buildBookText(book: Book): string {
  const lines: string[] = [];
  lines.push(t("export.sectionPrefix", { name: book.name || t("export.untitled") }));
  lines.push("");
  emitText(book.root, 0, lines);
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

function emitMarkdown(g: Graph, level: number, lines: string[]): void {
  const hashes = "#".repeat(level + 1);
  for (const id of Object.keys(g.nodes)) {
    const n = g.nodes[id];
    lines.push(hashes + " §" + (n.num ?? "?") + " " + nodeTitle(n));
    lines.push("");
    const body = nodeBody(n);
    if (body) {
      lines.push(body);
      lines.push("");
    }
    if (n.child) emitMarkdown(n.child, level + 1, lines);
  }
}

/** Экспорт раздела в .md (иерархия заголовков + тексты заметок). */
export function buildBookMarkdown(book: Book): string {
  const lines: string[] = [];
  lines.push("# " + (book.name || t("export.untitled")));
  lines.push("");
  emitMarkdown(book.root, 1, lines);
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

/** Экспорт одной заметки в .txt. */
export function buildNoteText(node: Node): string {
  const title = node.pageTitle || nodeTitle(node);
  const body = (node.text || "").trim();
  return title + "\n\n" + body;
}

/** Экспорт одной заметки в .md. */
export function buildNoteMarkdown(node: Node): string {
  const title = node.pageTitle || nodeTitle(node);
  const body = (node.text || "").trim();
  return "# " + title + "\n\n" + body;
}

/** Подсчитать все узлы раздела (для статистики, необязательно). */
export function countNodes(book: Book): number {
  let count = 0;
  traverseGraph(book.root, () => {
    count++;
  });
  return count;
}

/** Безопасное имя файла из произвольной строки (включая ограничения Windows). */
export function sanitizeFileName(name: string): string {
  let cleaned = Array.from(String(name || ""))
    .map((ch) => {
      const code = ch.charCodeAt(0);
      if (code >= 32) return ch;
      return ch === "\t" || ch === "\n" || ch === "\r" ? " " : "_";
    })
    .join("")
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/g, "");
  if (cleaned.length > 120) cleaned = cleaned.slice(0, 120).replace(/[. ]+$/g, "");
  if (!cleaned) return "rizoma";
  // Зарезервированные имена устройств Windows (CON, PRN, AUX, NUL, COM1..9, LPT1..9).
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(cleaned)) {
    cleaned = "_" + cleaned;
  }
  return cleaned;
}
