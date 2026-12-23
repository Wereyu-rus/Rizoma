import { invoke } from "@tauri-apps/api/core";
import { BOOK_STATUSES, resolveIcon } from "../domain/constants";
import {
  deleteNodeFromGraph,
  findNodeInBook,
  resolveGraphByPath,
  sanitizePath,
  traverseGraph,
} from "../domain/graph";
import { genBookId } from "../domain/ids";
import { createEmptyLibrary } from "../domain/library";
import { renumberBook } from "../domain/renumbering";
import type {
  ArchiveItem,
  Book,
  Edge,
  Graph,
  Library,
  Node,
  SearchQuery,
  SearchResult,
  SearchScope,
  ViewState,
} from "../domain/types";
import { BrowserStorageAdapter } from "./BrowserStorageAdapter";
import type { IStorageAdapter } from "./IStorageAdapter";

/** Строка результата FTS5-поиска в Rust (идентификаторы узла и раздела). */
interface FtsMatch {
  nodeId: string;
  bookId: string;
}

interface ImportPayload {
  format?: string;
  name?: string;
  status?: string;
  pinnedEmojis?: string[];
  nextNum?: number;
  root?: Graph;
  nodes?: Record<string, Node>;
  edges?: Edge[];
  view?: ViewState;
  books?: Record<string, Book>;
  archive?: ArchiveItem[];
}

function toResult(book: Book, path: string[], node: Node): SearchResult {
  return {
    bookId: book.id,
    bookName: book.name,
    path: path.slice(),
    nodeId: node.id,
    num: node.num || "?",
    text: node.text || "",
    pageTitle: node.pageTitle || null,
  };
}

/**
 * Адаптер поверх SQLite/FTS5 через Tauri IPC (`invoke`).
 * Авторитетный снимок библиотеки хранится в `app_state.library_json`,
 * нормализованная проекция (books/nodes/edges/term_marks/archive_items)
 * и индекс `nodes_fts` пересобираются Rust-бэкендом при каждом сохранении.
 */
export class TauriStorageAdapter implements IStorageAdapter {
  private currentLibrary: Library | null = null;

  async init(): Promise<void> {
    await invoke("migrate");
    const raw = await invoke<string>("load_library");
    let lib = raw ? this.tryParse(raw) : null;
    if (!lib || Object.keys(lib.books).length === 0) {
      // Первый запуск: миграция v194 JSON из localStorage в SQLite.
      const browser = new BrowserStorageAdapter();
      const legacy = await browser.loadLibrary();
      await this.saveLibrary(legacy);
      lib = legacy;
    }
    this.currentLibrary = lib;
  }

  async loadLibrary(): Promise<Library> {
    if (this.currentLibrary) return this.currentLibrary;
    const raw = await invoke<string>("load_library");
    this.currentLibrary = raw ? this.tryParse(raw) : null;
    return this.currentLibrary ?? createEmptyLibrary();
  }

  async reload(): Promise<Library> {
    this.currentLibrary = null;
    const raw = await invoke<string>("load_library");
    this.currentLibrary = raw ? this.tryParse(raw) : null;
    return this.currentLibrary ?? createEmptyLibrary();
  }

  async saveLibrary(lib: Library): Promise<void> {
    this.currentLibrary = lib;
    await invoke("save_library", { json: JSON.stringify(lib) });
  }

  async saveNode(bookId: string, path: string[], node: Node): Promise<void> {
    const lib = await this.getLibrary();
    const book = lib.books[bookId];
    if (!book) return;
    const g = resolveGraphByPath(book, path);
    g.nodes[node.id] = node;
    await this.saveLibrary(lib);
  }

  async deleteNode(bookId: string, nodeId: string): Promise<void> {
    const lib = await this.getLibrary();
    const book = lib.books[bookId];
    if (!book) return;
    const ref = findNodeInBook(book, nodeId);
    if (!ref) return;
    const g = resolveGraphByPath(book, ref.path);
    deleteNodeFromGraph(g, nodeId);
    renumberBook(book);
    await this.saveLibrary(lib);
  }

