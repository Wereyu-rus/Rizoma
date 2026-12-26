import { t } from "../i18n";
import { BOOK_STATUSES } from "../domain/constants";
import { genBookId } from "../domain/ids";
import type { ArchiveItem, Book, Edge, Graph, Library, Node, ViewState } from "../domain/types";
import { normalizeLibrary } from "./libraryNormalize";

export interface ImportPayload {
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

function normalizeStatus(value: unknown): Book["status"] {
  return typeof value === "string" && BOOK_STATUSES[value as keyof typeof BOOK_STATUSES]
    ? (value as Book["status"])
    : "progress";
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readPinned(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((e): e is string => typeof e === "string")
    : [];
}

function readPositiveInt(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : fallback;
}

/** Экспорт раздела в legacy-формат `plot-blueprint-book` (v1.9.4). */
export function serializeBookExport(book: Book): string {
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

/**
 * Общий импорт раздела для обоих адаптеров. Валидирует входной JSON до
 * мутации библиотеки, нормализует статусы/корни и перенумеровывает блоки.
 */
export function applyBookImport(lib: Library, jsonData: string): Book {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonData);
  } catch {
    throw new Error(t("io.invalidJson"));
  }
  const obj = asObject(parsed);
  if (!obj) throw new Error(t("io.unknownFormat"));

  let created: Book | null = null;

  if (obj.format === "plot-blueprint-book" && asObject(obj.root)) {
    const id = genBookId();
    const book: Book = {
      id,
      name: typeof obj.name === "string" && obj.name ? obj.name : t("io.importName"),
      root: obj.root as Graph,
      nextNum: readPositiveInt(obj.nextNum, 1),
      status: normalizeStatus(obj.status),
      pinnedEmojis: readPinned(obj.pinnedEmojis),
    };
    lib.books[id] = book;
    lib.currentBookId = id;
    lib.currentPath = [];
    created = book;
  } else if (asObject(obj.books)) {
    const books = asObject(obj.books) as Record<string, unknown>;
    const keys = Object.keys(books);
    if (keys.length === 0) throw new Error(t("io.noSections"));
    let first: Book | null = null;
    for (const bid of keys) {
      const raw = asObject(books[bid]);
      if (!raw) continue;
      const nid = genBookId();
      const rootRaw = asObject(raw.root);
      const book: Book = {
        id: nid,
        name: typeof raw.name === "string" && raw.name ? raw.name : t("io.importName"),
        root: rootRaw ? (rootRaw as unknown as Graph) : { nodes: {}, edges: [] },
        nextNum: readPositiveInt(raw.nextNum, 1),
        status: normalizeStatus(raw.status),
        pinnedEmojis: readPinned(raw.pinnedEmojis),
      };
      lib.books[nid] = book;
      if (!first) first = book;
    }
    if (!first) throw new Error(t("io.noSections"));
    if (Array.isArray(obj.archive)) {
      lib.archive = lib.archive.concat(obj.archive as ArchiveItem[]);
    }
    lib.currentBookId = first.id;
    lib.currentPath = [];
    created = first;
  } else if (asObject(obj.nodes) && Array.isArray(obj.edges)) {
    const id = genBookId();
    const root: Graph = {
      nodes: asObject(obj.nodes) as Record<string, Node>,
      edges: obj.edges as Edge[],
    };
    const view = asObject(obj.view);
    if (
      view &&
      typeof view.x === "number" &&
      typeof view.y === "number" &&
      typeof view.z === "number"
    ) {
      root.view = { x: view.x, y: view.y, z: view.z };
    }
    const book: Book = {
      id,
      name: t("io.importName"),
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
    throw new Error(t("io.unknownFormat"));
  }

  normalizeLibrary(lib);
  if (!created) throw new Error(t("io.importFailed"));
  return lib.books[created.id] ?? created;
}
