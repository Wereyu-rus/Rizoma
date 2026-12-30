import { resolveIcon } from "./constants";
import { resolveGraphByPath, sanitizePath, traverseGraph } from "./graph";
import type {
  Book,
  Graph,
  Library,
  Node,
  SearchQuery,
  SearchResult,
  SearchScope,
} from "./types";

/** Семантика запроса: `#N` — только точный номер, `N` — номер ИЛИ текст. */
function matchesText(node: Node, q: string): boolean {
  const numMatch = /^(#?)(\d+)$/.exec(q);
  if (numMatch) {
    const exact = numMatch[1] === "#";
    const num = parseInt(numMatch[2], 10);
    if (node.num === num) return true;
    if (exact) return false;
  }
  const hay = ((node.text || "") + " " + (node.pageTitle || ""))
    .normalize("NFC")
    .toLowerCase();
  return hay.indexOf(q) !== -1;
}

function scopeTargets(
  lib: Library,
  scope: SearchScope,
): { book: Book; graph: Graph; basePath: string[] }[] {
  if (scope === "all") {
    return Object.values(lib.books).map((b) => ({
      book: b,
      graph: b.root,
      basePath: [] as string[],
    }));
  }
  const book = lib.books[lib.currentBookId ?? ""];
  if (!book) return [];
  if (scope === "branch") {
    const path = sanitizePath(book, lib.currentPath);
    return [{ book, graph: resolveGraphByPath(book, path), basePath: path }];
  }
  return [{ book, graph: book.root, basePath: [] as string[] }];
}

/** Поиск по библиотеке в памяти (браузерный адаптер, песочница обучения). */
export function searchLibrary(lib: Library, query: SearchQuery): SearchResult[] {
  const q = (query.text || "").trim().normalize("NFC").toLowerCase().normalize("NFC");
  const emoji = query.emoji || null;
  const scope = query.scope || "all";
  const results: SearchResult[] = [];
  for (const t of scopeTargets(lib, scope)) {
    traverseGraph(
      t.graph,
      (node, path) => {
        if (emoji && resolveIcon(node.icon) !== emoji) return;
        if (q && !matchesText(node, q)) return;
        results.push({
          bookId: t.book.id,
          bookName: t.book.name,
          path: t.basePath.concat(path).slice(),
          nodeId: node.id,
          num: node.num || "?",
          text: node.text || "",
          pageTitle: node.pageTitle || null,
        });
      },
      [],
    );
  }
  return results;
}
