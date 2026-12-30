import { t } from "../i18n";
import { LEGACY_STORAGE_KEYS, STORAGE_KEY } from "../domain/constants";
import {
  deleteNodeFromGraph,
  findNodeInBook,
  resolveGraphByPath,
} from "../domain/graph";
import { createEmptyLibrary } from "../domain/library";
import { renumberBook } from "../domain/renumbering";
import { searchLibrary } from "../domain/search";
import type { Book, Library, Node, SearchQuery, SearchResult } from "../domain/types";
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
    return searchLibrary(lib, query);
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
