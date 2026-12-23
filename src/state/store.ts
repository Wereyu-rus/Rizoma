import { createEmptyLibrary } from "../domain/library";
import { createNode as createNodeInGraph, newGraph, resolveGraphByPath, viewOrDefault } from "../domain/graph";
import { recordEdit as recordEditHistory } from "../domain/history";
import type { Book, Edge, Graph, Library, Node, ViewState } from "../domain/types";
import type { IStorageAdapter } from "../storage/IStorageAdapter";

/**
 * Единый источник состояния приложения (аналог глобального состояния v1.9.4).
 * Хранит библиотеку, путь, вьюпорт и транзиентное UI-состояние; пишет через IStorageAdapter.
 */
export class Store {
  private adapter: IStorageAdapter | null = null;
  private saveTimer: number | null = null;

  library: Library = createEmptyLibrary();
  path: string[] = [];
  view: ViewState = { x: 120, y: 120, z: 1 };
  clipboard: Graph | null = null;
  selected: string | null = null;
  selectedEdge: Edge | null = null;
  selectedNodes: Set<string> = new Set();
  isSelectMode = false;
  activeEmojiFilter: string | null = null;

  async init(adapter: IStorageAdapter): Promise<void> {
    this.adapter = adapter;
    await adapter.init();
    this.library = await adapter.loadLibrary();
    this.path = Array.isArray(this.library.currentPath) ? this.library.currentPath.slice() : [];
    const root = this.currentBook()?.root;
    this.view = viewOrDefault(root ? root.view : undefined);
  }

  currentBook(): Book | null {
    return this.library.books[this.library.currentBookId ?? ""] ?? null;
  }

  currentGraph(): Graph {
    return resolveGraphByPath(this.currentBook(), this.path);
  }

  navigateTo(path: string[]): void {
    this.saveView();
    this.path = path.slice();
    const g = this.currentGraph();
    this.view = viewOrDefault(g.view);
    this.scheduleSave();
  }

  enterNode(nodeId: string): void {
    const g = this.currentGraph();
    const node = g.nodes[nodeId];
    if (!node) return;
    if (!node.child) node.child = newGraph();
    this.navigateTo(this.path.concat([nodeId]));
  }

  createNode(x: number, y: number, type?: "page"): Node {
    const book = this.currentBook();
    if (!book) throw new Error("Нет активного раздела");
    const g = this.currentGraph();
    const node = createNodeInGraph(g, book, x, y, type);
    this.scheduleSave();
    return node;
  }

  recordEdit(node: Node): void {
    const book = this.currentBook();
    if (!book) return;
    recordEditHistory(this.library, book, this.path, node);
    this.scheduleSave();
  }

  saveView(): void {
    const g = this.currentGraph();
    g.view = { x: this.view.x, y: this.view.y, z: this.view.z };
  }

  saveNow(): void {
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.doSave();
  }

  scheduleSave(): void {
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      this.doSave();
    }, 400);
  }

  private doSave(): void {
    if (!this.adapter) return;
    this.library.currentPath = this.path.slice();
    void this.adapter.saveLibrary(this.library);
  }
}
