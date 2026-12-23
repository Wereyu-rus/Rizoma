import { traverseGraph } from "./graph";
import type { Book, Library, Node } from "./types";

/** Перенумеровать все блоки книги строго по порядку (1..N) и обновить nextNum. */
export function renumberBook(book: Book | null | undefined): void {
  if (!book) return;
  const all: Node[] = [];
  traverseGraph(book.root, (n) => {
    all.push(n);
  });
  all.sort((a, b) => (a.num || 0) - (b.num || 0));
  for (let i = 0; i < all.length; i++) all[i].num = i + 1;
  book.nextNum = all.length + 1;
}

export function renumberAll(library: Library): void {
  for (const id of Object.keys(library.books)) {
    renumberBook(library.books[id]);
  }
}
