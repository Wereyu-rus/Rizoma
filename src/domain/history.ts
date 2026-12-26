import { t } from "../i18n";
import type { Book, LastEditedRef, Library, Node, RecentBlock } from "./types";

export function previewText(node: Node): string {
  const raw = (node.pageTitle || node.text || "").trim().replace(/\s+/g, " ");
  return raw.length > 60 ? raw.slice(0, 60) + "…" : raw;
}

/** Зафиксировать редактирование блока: lastEdited + список из 5 последних. */
export function recordEdit(
  library: Library,
  book: Book,
  path: string[],
  node: Node,
  now: number = Date.now(),
): void {
  const ref: LastEditedRef = {
    bookId: book.id,
    path: path.slice(),
    nodeId: node.id,
    num: node.num || "?",
  };
  library.lastEdited = ref;
  const preview = previewText(node);
  if (!Array.isArray(library.recentBlocks)) library.recentBlocks = [];
  library.recentBlocks = library.recentBlocks.filter(
    (r) => !(r.bookId === ref.bookId && r.nodeId === ref.nodeId),
  );
  const block: RecentBlock = {
    bookId: book.id,
    bookName: book.name,
    path: ref.path,
    nodeId: node.id,
    num: node.num || "?",
    preview: preview || t("history.noText"),
    ts: now,
  };
  library.recentBlocks.unshift(block);
  if (library.recentBlocks.length > 5) library.recentBlocks.length = 5;
}
