import { t } from "../i18n";
import {
  CLIPBOARD_KEY,
  NODE_H,
  NODE_W,
  PAGE_NODE_H,
  PAGE_NODE_W,
  resolveIcon,
} from "../domain/constants";
import {
  cloneGraphFragment,
  createNode as createNodeInGraph,
  findFreePosition,
  getNextNum,
  newGraph,
  resolveGraphByPath,
  sanitizePath,
  traverseGraph,
  viewOrDefault,
} from "../domain/graph";
import { recordEdit as recordEditHistory } from "../domain/history";
import { genArchiveId, genBookId, genId } from "../domain/ids";
import { createEmptyLibrary } from "../domain/library";
import { renumberAll, renumberBook } from "../domain/renumbering";
import { searchLibrary } from "../domain/search";
import {
  buildSnippetGraph,
  buildStartTemplate,
  buildWriterBookSections,
  buildWriterPresetBook,
} from "../domain/templates";
import type { SnippetId, StartTemplateId, WriterPresetId } from "../domain/templates";
import {
  applyTermMark as applyTermMarkDomain,
  removeTermMark as removeTermMarkDomain,
} from "../domain/termMarks";
import type {
  Book,
  BookStatus,
  Edge,
  EdgeStyle,
  Graph,
  Library,
  Node,
  NodeColor,
  PageAlign,
  PageTheme,
  SceneVersion,
  SearchQuery,
  SearchResult,
  UserTemplate,
  ViewState,
} from "../domain/types";
import type { Point } from "../domain/graph";
import type { IStorageAdapter } from "../storage/IStorageAdapter";
import { HistoryStack } from "./history";
import type { HistorySnapshot } from "./history";
import { Emitter } from "./events";
import type { AppEvent } from "./events";

/** Совпадение эмодзи внутри вложенных подграфов (для пилюли «⬇ Внутри: N»). */
export interface EmojiMatch {
  bookId: string;
  bookName: string;
  path: string[];
  nodeId: string;
  num: number | string;
  text: string;
}

