import {
  BOOK_STATUSES,
  LEGACY_STORAGE_KEYS,
  STORAGE_KEY,
  resolveIcon,
} from "../domain/constants";
import {
  deleteNodeFromGraph,
  findNodeInBook,
  newGraph,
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
import type { IStorageAdapter } from "./IStorageAdapter";

/** Минимальный контракт хранилища «ключ-значение» для подмены в тестах. */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => (map.has(key) ? (map.get(key) as string) : null),
    setItem: (key, value) => {
      map.set(key, String(value));
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

function resolveStorage(): StorageLike {
  if (typeof window !== "undefined" && window.localStorage) return window.localStorage;
  return createMemoryStorage();
}

interface RawLibrary extends Library {
  pinnedEmojis?: string[];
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

/**
 * localStorage-адаптер со 100% обратной совместимостью с rizoma-v1.9.4.html:
 * ключ `plot_blueprint_v194` и автомиграция ключей v12–v193.
 */
export class BrowserStorageAdapter implements IStorageAdapter {
  private readonly storage: StorageLike;
  private currentLibrary: Library | null = null;

  constructor(storage?: StorageLike) {
    this.storage = storage ?? resolveStorage();
  }

  async init(): Promise<void> {
    // localStorage готов синхронно; метод оставлен для единого контракта.
  }

  async loadLibrary(): Promise<Library> {
    let sourceKey: string | null = null;
    let library: Library | null = null;

    for (const key of LEGACY_STORAGE_KEYS) {
      const raw = this.storage.getItem(key);
      if (raw == null) continue;
      const data = this.tryParse(raw);
      if (data && typeof data === "object" && (data as { books?: unknown }).books) {
        library = data as Library;
        sourceKey = key;
        break;
      }
    }

    if (!library) {
      library = createEmptyLibrary();
    } else {
      this.normalizeLibrary(library);
    }

    this.migratePinnedEmojis(library);
    this.ensureDefaultBook(library);
    this.normalizeBooks(library);

    if (sourceKey && sourceKey !== STORAGE_KEY) {
      await this.saveLibrary(library);
    }

    this.currentLibrary = library;
    return library;
  }

  async saveLibrary(lib: Library): Promise<void> {
    this.storage.setItem(STORAGE_KEY, JSON.stringify(lib));
    this.currentLibrary = lib;
  }

  async reload(): Promise<Library> {
    this.currentLibrary = null;
    return this.loadLibrary();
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
    const q = (query.text || "").trim().toLowerCase();
    const emoji = query.emoji || null;
    const scope = query.scope || "all";
    const results: SearchResult[] = [];
    for (const t of this.scopeTargets(lib, scope)) {
      traverseGraph(t.graph, (node, path) => {
        if (emoji && resolveIcon(node.icon) !== emoji) return;
        if (q && !this.matchesText(node, q)) return;
        results.push({
          bookId: t.book.id,
          bookName: t.book.name,
          path: t.basePath.concat(path).slice(),
          nodeId: node.id,
          num: node.num || "?",
          text: node.text || "",
          pageTitle: node.pageTitle || null,
        });
      }, []);
    }
    return results;
  }

  /** Семантика запроса: `#N` — только точный номер, `N` — номер ИЛИ текст. */
  private matchesText(node: Node, q: string): boolean {
    if (q.charAt(0) === "#") {
      const digits = q.slice(1);
      if (digits && /^\d+$/.test(digits)) return node.num === parseInt(digits, 10);
    } else if (/^\d+$/.test(q)) {
      if (node.num === parseInt(q, 10)) return true;
    }
    const hay = ((node.text || "") + " " + (node.pageTitle || "")).toLowerCase();
    return hay.indexOf(q) !== -1;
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
        status: BOOK_STATUSES[data.status as keyof typeof BOOK_STATUSES] ? data.status as Book["status"] : "progress",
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

  private tryParse(raw: string): unknown {
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  private normalizeLibrary(library: Library): void {
    if (!Array.isArray(library.archive)) library.archive = [];
    if (!Array.isArray(library.recentBlocks)) library.recentBlocks = [];
    if (typeof library.lastEdited === "undefined") library.lastEdited = null;
    library.version = 194;
  }

  private migratePinnedEmojis(library: Library): void {
    const raw = library as RawLibrary;
    if (Array.isArray(raw.pinnedEmojis) && raw.pinnedEmojis.length > 0) {
      const book = library.books[library.currentBookId ?? ""];
      if (book) {
        if (!Array.isArray(book.pinnedEmojis)) book.pinnedEmojis = [];
        for (const em of raw.pinnedEmojis) {
          if (book.pinnedEmojis.indexOf(em) === -1) book.pinnedEmojis.push(em);
        }
      }
      delete raw.pinnedEmojis;
    }
  }

  private ensureDefaultBook(library: Library): void {
    const ids = Object.keys(library.books);
    if (ids.length === 0) {
      const id = genBookId();
      library.books[id] = {
        id,
        name: "Мой раздел",
        root: newGraph(),
        nextNum: 1,
        status: "progress",
        pinnedEmojis: [],
      };
      library.currentBookId = id;
    } else if (!library.books[library.currentBookId ?? ""]) {
      library.currentBookId = ids[0];
    }
  }

  private normalizeBooks(library: Library): void {
    for (const id of Object.keys(library.books)) {
      const book = library.books[id];
      if (!BOOK_STATUSES[book.status]) book.status = "progress";
      if (!Array.isArray(book.pinnedEmojis)) book.pinnedEmojis = [];
      renumberBook(book);
    }
  }
}