  async search(query: SearchQuery): Promise<SearchResult[]> {
    const lib = await this.getLibrary();
    const q = (query.text || "").trim();
    const emoji = query.emoji || null;
    const scope = query.scope || "all";
    const results: SearchResult[] = [];
    const branchPath =
      scope === "branch" ? sanitizePath(lib.books[lib.currentBookId ?? ""], lib.currentPath) : [];

    if (q) {
      const matches = await invoke<FtsMatch[]>("search_nodes", { text: q });
      const seen = new Set<string>();
      for (const m of matches) {
        const key = m.bookId + "\u0000" + m.nodeId;
        if (seen.has(key)) continue;
        seen.add(key);
        if (scope === "book" && m.bookId !== (lib.currentBookId ?? "")) continue;
        const book = lib.books[m.bookId];
        if (!book) continue;
        const ref = findNodeInBook(book, m.nodeId);
        if (!ref) continue;
        if (scope === "branch" && !this.withinPath(ref.path, branchPath)) continue;
        if (emoji && resolveIcon(ref.node.icon) !== emoji) continue;
        results.push(toResult(book, ref.path, ref.node));
      }
      return results;
    }

    for (const t of this.scopeTargets(lib, scope)) {
      traverseGraph(t.graph, (node, path) => {
        if (emoji && resolveIcon(node.icon) !== emoji) return;
        results.push(toResult(t.book, t.basePath.concat(path), node));
      });
    }
    return results;
  }

  private withinPath(path: string[], branch: string[]): boolean {
    if (path.length < branch.length) return false;
    for (let i = 0; i < branch.length; i++) if (path[i] !== branch[i]) return false;
    return true;
  }

  private scopeTargets(lib: Library, scope: SearchScope): { book: Book; graph: Graph; basePath: string[] }[] {
    if (scope === "all") {
      return Object.values(lib.books).map((b) => ({ book: b, graph: b.root, basePath: [] as string[] }));
    }
    const book = lib.books[lib.currentBookId ?? ""];
    if (!book) return [];
    if (scope === "branch") {
      const path = sanitizePath(book, lib.currentPath);
      return [{ book, graph: resolveGraphByPath(book, path), basePath: path }];
    }
    return [{ book, graph: book.root, basePath: [] as string[] }];
  }

  async exportBook(bookId: string): Promise<string> {
    const lib = await this.getLibrary();
    const book = lib.books[bookId];
    if (!book) throw new Error("Раздел не найден");
    const data = {
      format: "plot-blueprint-book",
      version: 194,
      name: book.name,
      status: book.status,
      pinnedEmojis: book.pinnedEmojis || [],
      nextNum: book.nextNum,
      root: book.root,
    };
    return JSON.stringify(data, null, 1);
  }

  async importBook(jsonData: string): Promise<Book> {
    const lib = await this.getLibrary();
    const data = JSON.parse(jsonData) as ImportPayload;
    let created: Book | null = null;

    if (data.format === "plot-blueprint-book" && data.root) {
      const id = genBookId();
      const book: Book = {
        id,
        name: data.name || "Импорт",
        root: data.root,
        nextNum: data.nextNum || 1,
        status: BOOK_STATUSES[data.status as keyof typeof BOOK_STATUSES]
          ? (data.status as Book["status"])
          : "progress",
        pinnedEmojis: Array.isArray(data.pinnedEmojis) ? data.pinnedEmojis.slice() : [],
      };
      lib.books[id] = book;
      lib.currentBookId = id;
      lib.currentPath = [];
      created = book;
    } else if (data.books) {
      let first: Book | null = null;
      for (const bid of Object.keys(data.books)) {
        const nid = genBookId();
        const book = data.books[bid];
        book.id = nid;
        if (!BOOK_STATUSES[book.status]) book.status = "progress";
        if (!Array.isArray(book.pinnedEmojis)) book.pinnedEmojis = [];
        lib.books[nid] = book;
        if (!first) first = book;
      }
      if (data.archive && Array.isArray(data.archive)) {
        lib.archive = lib.archive.concat(data.archive);
      }
      created = first;
    } else if (data.nodes && data.edges) {
      const id = genBookId();
      const root: Graph = { nodes: data.nodes, edges: data.edges };
      if (data.view) root.view = data.view;
      const book: Book = {
        id,
        name: "Импорт",
        root,
        nextNum: 1,
        status: "progress",
        pinnedEmojis: [],
      };
      lib.books[id] = book;
      lib.currentBookId = id;
      lib.currentPath = [];
      created = book;
    } else {
      throw new Error("Неизвестный формат");
    }

    await this.saveLibrary(lib);
    if (!created) throw new Error("Не удалось импортировать раздел");
    return created;
  }

  private async getLibrary(): Promise<Library> {
    if (this.currentLibrary) return this.currentLibrary;
    return this.loadLibrary();
  }

  private tryParse(raw: string): Library | null {
    try {
      const data = JSON.parse(raw) as Library;
      if (data && typeof data === "object" && data.books) return data;
    } catch {
      // ignore
    }
    return null;
  }
}
