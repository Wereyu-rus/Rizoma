import { t } from "../i18n";
import { BOOK_STATUSES, NODE_H, NODE_W, PAGE_NODE_H, PAGE_NODE_W } from "../domain/constants";
import { newGraph } from "../domain/graph";
import { genBookId } from "../domain/ids";
import { renumberBook } from "../domain/renumbering";
import type { Book, Graph, Library, Node, SceneVersion, SceneVersionScope } from "../domain/types";

interface RawLibrary extends Library {
  pinnedEmojis?: string[];
}

function ensureGraph(g: Graph | null | undefined): Graph {
  if (!g || typeof g !== "object") return newGraph();
  if (!g.nodes || typeof g.nodes !== "object" || Array.isArray(g.nodes)) g.nodes = {};
  if (!Array.isArray(g.edges)) g.edges = [];
  return g;
}

function ensureNodeShape(node: Node): Node {
  if (!node || typeof node !== "object") return node;
  if (typeof node.text !== "string") node.text = "";
  if (typeof node.x !== "number" || !Number.isFinite(node.x)) node.x = 0;
  if (typeof node.y !== "number" || !Number.isFinite(node.y)) node.y = 0;
  const defaultW = node.type === "page" ? PAGE_NODE_W : NODE_W;
  const defaultH = node.type === "page" ? PAGE_NODE_H : NODE_H;
  if (typeof node.w !== "number" || !Number.isFinite(node.w) || node.w <= 0) node.w = defaultW;
  if (typeof node.h !== "number" || !Number.isFinite(node.h) || node.h <= 0) node.h = defaultH;
  if (typeof node.num !== "number" || !Number.isFinite(node.num)) node.num = 0;
  if (node.locked !== true) delete node.locked;
  return node;
}

function normalizeSceneVersions(node: Node): void {
  const raw = node.sceneVersions as unknown;
  if (!Array.isArray(raw)) {
    delete node.sceneVersions;
    return;
  }
  const out: SceneVersion[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const version = item as Record<string, unknown>;
    if (typeof version.id !== "string" || typeof version.name !== "string") continue;
    if (
      !version.snapshot ||
      typeof version.snapshot !== "object" ||
      Array.isArray(version.snapshot)
    ) {
      continue;
    }
    const snapshot = version.snapshot as Node;
    ensureNodeShape(snapshot);
    snapshot.id = node.id;
    delete snapshot.sceneVersions;
    const scope: SceneVersionScope = version.scope === "branch" ? "branch" : "node";
    version.scope = scope;
    if (scope === "node") {
      delete snapshot.child;
    } else if (snapshot.child !== undefined && snapshot.child !== null) {
      if (typeof snapshot.child === "object" && !Array.isArray(snapshot.child)) {
        normalizeGraph(snapshot.child);
      } else {
        delete snapshot.child;
      }
    }
    if (typeof version.createdAt !== "number" || !Number.isFinite(version.createdAt)) {
      version.createdAt = 0;
    }
    if (typeof version.words !== "number" || !Number.isFinite(version.words)) {
      version.words = 0;
    }
    if (typeof version.nodes !== "number" || !Number.isFinite(version.nodes)) {
      version.nodes = 0;
    }
    if (typeof version.preview !== "string") version.preview = "";
    out.push(version as unknown as SceneVersion);
  }
  node.sceneVersions = out;
}

function normalizeGraph(g: Graph): void {
  ensureGraph(g);
  for (const id of Object.keys(g.nodes)) {
    const node = g.nodes[id];
    if (!node || typeof node !== "object") {
      delete g.nodes[id];
      continue;
    }
    ensureNodeShape(node);
    if (typeof node.id !== "string" || !node.id) node.id = id;
    if (node.sceneVersions !== undefined) normalizeSceneVersions(node);
    if (node.child) normalizeGraph(node.child);
  }
  g.edges = g.edges.filter(
    (e) => !!e && typeof e === "object" && typeof e.from === "string" && typeof e.to === "string",
  );
}

