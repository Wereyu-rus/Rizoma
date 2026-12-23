import { findNodeInBook } from "./graph";
import type { Library, Node, TermMark } from "./types";

/** Добавить или обновить метку-термин в заметке (зеркалит applyTermMark из v1.9.4). */
export function applyTermMark(
  node: Node,
  term: string,
  targetBookId: string,
  targetPath: string[],
  targetNodeId: string,
  existingIdx?: number | null,
): void {
  if (!Array.isArray(node.termMarks)) node.termMarks = [];
  const markObj: TermMark = {
    term,
    targetBookId,
    targetPath: targetPath.slice(),
    targetNodeId,
  };
  if (existingIdx != null && node.termMarks[existingIdx]) {
    node.termMarks[existingIdx] = markObj;
    return;
  }
  const foundIdx = node.termMarks.findIndex(
    (m) => (m.term || "").toLowerCase() === term.toLowerCase(),
  );
  if (foundIdx !== -1) node.termMarks[foundIdx] = markObj;
  else node.termMarks.push(markObj);
}

export function removeTermMark(node: Node, idx: number): void {
  if (!Array.isArray(node.termMarks)) return;
  node.termMarks.splice(idx, 1);
}

export interface ResolvedTermTarget {
  mark: TermMark;
  bookId: string;
  path: string[];
  nodeId: string;
  exists: boolean;
}

/** Разрешить цель метки в библиотеке (узел мог быть удалён). */
export function resolveTermTarget(library: Library, mark: TermMark): ResolvedTermTarget {
  const found = findNodeInBook(library.books[mark.targetBookId], mark.targetNodeId);
  return {
    mark,
    bookId: mark.targetBookId,
    path: found ? found.path : mark.targetPath.slice(),
    nodeId: mark.targetNodeId,
    exists: !!found,
  };
}
