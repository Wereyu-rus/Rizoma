import type { Book, Library, Node, SearchQuery, SearchResult } from "../domain/types";

/**
 * Контракт адаптера хранилища (см. docs/ARCHITECTURE.md, раздел 2.3).
 * Реализации: BrowserStorageAdapter (localStorage) и TauriStorageAdapter (SQLite/FTS5).
 */
export interface IStorageAdapter {
  init(): Promise<void>;
  loadLibrary(): Promise<Library>;
  reload(): Promise<Library>;
  saveLibrary(lib: Library): Promise<void>;
  saveNode(bookId: string, path: string[], node: Node): Promise<void>;
  deleteNode(bookId: string, nodeId: string): Promise<void>;
  search(query: SearchQuery): Promise<SearchResult[]>;
  exportBook(bookId: string): Promise<string>;
  importBook(jsonData: string): Promise<Book>;
}