function clipboardStorage(): Storage | null {
  try {
    return typeof window !== "undefined" && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

/**
 * Единый источник состояния приложения (аналог глобального состояния v1.9.4).
 * Хранит библиотеку, путь, вьюпорт и транзиентное UI-состояние; пишет через IStorageAdapter.
 */
export class Store {
  private adapter: IStorageAdapter | null = null;
  private saveTimer: number | null = null;
  private saveRetries = 0;
  /** Очередь сохранений: исключает гонку устаревшего снимка поверх свежего. */
  private saveChain: Promise<void> = Promise.resolve();
  private saveInFlight = 0;
  private saveSeq = 0;
  private editVersion = 0;
  private hasUnsavedChanges = false;
  private sandbox = false;
  readonly events = new Emitter<AppEvent>();
  private savedSandbox: {
    library: Library;
    path: string[];
    view: ViewState;
    clipboard: Graph | null;
  } | null = null;
  private readonly versionCache = new Map<string, SceneVersion[]>();
  private readonly history: HistoryStack;

  library: Library = createEmptyLibrary();
  path: string[] = [];
  view: ViewState = { x: 120, y: 120, z: 1 };
  clipboard: Graph | null = null;
  selected: string | null = null;
  selectedEdge: Edge | null = null;
  selectedNodes: Set<string> = new Set();
  isSelectMode = false;
  activeEmojiFilter: string | null = null;

  /** Колбэк ошибки сохранения: UI показывает заметный тост/баннер. */
  onSaveError: ((message: string) => void) | null = null;
  /** Колбэк изменения доступности Undo/Redo. */
  onHistoryChange: (() => void) | null = null;

  constructor() {
    this.history = new HistoryStack(
      () => this.takeSnapshot(),
      () => this.onHistoryChange?.(),
    );
  }

  private takeSnapshot(): string {
    const snapshot: HistorySnapshot = {
      books: this.library.books,
      archive: this.library.archive,
    };
    const cache = this.versionCache;
    return JSON.stringify(snapshot, function (this: unknown, key: string, value: unknown) {
      if (key === "view") return undefined;
      if (key === "sceneVersions") {
        const id = (this as { id?: unknown }).id;
        if (typeof id === "string" && Array.isArray(value)) {
          cache.set(id, value as SceneVersion[]);
        }
        return undefined;
      }
      return value;
    });
  }

  sceneVersionsOf(nodeId: string): SceneVersion[] {
    return this.versionCache.get(nodeId) ?? [];
  }

  async init(adapter: IStorageAdapter): Promise<void> {
    this.adapter = adapter;
    await adapter.init();
    this.library = await adapter.loadLibrary();
    this.ensureCurrentBook();
    this.path = sanitizePath(this.currentBook(), this.library.currentPath);
    this.view = viewOrDefault(this.currentGraph().view);
    this.loadClipboard();
    this.resetHistory();
  }

  /** Активен ли режим обучения (песочница в памяти, запись на диск закрыта). */
  get isSandbox(): boolean {
    return this.sandbox;
  }

  /** Перечитать библиотеку с диска после внешнего изменения (восстановление бэкапа, импорт .riz). */
  async reloadFromDisk(): Promise<void> {
    if (this.sandbox) return;
    if (!this.adapter) return;
    this.library = await this.adapter.reload();
    this.ensureCurrentBook();
    this.path = [];
    this.view = viewOrDefault(this.currentBook()?.root.view);
    this.selected = null;
    this.selectedEdge = null;
    this.selectedNodes.clear();
    this.isSelectMode = false;
    this.activeEmojiFilter = null;
    this.hasUnsavedChanges = false;
    this.resetHistory();
  }

  private ensureCurrentBook(): void {
    const ids = Object.keys(this.library.books);
    if (ids.length > 0 && !this.library.books[this.library.currentBookId ?? ""]) {
      this.library.currentBookId = ids[0];
    }
  }

  // ===== Навигация =====

  currentBook(): Book | null {
    return this.library.books[this.library.currentBookId ?? ""] ?? null;
  }

  currentGraph(): Graph {
    return resolveGraphByPath(this.currentBook(), this.path);
  }

  navigateTo(path: string[]): void {
    const from = this.path.slice();
    this.saveView();
    this.path = path.slice();
    const g = this.currentGraph();
    this.view = viewOrDefault(g.view);
    this.scheduleSave();
    this.events.emit({ type: "pathChanged", from, to: this.path.slice() });
  }

  enterNode(nodeId: string): void {
    const g = this.currentGraph();
    const node = g.nodes[nodeId];
    if (!node) return;
    if (!node.child) node.child = newGraph();
    this.navigateTo(this.path.concat([nodeId]));
  }

  switchBook(bookId: string): void {
    const book = this.library.books[bookId];
    if (!book) return;
    this.saveView();
    this.library.currentBookId = bookId;
    this.path = [];
    this.view = viewOrDefault(book.root.view);
    this.scheduleSave();
  }

  // ===== Узлы =====

  createNode(x: number, y: number, type?: "page"): Node {
    const book = this.currentBook();
    if (!book) throw new Error(t("store.noBook"));
    const g = this.currentGraph();
    this.flushHistory();
    const node = createNodeInGraph(g, book, x, y, type);
    this.recordHistory();
    this.scheduleSave();
    this.events.emit({ type: "nodeCreated", nodeId: node.id });
    return node;
  }

  createTargetNode(text: string): Node {
    const book = this.currentBook();
    if (!book) throw new Error(t("store.noBook"));
    const g = this.currentGraph();
    const pos = findFreePosition(g, 0, 0, NODE_W, NODE_H);
    this.flushHistory();
    const node: Node = {
      id: genId(),
      num: getNextNum(book),
      text,
      x: pos.x,
      y: pos.y,
      w: NODE_W,
      h: NODE_H,
    };
    g.nodes[node.id] = node;
    this.recordHistory();
    this.scheduleSave();
    this.events.emit({ type: "nodeCreated", nodeId: node.id });
    return node;
  }

  deleteNode(id: string): void {
    this.deleteNodes([id]);
  }

  /** Удалить группу узлов и их рёбра; нумерация и сохранение — один раз. */
  deleteNodes(ids: string[]): number {
    const g = this.currentGraph();
    const unique = new Set(ids);
    const removedIds: string[] = [];
    this.flushHistory();
    for (const id of unique) {
      this.selectedNodes.delete(id);
      if (!g.nodes[id]) continue;
      delete g.nodes[id];
      if (this.selected === id) this.selected = null;
      removedIds.push(id);
    }
    const removed = removedIds.length;
    if (removed === 0) return 0;
    g.edges = g.edges.filter((e) => !unique.has(e.from) && !unique.has(e.to));
    if (
      this.selectedEdge &&
      (!g.nodes[this.selectedEdge.from] || !g.nodes[this.selectedEdge.to])
    ) {
      this.selectedEdge = null;
    }
    renumberAll(this.library);
    this.recordHistory();
    this.scheduleSave();
    this.events.emit({ type: "nodesDeleted", nodeIds: removedIds });
    return removed;
  }

  /** Сдвинуть узлы от исходных позиций; сохранение вызывает вызывающий код. */
  moveNodes(origins: ReadonlyMap<string, Point>, dx: number, dy: number): void {
    const g = this.currentGraph();
    for (const [id, origin] of origins) {
      const n = g.nodes[id];
      if (!n || n.locked) continue;
      n.x = origin.x + dx;
      n.y = origin.y + dy;
    }
  }

  togglePageType(id: string): boolean {
    const n = this.currentGraph().nodes[id];
    if (!n) return false;
    this.flushHistory();
    if (n.type === "page") {
      delete n.type;
      n.w = NODE_W;
      n.h = NODE_H;
      delete n.customSize;
    } else {
      n.type = "page";
      n.w = PAGE_NODE_W;
      n.h = PAGE_NODE_H;
      n.customSize = false;
    }
    this.recordHistory();
    this.scheduleSave();
    this.events.emit({ type: "nodeTypeChanged", nodeId: id, isPage: n.type === "page" });
    return n.type === "page";
  }

  setNodeColor(id: string, color: NodeColor | null): void {
    const n = this.currentGraph().nodes[id];
    if (!n) return;
    this.flushHistory();
    n.color = color;
    this.recordHistory();
    this.scheduleSave();
    this.events.emit({ type: "nodeColored", nodeId: id, color });
  }

  setNodeIcon(id: string, icon: string | null): void {
    const n = this.currentGraph().nodes[id];
    if (!n) return;
    this.flushHistory();
    n.icon = icon;
    this.recordHistory();
    this.scheduleSave();
    this.events.emit({ type: "nodeIconChanged", nodeIds: [id], icon });
  }

  setNodesLocked(ids: readonly string[], locked: boolean): number {
    const g = this.currentGraph();
    const changed: string[] = [];
    const ok = this.applyBatch(() => {
      changed.length = 0;
      for (const id of new Set(ids)) {
        const n = g.nodes[id];
        if (!n) continue;
        if ((n.locked === true) === locked) continue;
        if (locked) n.locked = true;
        else delete n.locked;
        changed.push(id);
      }
      return changed.length > 0;
    });
    return ok ? changed.length : 0;
  }

  setNodesColor(ids: readonly string[], color: NodeColor | null): number {
    const g = this.currentGraph();
    const changed: { id: string; color: NodeColor | null }[] = [];
    const ok = this.applyBatch(() => {
      changed.length = 0;
      for (const id of new Set(ids)) {
        const n = g.nodes[id];
        if (!n) continue;
        if ((n.color ?? null) === color) continue;
        n.color = color;
        changed.push({ id, color });
      }
      return changed.length > 0;
    });
    if (!ok) return 0;
    for (const item of changed) {
      this.events.emit({ type: "nodeColored", nodeId: item.id, color: item.color });
    }
    return changed.length;
  }

  setNodesIcon(ids: readonly string[], icon: string | null): number {
    const g = this.currentGraph();
    const changed: string[] = [];
    const ok = this.applyBatch(() => {
      changed.length = 0;
      for (const id of new Set(ids)) {
        const n = g.nodes[id];
        if (!n) continue;
        if ((n.icon ?? null) === icon) continue;
        n.icon = icon;
        changed.push(id);
      }
      return changed.length > 0;
    });
    if (!ok) return 0;
    this.events.emit({ type: "nodeIconChanged", nodeIds: changed.slice(), icon });
    return changed.length;
  }

  // ===== Связи =====

  addEdge(from: string, to: string): Edge | null {
    if (from === to) return null;
    const g = this.currentGraph();
    for (const e of g.edges) {
      if (e.from === from && e.to === to) return null;
    }
    this.flushHistory();
    const edge: Edge = { from, to };
    g.edges.push(edge);
    this.recordHistory();
    this.scheduleSave();
    this.events.emit({ type: "edgeCreated", edge });
    return edge;
  }

  deleteEdge(edge: Edge): void {
    const g = this.currentGraph();
    this.flushHistory();
    g.edges = g.edges.filter((e) => e !== edge);
    this.recordHistory();
    this.scheduleSave();
  }

  setEdgeStyle(edge: Edge, patch: Partial<EdgeStyle>): void {
    if (!edge) return;
    this.flushHistory();
    const next = { ...(edge.style || {}) } as Record<string, unknown>;
    for (const key of Object.keys(patch) as Array<keyof EdgeStyle>) {
      const value = patch[key];
      if (value === undefined) delete next[key];
      else next[key] = value;
    }
    edge.style = Object.keys(next).length > 0 ? (next as EdgeStyle) : null;
    this.recordHistory();
    this.scheduleSave();
    this.events.emit({ type: "edgeStyled", edge, patch });
  }

  // ===== Копирование / Вставка =====

  copySelection(): number {
    const g = this.currentGraph();
    const rawIds = this.isSelectMode
      ? Array.from(this.selectedNodes)
      : this.selected
        ? [this.selected]
        : [];
    const ids = rawIds.filter((id) => !!g.nodes[id]);
    if (ids.length === 0) return 0;
    const frag = cloneGraphFragment(g, ids, () => 0);
    let minX = Infinity;
    let minY = Infinity;
    for (const id of Object.keys(frag.nodes)) {
      if (frag.nodes[id].x < minX) minX = frag.nodes[id].x;
      if (frag.nodes[id].y < minY) minY = frag.nodes[id].y;
    }
    for (const id of Object.keys(frag.nodes)) {
      frag.nodes[id].x -= minX;
      frag.nodes[id].y -= minY;
      frag.nodes[id].num = 0;
    }
    this.clipboard = frag;
    this.persistClipboard();
    return ids.length;
  }

  paste(centerX: number, centerY: number): Node[] {
    const clip = this.clipboard;
    if (!clip || !clip.nodes) return [];
    const g = this.currentGraph();
    this.flushHistory();
    const nodes = this.insertGraph(g, clip, centerX, centerY, 0, 0);
    this.recordHistory();
    this.scheduleSave();
    return nodes;
  }

  // ===== Пользовательские шаблоны =====

  private ensureUserTemplates(): UserTemplate[] {
    if (!Array.isArray(this.library.userTemplates)) this.library.userTemplates = [];
    return this.library.userTemplates;
  }

  /** Сохранить выделенные блоки в пользовательский шаблон (в undo не входит). */
  saveSelectionAsTemplate(name: string): UserTemplate | null {
    const clean = (name || "").trim();
    if (!clean) return null;
    const g = this.currentGraph();
    const rawIds = this.isSelectMode
      ? Array.from(this.selectedNodes)
      : this.selected
        ? [this.selected]
        : [];
    const ids = rawIds.filter((id) => !!g.nodes[id]);
    if (ids.length === 0) return null;
    const frag = cloneGraphFragment(g, ids, () => 0);
    let minX = Infinity;
    let minY = Infinity;
    for (const id of Object.keys(frag.nodes)) {
      if (frag.nodes[id].x < minX) minX = frag.nodes[id].x;
      if (frag.nodes[id].y < minY) minY = frag.nodes[id].y;
    }
    if (!Number.isFinite(minX)) minX = 0;
    if (!Number.isFinite(minY)) minY = 0;
    for (const id of Object.keys(frag.nodes)) {
      frag.nodes[id].x -= minX;
      frag.nodes[id].y -= minY;
      frag.nodes[id].num = 0;
    }
    const tpl: UserTemplate = {
      id: genId(),
      name: clean,
      createdAt: Date.now(),
      fragment: frag,
    };
    this.ensureUserTemplates().push(tpl);
    this.scheduleSave();
    this.events.emit({ type: "templateSaved", templateId: tpl.id });
    return tpl;
  }

  /** Сохранить текст как одно-блочный пользовательский шаблон. */
  saveTextAsTemplate(name: string, text: string): UserTemplate | null {
    const clean = (name || "").trim();
    if (!clean) return null;
    const nodeId = genId();
    const node: Node = {
      id: nodeId,
      num: 0,
      text: text || "",
      x: 0,
      y: 0,
      w: NODE_W,
      h: NODE_H,
    };
    const tpl: UserTemplate = {
      id: genId(),
      name: clean,
      createdAt: Date.now(),
      fragment: { nodes: { [nodeId]: node }, edges: [] },
    };
    this.ensureUserTemplates().push(tpl);
    this.scheduleSave();
    this.events.emit({ type: "templateSaved", templateId: tpl.id });
    return tpl;
  }

  /** Вставить пользовательский шаблон в текущий граф через insertGraph. */
  insertUserTemplate(id: string, x: number, y: number): Node[] {
    const tpl = this.ensureUserTemplates().find((item) => item.id === id);
    if (!tpl || !this.currentBook()) return [];
    const g = this.currentGraph();
    this.flushHistory();
    const nodes = this.insertGraph(g, tpl.fragment, x, y, 0, 0);
    this.recordHistory();
    this.scheduleSave();
    this.events.emit({ type: "templateInserted" });
    return nodes;
  }

  deleteUserTemplate(id: string): void {
    const list = this.ensureUserTemplates();
    const next = list.filter((item) => item.id !== id);
    if (next.length === list.length) return;
    this.library.userTemplates = next;
    this.scheduleSave();
  }

  // ===== Обучение (песочница) =====

  /** Войти в песочницу обучения: сохранить библиотеку и подменить её пустым разделом в памяти. */
  async beginSandbox(): Promise<boolean> {
    if (this.sandbox) return true;
    await this.saveNow();
    if (this.hasUnsavedChanges) return false;
    this.savedSandbox = {
      library: this.library,
      path: this.path.slice(),
      view: { x: this.view.x, y: this.view.y, z: this.view.z },
      clipboard: this.clipboard,
    };
    const lib = createEmptyLibrary();
    const bookId = genBookId();
    lib.books[bookId] = {
      id: bookId,
      name: t("tutorial.sectionName"),
      root: newGraph(),
      nextNum: 1,
      status: "progress",
      pinnedEmojis: [],
    };
    lib.currentBookId = bookId;
    this.library = lib;
    this.path = [];
    this.view = { x: 120, y: 120, z: 1 };
    this.clipboard = null;
    this.selected = null;
    this.selectedEdge = null;
    this.selectedNodes.clear();
    this.isSelectMode = false;
    this.activeEmojiFilter = null;
    this.sandbox = true;
    this.resetHistory();
    return true;
  }

  /** Выйти из песочницы: вернуть исходные library/path/view/clipboard и сбросить историю. */
  endSandbox(): void {
    if (!this.sandbox) return;
    this.sandbox = false;
    const saved = this.savedSandbox;
    this.savedSandbox = null;
    if (saved) {
      this.library = saved.library;
      this.path = saved.path;
      this.view = saved.view;
      this.clipboard = saved.clipboard;
    }
    this.selected = null;
    this.selectedEdge = null;
    this.selectedNodes.clear();
    this.isSelectMode = false;
    this.activeEmojiFilter = null;
    this.hasUnsavedChanges = false;
    this.resetHistory();
  }

  // ===== Архив =====

  getOriginPath(): string {
    const book = this.currentBook();
    if (!book) return "";
    const parts = [book.name];
    let g: Graph = book.root;
    for (const id of this.path) {
      const n = g.nodes[id];
      if (!n) break;
      parts.push("§" + (n.num || "?"));
      g = n.child ?? newGraph();
    }
    return parts.join(" → ");
  }

  archiveSelection(): string {
    const g = this.currentGraph();
    const rawIds = this.isSelectMode
      ? Array.from(this.selectedNodes)
      : this.selected
        ? [this.selected]
        : [];
    const ids = rawIds.filter((id) => !!g.nodes[id]);
    if (ids.length === 0) return "";
    this.flushHistory();
    const frag = cloneGraphFragment(g, ids, () => this.nextNum(), true);
    const firstN = g.nodes[ids[0]];
    const untitled = t("store.untitledBlock");
    const title = (firstN.pageTitle || firstN.text || untitled).trim().split("\n")[0].slice(0, 30);
    let preview = (firstN.text || "").trim().replace(/\s+/g, " ");
    if (preview.length > 60) preview = preview.slice(0, 60) + "...";
    const originBase = this.getOriginPath();
    const numList = ids.map((id) => "§" + (g.nodes[id].num || "?")).join(", ");
    const origin = originBase + (numList ? " → " + numList : "");
    this.library.archive.push({
      id: genArchiveId(),
      title: title || untitled,
      preview,
      origin,
      fragment: frag,
    });
    for (const id of ids) delete g.nodes[id];
    g.edges = g.edges.filter((e) => ids.indexOf(e.from) === -1 && ids.indexOf(e.to) === -1);
    this.selectedNodes.clear();
    if (this.selected !== null && ids.indexOf(this.selected) !== -1) this.selected = null;
    this.isSelectMode = false;
    renumberAll(this.library);
    this.recordHistory();
    this.scheduleSave();
    this.events.emit({ type: "archived", count: ids.length });
    return title || untitled;
  }

  restoreArchiveItem(archId: string, centerX: number, centerY: number): void {
    const idx = this.library.archive.findIndex((x) => x.id === archId);
    if (idx === -1) return;
    const archItem = this.library.archive[idx];
    const g = this.currentGraph();
    this.flushHistory();
    this.insertGraph(g, archItem.fragment, centerX, centerY, -100, -50);
    this.library.archive.splice(idx, 1);
    renumberAll(this.library);
    this.recordHistory();
    this.scheduleSave();
  }

  deleteArchiveItem(archId: string): void {
    this.flushHistory();
    this.library.archive = this.library.archive.filter((x) => x.id !== archId);
    this.recordHistory();
    this.scheduleSave();
  }

  // ===== Разделы =====

  createBook(): Book {
    this.flushHistory();
    this.saveView();
    const id = genBookId();
    const book: Book = {
      id,
      name: t("store.sectionName", { num: Object.keys(this.library.books).length + 1 }),
      root: newGraph(),
      nextNum: 1,
      status: "progress",
      pinnedEmojis: [],
    };
    this.library.books[id] = book;
    this.library.currentBookId = id;
    this.path = [];
    this.view = { x: 120, y: 120, z: 1 };
    this.recordHistory();
    this.scheduleSave();
    return book;
  }

  /** Создать новый раздел из писательского пресета и переключиться на него. */
  createBookFromPreset(presetId: WriterPresetId, name?: string): Book {
    this.flushHistory();
    this.saveView();
    const book = buildWriterPresetBook(presetId, name);
    this.library.books[book.id] = book;
    this.library.currentBookId = book.id;
    this.path = [];
    this.view = viewOrDefault(book.root.view);
    this.recordHistory();
    this.scheduleSave();
    return book;
  }

  /** Создать новый раздел из стартового шаблона, не заменяя текущую библиотеку. */
  createBookFromTemplate(templateId: StartTemplateId): Book {
    this.flushHistory();
    this.saveView();
    const book = buildStartTemplate(templateId);
    this.library.books[book.id] = book;
    this.library.currentBookId = book.id;
    this.path = [];
    this.view = viewOrDefault(book.root.view);
    this.recordHistory();
    this.scheduleSave();
    return book;
  }

  renameBook(bookId: string, name: string): void {
    const book = this.library.books[bookId];
    if (!book) return;
    this.flushHistory();
    book.name = name;
    this.recordHistory();
    this.scheduleSave();
  }

  deleteBook(bookId: string): void {
    if (Object.keys(this.library.books).length <= 1) return;
    this.flushHistory();
    delete this.library.books[bookId];
    if (this.library.currentBookId === bookId) {
      this.library.currentBookId = Object.keys(this.library.books)[0];
      this.path = [];
      const book = this.currentBook();
      this.view = viewOrDefault(book ? book.root.view : undefined);
    }
    this.recordHistory();
    this.scheduleSave();
  }

  setBookStatus(bookId: string, status: BookStatus): void {
    const book = this.library.books[bookId];
    if (!book) return;
    this.flushHistory();
    book.status = status;
    this.recordHistory();
    this.scheduleSave();
  }

  // ===== Стартовые шаблоны =====

  /** Библиотека «пустая» (первый запуск без импортированных данных). */
  isLibraryEmpty(): boolean {
    if (this.library.archive.length > 0) return false;
    if ((this.library.recentBlocks || []).length > 0) return false;
    if (this.library.lastEdited) return false;
    for (const id of Object.keys(this.library.books)) {
      const book = this.library.books[id];
      const root = book && book.root;
      if (root && root.nodes && Object.keys(root.nodes).length > 0) return false;
    }
    return true;
  }

  /** Заменить библиотеку стартовым шаблоном (один раздел или проект из нескольких). */
  applyTemplate(templateId: StartTemplateId): Book {
    const books = templateId === "writer_book" ? buildWriterBookSections() : [buildStartTemplate(templateId)];
    const book = books[0];
    const map: Record<string, Book> = {};
    for (const b of books) map[b.id] = b;
    this.library.books = map;
    this.library.currentBookId = book.id;
    this.path = [];
    this.library.currentPath = [];
    this.library.archive = [];
    this.library.recentBlocks = [];
    this.library.lastEdited = null;
    this.selected = null;
    this.selectedEdge = null;
    this.selectedNodes.clear();
    this.isSelectMode = false;
    this.view = viewOrDefault(book.root.view);
    this.resetHistory();
    this.scheduleSave();
    return book;
  }

  /** Наполнить текущий (например, пустой вложенный) граф писательским пресетом. */
  applyPresetToCurrentGraph(presetId: WriterPresetId): void {
    this.applySnippetToCurrentGraph(presetId);
  }

  /**
   * Вставить готовую заготовку в текущий открытый раздел.
   * Если на холсте уже есть блоки, заготовка смещается ниже существующих
   * (bounding box offset), чтобы не перекрывать заметки; нумерация продолжается.
   */
  applySnippetToCurrentGraph(snippetId: SnippetId): void {
    const book = this.currentBook();
    if (!book) return;
    const g = this.currentGraph();
    const built = buildSnippetGraph(snippetId, book.id);
    const rootNodes = Object.values(built.nodes);
    if (rootNodes.length === 0) return;

    this.flushHistory();
    const gap = 40;
    const existing = Object.values(g.nodes);
    if (existing.length > 0) {
      let exMinX = Infinity;
      let exMinY = Infinity;
      let exMaxX = -Infinity;
      let exMaxY = -Infinity;
      for (const n of existing) {
        const w = n.w || NODE_W;
        const h = n.h || NODE_H;
        if (n.x < exMinX) exMinX = n.x;
        if (n.y < exMinY) exMinY = n.y;
        if (n.x + w > exMaxX) exMaxX = n.x + w;
        if (n.y + h > exMaxY) exMaxY = n.y + h;
      }

      let sMinX = Infinity;
      let sMinY = Infinity;
      for (const n of rootNodes) {
        if (n.x < sMinX) sMinX = n.x;
        if (n.y < sMinY) sMinY = n.y;
      }

      const dx = exMinX - sMinX;
      const dy = exMaxY + gap - sMinY;
      for (const n of rootNodes) {
        n.x += dx;
        n.y += dy;
      }
    }

    let maxNum = 0;
    const findMax = (graph: Graph): void => {
      for (const n of Object.values(graph.nodes)) {
        if (n.num > maxNum) maxNum = n.num;
        if (n.child) findMax(n.child);
      }
    };
    findMax(book.root);
    if (!book.nextNum || book.nextNum <= maxNum) book.nextNum = maxNum + 1;

    const assignNums = (node: Node): void => {
      node.num = getNextNum(book);
      if (node.child) {
        for (const childId of Object.keys(node.child.nodes)) assignNums(node.child.nodes[childId]);
      }
    };
    for (const n of rootNodes) assignNums(n);

    for (const n of rootNodes) g.nodes[n.id] = n;
    for (const e of built.edges) g.edges.push(e);
    renumberBook(book);
    this.recordHistory();
    this.scheduleSave();
    this.events.emit({ type: "templateInserted" });
  }

  // ===== Эмодзи и фильтры =====

  getBookPinned(): string[] {
    const book = this.currentBook();
    if (!book) return [];
    if (!Array.isArray(book.pinnedEmojis)) book.pinnedEmojis = [];
    return book.pinnedEmojis;
  }

  isPinnedEmoji(emoji: string): boolean {
    return this.getBookPinned().indexOf(emoji) !== -1;
  }

  togglePinEmoji(emoji: string): void {
    if (!emoji) return;
    const book = this.currentBook();
    if (!book) return;
    this.flushHistory();
    if (!Array.isArray(book.pinnedEmojis)) book.pinnedEmojis = [];
    const idx = book.pinnedEmojis.indexOf(emoji);
    if (idx === -1) book.pinnedEmojis.push(emoji);
    else book.pinnedEmojis.splice(idx, 1);
    this.recordHistory();
    this.scheduleSave();
  }

  setEmojiFilter(emoji: string | null): void {
    this.activeEmojiFilter = emoji;
  }

  findHiddenEmojiMatches(emoji: string | null): EmojiMatch[] {
    const book = this.currentBook();
    if (!book || !emoji) return [];
    const res: EmojiMatch[] = [];
    const walk = (g: Graph, path: string[]): void => {
      for (const id of Object.keys(g.nodes)) {
        const n = g.nodes[id];
        if (resolveIcon(n.icon) === emoji && !this.pathsEqual(path, this.path)) {
          res.push({
            bookId: book.id,
            bookName: book.name,
            path: path.slice(),
            nodeId: n.id,
            num: n.num || "?",
            text: n.pageTitle || n.text || "",
          });
        }
        if (n.child) walk(n.child, path.concat([id]));
      }
    };
    walk(book.root, []);
    return res;
  }

  // ===== Поиск =====

  /** Поиск через адаптер хранилища (FTS5 в десктопе, в памяти в браузере). */
  async search(query: SearchQuery): Promise<SearchResult[]> {
    this.library.currentPath = this.path.slice();
    if (this.sandbox) return searchLibrary(this.library, query);
    if (!this.adapter) return [];
    await this.flushPendingSave();
    return this.adapter.search(query);
  }

  // ===== Метки-термины =====

  applyTermMark(
    node: Node,
    term: string,
    targetBookId: string,
    targetPath: string[],
    targetNodeId: string,
    existingIdx?: number | null,
  ): void {
    this.flushHistory();
    applyTermMarkDomain(node, term, targetBookId, targetPath, targetNodeId, existingIdx ?? null);
    this.recordHistory();
    this.scheduleSave();
    this.events.emit({ type: "termMarked", nodeId: node.id, term });
  }

  removeTermMark(node: Node, idx: number): void {
    if (!node || !node.termMarks || !node.termMarks[idx]) return;
    this.flushHistory();
    removeTermMarkDomain(node, idx);
    this.recordHistory();
    this.scheduleSave();
  }

  // ===== Оформление заметки =====

  setPageFontSize(node: Node, size: number): void {
    if (!node || node.pageFontSize === size) return;
    this.flushHistory();
    node.pageFontSize = size;
    this.recordHistory();
    this.scheduleSave();
  }

  setPageTheme(node: Node, theme: PageTheme): void {
    if (!node || node.pageTheme === theme) return;
    this.flushHistory();
    node.pageTheme = theme;
    this.recordHistory();
    this.scheduleSave();
  }

  setPageAlign(node: Node, align: PageAlign): void {
    if (!node || node.pageAlign === align) return;
    this.flushHistory();
    node.pageAlign = align;
    this.recordHistory();
    this.scheduleSave();
  }

  // ===== История =====

  /** Выполнить изменение одним шагом истории. mutate возвращает false, если менять нечего. */
  applyBatch(mutate: () => boolean): boolean {
    if (!this.currentBook()) return false;
    this.flushHistory();
    this.recordHistory();
    if (!mutate()) return false;
    this.recordHistory();
    this.scheduleSave();
    return true;
  }

  canUndo(): boolean {
    return this.history.canUndo();
  }

  canRedo(): boolean {
    return this.history.canRedo();
  }

  undo(): boolean {
    const raw = this.history.undo();
    if (raw === null) return false;
    return this.restoreSnapshot(raw);
  }

  redo(): boolean {
    const raw = this.history.redo();
    if (raw === null) return false;
    return this.restoreSnapshot(raw);
  }

  flushHistory(): void {
    this.history.flush();
  }

  resetHistory(): void {
    this.versionCache.clear();
    this.history.reset();
  }

  /** Зафиксировать текущее состояние в истории (например, после жеста drag/resize). */
  recordHistory(coalesceKey?: string): void {
    this.history.record(coalesceKey);
  }

  recordEdit(node: Node, field: "text" | "pageTitle" = "text"): void {
    const book = this.currentBook();
    if (!book) return;
    recordEditHistory(this.library, book, this.path, node);
    const key = book.id + ":" + this.path.join("/") + ":" + node.id + ":" + field;
    this.history.record(key);
    this.scheduleSave();
    this.events.emit({
      type: "nodeEdited",
      nodeId: node.id,
      field,
      length: (node[field] ?? "").length,
    });
  }

  private restoreSnapshot(raw: string): boolean {
    let snapshot: HistorySnapshot;
    try {
      snapshot = JSON.parse(raw) as HistorySnapshot;
    } catch {
      return false;
    }
    if (!snapshot || typeof snapshot !== "object" || !snapshot.books) return false;
    this.library.books = snapshot.books;
    this.library.archive = Array.isArray(snapshot.archive) ? snapshot.archive : [];
    const restoreVersions = (g: Graph | null | undefined): void => {
      if (!g || !g.nodes) return;
      traverseGraph(g, (node) => {
        const cached = this.versionCache.get(node.id);
        if (cached && cached.length) node.sceneVersions = cached;
      });
    };
    for (const id of Object.keys(this.library.books)) {
      restoreVersions(this.library.books[id]?.root);
    }
    for (const item of this.library.archive) {
      restoreVersions(item?.fragment);
    }
    this.ensureCurrentBook();
    const book = this.currentBook();
    this.path = sanitizePath(book, this.path);
    this.selected = null;
    this.selectedEdge = null;
    this.selectedNodes.clear();
    this.isSelectMode = false;
    if (book) {
      const g = this.currentGraph();
      g.view = { x: this.view.x, y: this.view.y, z: this.view.z };
    }
    this.scheduleSave();
    this.events.emit({ type: "historyRestored" });
    return true;
  }

  // ===== Сохранение =====

  saveView(): void {
    const g = this.currentGraph();
    g.view = { x: this.view.x, y: this.view.y, z: this.view.z };
  }

  async saveNow(): Promise<void> {
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    await this.doSave();
  }

  scheduleSave(): void {
    if (this.sandbox) return;
    this.editVersion += 1;
    this.hasUnsavedChanges = true;
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      void this.doSave();
    }, 400);
  }

  private async flushPendingSave(): Promise<void> {
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (this.hasUnsavedChanges) {
      await this.doSave();
      return;
    }
    if (this.saveInFlight > 0) {
      await this.saveChain;
    }
  }

  private async doSave(): Promise<void> {
    if (this.sandbox) return;
    if (!this.adapter) return;
    const adapter = this.adapter;
    const seq = ++this.saveSeq;
    let versionAtSave = -1;
    const run = this.saveChain.then(async () => {
      this.library.currentPath = this.path.slice();
      versionAtSave = this.editVersion;
      this.saveInFlight += 1;
      try {
        await adapter.saveLibrary(this.library);
      } finally {
        this.saveInFlight -= 1;
      }
    });
    this.saveChain = run.then(
      () => undefined,
      () => undefined,
    );
    try {
      await run;
      if (versionAtSave === this.editVersion) this.hasUnsavedChanges = false;
      this.saveRetries = 0;
    } catch (err) {
      // Если более новый вызов сохранения уже поставлен в очередь, он сам
      // сообщит об ошибке/успехе — не плодим ретраи и тосты.
      if (seq !== this.saveSeq) return;
      this.saveRetries += 1;
      const message = err instanceof Error ? err.message : String(err);
      console.error(t("store.saveConsole"), err);
      this.onSaveError?.(message);
      // Ретрай с нарастающей паузой, но не бесконечно.
      if (this.saveRetries < 5) {
        this.saveTimer = window.setTimeout(() => {
          this.saveTimer = null;
          void this.doSave();
        }, Math.min(500 * this.saveRetries, 4000));
      }
    }
  }

  private nextNum(): number {
    const book = this.currentBook();
    if (!book) return 1;
    return getNextNum(book);
  }

  private pathsEqual(a: string[], b: string[]): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  private insertGraph(
    g: Graph,
    src: Graph,
    baseX: number,
    baseY: number,
    offsetX: number,
    offsetY: number,
  ): Node[] {
    const idMap: Record<string, string> = {};
    const newNodes: Node[] = [];
    for (const oldId of Object.keys(src.nodes)) {
      const oldN = src.nodes[oldId];
      const newId = genId();
      idMap[oldId] = newId;
      const w = oldN.type === "page" ? PAGE_NODE_W : oldN.w || NODE_W;
      const h = oldN.type === "page" ? PAGE_NODE_H : oldN.h || NODE_H;
      const pos = findFreePosition(g, baseX + oldN.x + offsetX, baseY + oldN.y + offsetY, w, h);
      const newNode: Node = {
        id: newId,
        num: this.nextNum(),
        text: oldN.text || "",
        x: pos.x,
        y: pos.y,
        w,
        h,
        customSize: oldN.type === "page" ? false : !!oldN.customSize,
        color: oldN.color || null,
        icon: oldN.icon || null,
        type: oldN.type || null,
        pageTitle: oldN.pageTitle || null,
        pageTheme: oldN.pageTheme || null,
        pageFontSize: oldN.pageFontSize || null,
        pageAlign: oldN.pageAlign || null,
        termMarks: oldN.termMarks ? JSON.parse(JSON.stringify(oldN.termMarks)) : null,
      };
      if (oldN.sceneVersions?.length) {
        newNode.sceneVersions = JSON.parse(JSON.stringify(oldN.sceneVersions));
      }
      if (oldN.child) {
        newNode.child = cloneGraphFragment(
          oldN.child,
          Object.keys(oldN.child.nodes),
          () => this.nextNum(),
          true,
          true,
        );
      }
      g.nodes[newId] = newNode;
      newNodes.push(newNode);
    }
    for (const e of src.edges) {
      if (idMap[e.from] && idMap[e.to]) {
        const ne: Edge = { from: idMap[e.from], to: idMap[e.to] };
        if (e.style) ne.style = JSON.parse(JSON.stringify(e.style));
        g.edges.push(ne);
      }
    }
    renumberBook(this.currentBook());
    return newNodes;
  }

  private persistClipboard(): void {
    if (this.sandbox) return;
    const storage = clipboardStorage();
    if (!storage) return;
    try {
      storage.setItem(CLIPBOARD_KEY, JSON.stringify(this.clipboard));
    } catch {
      // ignore
    }
  }

  private loadClipboard(): void {
    const storage = clipboardStorage();
    if (!storage) return;
    try {
      const raw = storage.getItem(CLIPBOARD_KEY) || storage.getItem("plot_blueprint_clip_v15");
      if (raw) this.clipboard = JSON.parse(raw) as Graph;
    } catch {
      // ignore
    }
  }
}
