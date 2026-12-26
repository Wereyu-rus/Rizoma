import { invoke } from "@tauri-apps/api/core";
import { resolveIcon } from "../domain/constants";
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
import { BrowserStorageAdapter } from "./BrowserStorageAdapter";
import type { IStorageAdapter } from "./IStorageAdapter";
import { normalizeLibrary } from "./libraryNormalize";

/** Строка результата FTS5-поиска в Rust (идентификаторы узла и раздела). */
interface FtsMatch {
  nodeId: string;
  bookId: string;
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
    let lib: Library | null = null;
    if (raw) {
      const parsed = this.tryParse(raw);
      if (!parsed) {
        throw new Error("Не удалось прочитать библиотеку из базы данных");
      }
      lib = parsed;
    }
    if (!lib || Object.keys(lib.books || {}).length === 0) {
      // Первый запуск: миграция v194 JSON из localStorage в SQLite.
      const browser = new BrowserStorageAdapter();
      const legacy = await browser.loadLibrary();
      lib = legacy;
      normalizeLibrary(lib);
      await this.saveLibrary(lib);
    } else {
      normalizeLibrary(lib);
    }
    this.currentLibrary = lib;
  }

  async loadLibrary(): Promise<Library> {
    if (this.currentLibrary) return this.currentLibrary;
    const raw = await invoke<string>("load_library");
    if (!raw) {
      this.currentLibrary = normalizeLibrary(createEmptyLibrary());
      return this.currentLibrary;
    }
    const parsed = this.tryParse(raw);
    if (!parsed) throw new Error("Не удалось прочитать библиотеку из базы данных");
    this.currentLibrary = normalizeLibrary(parsed);
    return this.currentLibrary;
  }

  async reload(): Promise<Library> {
    this.currentLibrary = null;
    const raw = await invoke<string>("load_library");
    if (!raw) {
      this.currentLibrary = normalizeLibrary(createEmptyLibrary());
      return this.currentLibrary;
    }
    const parsed = this.tryParse(raw);
    if (!parsed) throw new Error("Не удалось прочитать библиотеку из базы данных");
    this.currentLibrary = normalizeLibrary(parsed);
    return this.currentLibrary;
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
    const q = (query.text || "").trim().normalize("NFC");
    const emoji = query.emoji || null;
    const scope = query.scope || "all";
    const currentBookId = lib.currentBookId ?? "";
    const results: SearchResult[] = [];
    const branchPath =
      scope === "branch" ? sanitizePath(lib.books[currentBookId], lib.currentPath) : [];

    if (q) {
      let matches: FtsMatch[] = [];
      try {
        const raw = await invoke<FtsMatch[] | string>("search_nodes", { text: q });
        if (typeof raw === "string") {
          const parsed = JSON.parse(raw) as unknown;
          matches = Array.isArray(parsed) ? (parsed as FtsMatch[]) : [];
        } else if (Array.isArray(raw)) {
          matches = raw;
        }
      } catch (err) {
        console.error("[TauriStorageAdapter.search] Ошибка IPC search_nodes:", err);
      }
      const seen = new Set<string>();
      for (const m of matches) {
        const key = m.bookId + "\u0000" + m.nodeId;
        if (seen.has(key)) continue;
        seen.add(key);
        // «Эта ветка» и «Весь раздел» ограничены текущей книгой;
        // иначе FTS-совпадения из других разделов протекают в выдачу ветки.
        if ((scope === "book" || scope === "branch") && m.bookId !== currentBookId) continue;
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
    if (!book) throw new Error("Раздел не найден");
    return serializeBookExport(book);
  }

  async importBook(jsonData: string): Promise<Book> {
    const lib = await this.getLibrary();
    const created = applyBookImport(lib, jsonData);
    await this.saveLibrary(lib);
    return created;
  }

  private async getLibrary(): Promise<Library> {
    if (this.currentLibrary) return this.currentLibrary;
    return this.loadLibrary();
  }

  private tryParse(raw: string): Library | null {
    try {
      const data = JSON.parse(raw) as Library;
      if (
        data &&
        typeof data === "object" &&
        data.books &&
        typeof data.books === "object" &&
        !Array.isArray(data.books)
      ) {
        return data;
      }
    } catch {
      // ignore
    }
    return null;
  }
}
