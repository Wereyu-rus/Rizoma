import { t } from "../i18n";
import {
  LEGACY_STORAGE_KEYS,
  STORAGE_KEY,
  resolveIcon,
} from "../domain/constants";
import {
  deleteNodeFromGraph,
  findNodeInBook,
  resolveGraphByPath,
  sanitizePath,
  traverseGraph,
} from "../domain/graph";
import { createEmptyLibrary } from "../domain/library";
import { renumberBook } from "../domain/renumbering";
import type {
  Book,
  Graph,
  Library,
  Node,
  SearchQuery,
  SearchResult,
  SearchScope,
} from "../domain/types";
import { applyBookImport, serializeBookExport } from "./bookIO";
import type { IStorageAdapter } from "./IStorageAdapter";
import { normalizeLibrary } from "./libraryNormalize";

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
  try {
    if (typeof window !== "undefined" && window.localStorage) return window.localStorage;
  } catch {
    // localStorage может быть недоступен (приватный режим/песочница)
  }
  return createMemoryStorage();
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
    }

    normalizeLibrary(library);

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
    const q = (query.text || "").trim().normalize("NFC").toLowerCase().normalize("NFC");
    const emoji = query.emoji || null;
    const scope = query.scope || "all";
    const results: SearchResult[] = [];
    for (const t of this.scopeTargets(lib, scope)) {
      traverseGraph(
        t.graph,
        (node, path) => {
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
        },
        [],
      );
    }
    return results;
  }

  /** Семантика запроса: `#N` — только точный номер, `N` — номер ИЛИ текст. */
  private matchesText(node: Node, q: string): boolean {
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

  private scopeTargets(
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

  async exportBook(bookId: string): Promise<string> {
    const lib = await this.getLibrary();
    const book = lib.books[bookId];
    if (!book) throw new Error(t("storage.sectionNotFound"));
    return serializeBookExport(book);
  }

  async importBook(jsonData: string): Promise<Book> {
    const lib = await this.getLibrary();
    const created = applyBookImport(lib, jsonData).book;
    await this.saveLibrary(lib);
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
}