function ensureBookRaw(book: Partial<Book> | null | undefined): Book {
  if (!book || typeof book !== "object") {
    return {
      id: "",
      name: t("library.untitled"),
      root: newGraph(),
      nextNum: 1,
      status: "progress",
      pinnedEmojis: [],
    };
  }
  const result = book as Book;
  if (!result.root || typeof result.root !== "object") result.root = newGraph();
  normalizeGraph(result.root);
  if (!result.name || typeof result.name !== "string") result.name = t("library.untitled");
  if (!BOOK_STATUSES[result.status]) result.status = "progress";
  if (!Array.isArray(result.pinnedEmojis)) result.pinnedEmojis = [];
  return result;
}

/**
 * Нормализация библиотеки для обоих адаптеров (Browser и Tauri):
 * миграция верхнеуровневых pinnedEmojis, гарантия раздела по умолчанию,
 * проверка статусов/корней/эмодзи и перенумерация блоков.
 */
export function normalizeLibrary(library: Library): Library {
  if (!library || typeof library !== "object") {
    return createNormalizedEmptyLibrary();
  }
  if (!library.books || typeof library.books !== "object" || Array.isArray(library.books)) {
    library.books = {};
  }
  if (!Array.isArray(library.archive)) library.archive = [];
  if (!Array.isArray(library.recentBlocks)) library.recentBlocks = [];
  if (typeof library.lastEdited === "undefined") library.lastEdited = null;
  if (!Array.isArray(library.currentPath)) library.currentPath = [];
  if (!Array.isArray(library.userTemplates)) library.userTemplates = [];
  library.userTemplates = library.userTemplates.filter(
    (tpl) =>
      !!tpl &&
      typeof tpl === "object" &&
      typeof tpl.id === "string" &&
      typeof tpl.name === "string" &&
      !!tpl.fragment &&
      typeof tpl.fragment === "object",
  );
  for (const tpl of library.userTemplates) {
    normalizeGraph(tpl.fragment);
    if (typeof tpl.createdAt !== "number" || !Number.isFinite(tpl.createdAt)) {
      tpl.createdAt = 0;
    }
  }
  library.version = 194;

  ensureDefaultBook(library);
  migratePinnedEmojis(library);

  for (const id of Object.keys(library.books)) {
    const raw = library.books[id] as Partial<Book> | null | undefined;
    const book = ensureBookRaw(raw);
    book.id = id;
    library.books[id] = book;
    renumberBook(book);
  }
  ensureCurrentBook(library);
  return library;
}

function createNormalizedEmptyLibrary(): Library {
  const lib: Library = {
    version: 194,
    currentBookId: null,
    books: {},
    archive: [],
    currentPath: [],
    recentBlocks: [],
    lastEdited: null,
    userTemplates: [],
  };
  return normalizeLibrary(lib);
}

function migratePinnedEmojis(library: Library): void {
  const raw = library as RawLibrary;
  if (Array.isArray(raw.pinnedEmojis) && raw.pinnedEmojis.length > 0) {
    const book = library.books[library.currentBookId ?? ""];
    const target = book ? ensureBookRaw(book) : null;
    if (target) {
      for (const em of raw.pinnedEmojis) {
        if (target.pinnedEmojis.indexOf(em) === -1) target.pinnedEmojis.push(em);
      }
    }
    delete raw.pinnedEmojis;
  }
}

function ensureDefaultBook(library: Library): void {
  const ids = Object.keys(library.books);
  if (ids.length === 0) {
    const id = genBookId();
    library.books[id] = {
      id,
      name: t("library.defaultSection"),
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

function ensureCurrentBook(library: Library): void {
  const ids = Object.keys(library.books);
  if (ids.length > 0 && !library.books[library.currentBookId ?? ""]) {
    library.currentBookId = ids[0];
  }
}

/** Убедиться, что граф содержит корректные контейнеры nodes/edges. */
export function ensureGraphShape(g: Graph): Graph {
  return ensureGraph(g);
}

export { ensureNodeShape };
