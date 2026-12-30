// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyLibrary } from "../src/domain/library";
import { cloneGraphFragment } from "../src/domain/graph";
import { normalizeLibrary } from "../src/storage/libraryNormalize";
import { applyBookImport } from "../src/storage/bookIO";
import { BrowserStorageAdapter, type StorageLike } from "../src/storage/BrowserStorageAdapter";
import type { Book, Graph, Library, Node } from "../src/domain/types";
import type { IStorageAdapter } from "../src/storage/IStorageAdapter";
import { Store } from "../src/state/store";
import { App } from "../src/ui/app";

const tauriMocks = vi.hoisted(() => ({
  isTauri: vi.fn(() => false),
  invoke: vi.fn(async () => undefined),
  listen: vi.fn(async () => () => {}),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: tauriMocks.invoke,
  isTauri: tauriMocks.isTauri,
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: tauriMocks.listen,
}));

class MemoryStorage implements StorageLike {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) as string) : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

function node(id: string, num: number, over: Partial<Node> = {}): Node {
  return {
    id,
    num,
    text: id,
    x: 100,
    y: 100,
    w: 240,
    h: 120,
    customSize: true,
    ...over,
  };
}

function makeLibrary(): Library {
  const book: Book = {
    id: "b1",
    name: "Test",
    status: "progress",
    nextNum: 3,
    pinnedEmojis: [],
    root: {
      nodes: {
        lock: node("lock", 1, {
          text: "Locked",
          x: 100,
          y: 100,
          locked: true,
          color: "blue",
          icon: "🔒",
        }),
        free: node("free", 2, { text: "Free", x: 400, y: 100 }),
      },
      edges: [],
    },
  };
  return { ...createEmptyLibrary(), currentBookId: "b1", books: { b1: book } };
}

function fakeAdapter(template: Library): IStorageAdapter {
  const fresh = (): Library => JSON.parse(JSON.stringify(template)) as Library;
  return {
    init: async () => {},
    loadLibrary: async () => fresh(),
    reload: async () => fresh(),
    saveLibrary: async () => {},
    saveNode: async () => {},
    deleteNode: async () => {},
    search: async () => [],
    exportBook: async () => "",
    importBook: async (): Promise<Book> => {
      throw new Error("не используется");
    },
  };
}

function installPolyfills(): void {
  const w = window as unknown as Record<string, unknown>;
  if (typeof w.matchMedia !== "function") {
    w.matchMedia = (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    });
  }
  if (typeof w.PointerEvent !== "function") {
    class PointerEventPolyfill extends MouseEvent {
      readonly pointerId: number;
      readonly pointerType: string;
      readonly isPrimary: boolean;
      constructor(type: string, init: PointerEventInit = {}) {
        super(type, init);
        this.pointerId = init.pointerId ?? 1;
        this.pointerType = init.pointerType ?? "mouse";
        this.isPrimary = init.isPrimary ?? true;
      }
    }
    w.PointerEvent = PointerEventPolyfill;
    (globalThis as unknown as Record<string, unknown>).PointerEvent = PointerEventPolyfill;
  }
  const ep = Element.prototype as unknown as Record<string, unknown>;
  if (typeof ep.setPointerCapture !== "function") ep.setPointerCapture = () => {};
  if (typeof ep.releasePointerCapture !== "function") ep.releasePointerCapture = () => {};
  if (typeof ep.hasPointerCapture !== "function") ep.hasPointerCapture = () => false;
  if (typeof ep.scrollIntoView !== "function") ep.scrollIntoView = () => {};
  const hp = HTMLElement.prototype as unknown as Record<string, unknown>;
  if (typeof hp.scrollTo !== "function") hp.scrollTo = () => {};
  if (!w.visualViewport) {
    w.visualViewport = {
      width: 1280,
      height: 800,
      scale: 1,
      offsetLeft: 0,
      offsetTop: 0,
      pageLeft: 0,
      pageTop: 0,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
  }
  if (typeof w.ResizeObserver !== "function") {
    class ResizeObserverPolyfill {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
    w.ResizeObserver = ResizeObserverPolyfill;
    (globalThis as unknown as Record<string, unknown>).ResizeObserver = ResizeObserverPolyfill;
  }
  if (typeof document.elementFromPoint !== "function") {
    Object.defineProperty(document, "elementFromPoint", {
      configurable: true,
      writable: true,
      value: () => null,
    });
  }
  try {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
  } catch {
    // ignore
  }
  Object.defineProperty(window, "requestAnimationFrame", {
    configurable: true,
    writable: true,
    value: (cb: FrameRequestCallback) =>
      globalThis.setTimeout(() => cb(performance.now()), 16) as unknown as number,
  });
  Object.defineProperty(window, "cancelAnimationFrame", {
    configurable: true,
    writable: true,
    value: (id: number) => globalThis.clearTimeout(id),
  });
}

function injectDom(): void {
  const html = readFileSync(join(process.cwd(), "index.html"), "utf8");
  const head = /<head>([\s\S]*?)<\/head>/.exec(html)?.[1] ?? "";
  const body = /<body>([\s\S]*?)<\/body>/.exec(html)?.[1] ?? "";
  document.head.innerHTML = head;
  document.body.innerHTML = body.replace(
    /<script[^>]*src="\/src\/main\.ts"[^>]*>\s*<\/script>/g,
    "",
  );
}

function pointerEvent(type: string, init: PointerEventInit = {}): PointerEvent {
  return new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    button: 0,
    pointerId: 1,
    pointerType: "mouse",
    isPrimary: true,
    clientX: 0,
    clientY: 0,
    ...init,
  });
}

describe("Фиксация блоков: данные, сохранение и копирование", () => {
  it("locked переживает сохранение и импорт, а locked:\"yes\" нормализуется", async () => {
    const storage = new MemoryStorage();
    const adapter = new BrowserStorageAdapter(storage);
    const lib = makeLibrary();
    lib.books.b1.root.nodes.lock.locked = true;
    await adapter.saveLibrary(lib);
    const loaded = await adapter.loadLibrary();
    expect(loaded.books.b1.root.nodes.lock.locked).toBe(true);
    expect("locked" in loaded.books.b1.root.nodes.free).toBe(false);

    const raw = makeLibrary();
    (raw.books.b1.root.nodes.free as unknown as Record<string, unknown>).locked = "yes";
    const normalized = normalizeLibrary(raw);
    expect("locked" in normalized.books.b1.root.nodes.free).toBe(false);
    expect(normalized.books.b1.root.nodes.lock.locked).toBe(true);

    const empty = createEmptyLibrary();
    const payload = {
      format: "plot-blueprint-book",
      name: "Import",
      root: {
        nodes: { x: node("x", 1, { locked: true }) },
        edges: [],
      },
    };
    const imported = applyBookImport(empty, JSON.stringify(payload));
    const importedNode = Object.values(imported.book.root.nodes)[0];
    expect(importedNode.locked).toBe(true);
  });

  it("замок переживает Undo/Redo и moveNodes пропускает зафиксированные", async () => {
    vi.stubGlobal("window", {
      localStorage: {
        getItem: () => null,
        setItem: () => {},
        removeItem: () => {},
      },
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
    });
    const store = new Store();
    await store.init(fakeAdapter(makeLibrary()));
    const g = store.currentGraph();
    store.moveNodes(
      new Map([
        ["lock", { x: 100, y: 100 }],
        ["free", { x: 400, y: 100 }],
      ]),
      30,
      20,
    );
    expect(g.nodes.lock.x).toBe(100);
    expect(g.nodes.lock.y).toBe(100);
    expect(g.nodes.free.x).toBe(430);
    expect(g.nodes.free.y).toBe(120);

    expect(store.setNodesLocked(["free"], true)).toBe(1);
    expect(g.nodes.free.locked).toBe(true);
    expect(store.undo()).toBe(true);
    expect(store.currentGraph().nodes.free.locked).toBeUndefined();
    expect(store.currentGraph().nodes.lock.locked).toBe(true);
    expect(store.redo()).toBe(true);
    expect(store.currentGraph().nodes.free.locked).toBe(true);
    vi.unstubAllGlobals();
    vi.clearAllTimers();
  });

  it("копия, шаблон и архив снимают замок с верхнего уровня, но сохраняют вложенным", async () => {
    const graph: Graph = {
      nodes: {
        top: node("top", 1, {
          locked: true,
          child: {
            nodes: {
              mid: node("mid", 2, {
                locked: true,
                child: { nodes: { leaf: node("leaf", 3, { locked: true }) }, edges: [] },
              }),
              midFree: node("midFree", 4),
            },
            edges: [],
          },
        }),
      },
      edges: [],
    };
    const clone = cloneGraphFragment(graph, ["top"], () => 1);
    const clonedTop = Object.values(clone.nodes)[0];
    expect(clonedTop.locked).toBeUndefined();
    const mid = Object.values(clonedTop.child!.nodes).find((n) => n.text === "mid")!;
    expect(mid.locked).toBe(true);
    const leaf = Object.values(mid.child!.nodes)[0];
    expect(leaf.locked).toBe(true);
    const midFree = Object.values(clonedTop.child!.nodes).find((n) => n.text === "midFree")!;
    expect(midFree.locked).toBeUndefined();

    vi.stubGlobal("window", {
      localStorage: {
        getItem: () => null,
        setItem: () => {},
        removeItem: () => {},
      },
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
    });
    const lib = createEmptyLibrary();
    const book: Book = {
      id: "b1",
      name: "Test",
      status: "progress",
      nextNum: 5,
      pinnedEmojis: [],
      root: JSON.parse(JSON.stringify(graph)) as Graph,
    };
    lib.books.b1 = book;
    lib.currentBookId = "b1";
    const store = new Store();
    await store.init(fakeAdapter(lib));
    store.selected = "top";
    store.copySelection();
    expect(store.clipboard?.nodes[Object.keys(store.clipboard!.nodes)[0]].locked).toBeUndefined();
    const tpl = store.saveSelectionAsTemplate("T");
    expect(Object.values(tpl!.fragment.nodes)[0].locked).toBeUndefined();
    store.archiveSelection();
    const archived = store.library.archive[0];
    expect(Object.values(archived.fragment.nodes)[0].locked).toBeUndefined();
    vi.unstubAllGlobals();
    vi.clearAllTimers();
  });
});

describe("Фиксация блоков: UI и жесты", () => {
  let app!: App;

  beforeAll(async () => {
    injectDom();
    installPolyfills();
    window.localStorage.clear();
    window.localStorage.setItem("rizoma_onboarding_done", "1");
    app = new App();
    await app.init(fakeAdapter(makeLibrary()));
    await Promise.resolve();
  });

  beforeEach(async () => {
    await app.store.reloadFromDisk();
    app.store.view = { x: 120, y: 120, z: 1 };
    app.viewport.applyView();
    app.canvas.render();
    app.store.selectedNodes.clear();
    app.store.isSelectMode = false;
  });

  afterEach(() => {
    vi.clearAllTimers();
  });

  afterAll(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const nodeEl = (id: string): HTMLElement =>
    app.canvas.elMap[id] as HTMLElement;

  it("рисует замок отдельными элементами и не трогает data-color/выделение", () => {
    const elNode = nodeEl("lock");
    expect(elNode.classList.contains("locked")).toBe(true);
    expect(elNode.dataset.color).toBe("blue");
    const iconBadge = elNode.querySelector(".icon-badge") as HTMLElement;
    expect(iconBadge.textContent).toBe("🔒");
    const lockBadge = elNode.querySelector(".lock-badge") as HTMLElement;
    expect(lockBadge).toBeTruthy();
    expect(lockBadge.getAttribute("aria-label")).toBeTruthy();
    expect(lockBadge.querySelector("svg")).toBeTruthy();
    expect(lockBadge.textContent).not.toContain("🔒");

    app.canvas.selectNode("lock");
    expect(elNode.classList.contains("sel")).toBe(true);
    expect(elNode.classList.contains("locked")).toBe(true);
    expect(elNode.dataset.color).toBe("blue");

    const css = readFileSync(
      join(process.cwd(), "src", "ui", "styles", "nodes.css"),
      "utf8",
    );
    const frame = css.match(/\.node\.locked::before\s*\{([\s\S]*?)\}/)?.[1] ?? "";
    expect(frame).toContain("inset:-7px");
    expect(frame).toContain("border:2px solid #2f7bff");
    expect(frame).toContain("border-radius:0");
    expect(frame).toContain("pointer-events:none");
    expect(frame).not.toContain("border-color");
    expect(frame).not.toContain("outline");
    expect(css).toMatch(/\.node\.locked\s+\.resize-handle\s*\{[^}]*display\s*:\s*none/);
    expect(css).toMatch(/\.node\.locked\s+\.grip\s*\{[^}]*cursor\s*:\s*default/);
  });

  it("перетаскивание за полоску двигает холст, а тап открывает панель", () => {
    const elNode = nodeEl("lock");
    const grip = elNode.querySelector(".grip") as HTMLElement;
    const beforeView = { ...app.store.view };
    grip.dispatchEvent(pointerEvent("pointerdown", { pointerId: 1, clientX: 10, clientY: 10 }));
    grip.dispatchEvent(pointerEvent("pointermove", { pointerId: 1, clientX: 60, clientY: 30 }));
    grip.dispatchEvent(pointerEvent("pointerup", { pointerId: 1, clientX: 60, clientY: 30 }));
    expect(app.store.view).toEqual({
      x: beforeView.x + 50,
      y: beforeView.y + 20,
      z: beforeView.z,
    });
    const lockedNode = app.store.currentGraph().nodes.lock;
    expect(lockedNode.x).toBe(100);
    expect(lockedNode.y).toBe(100);
    expect(app.store.selected).toBe("lock");
    expect(document.getElementById("blockTools")!.classList.contains("visible")).toBe(true);
    expect(document.getElementById("btnLock")!.classList.contains("active")).toBe(true);
  });

  it("ручной размер зафиксированного блока не меняется, pinch продолжает работать", () => {
    const elNode = nodeEl("lock");
    const handle = elNode.querySelector(".resize-handle") as HTMLElement;
    const before = { w: app.store.currentGraph().nodes.lock.w, h: app.store.currentGraph().nodes.lock.h };
    handle.dispatchEvent(pointerEvent("pointerdown", { pointerId: 3, clientX: 100, clientY: 100 }));
    handle.dispatchEvent(pointerEvent("pointermove", { pointerId: 3, clientX: 200, clientY: 180 }));
    handle.dispatchEvent(pointerEvent("pointerup", { pointerId: 3, clientX: 200, clientY: 180 }));
    const after = app.store.currentGraph().nodes.lock;
    expect(after.w).toBe(before.w);
    expect(after.h).toBe(before.h);

    const vp = document.getElementById("viewport") as HTMLElement;
    const z0 = app.store.view.z;
    vp.dispatchEvent(
      pointerEvent("pointerdown", {
        pointerId: 11,
        pointerType: "touch",
        clientX: 100,
        clientY: 100,
      }),
    );
    vp.dispatchEvent(
      pointerEvent("pointerdown", {
        pointerId: 12,
        pointerType: "touch",
        clientX: 200,
        clientY: 100,
      }),
    );
    vp.dispatchEvent(
      pointerEvent("pointermove", {
        pointerId: 11,
        pointerType: "touch",
        clientX: 50,
        clientY: 100,
      }),
    );
    expect(app.store.view.z).toBeGreaterThan(z0);
    vp.dispatchEvent(pointerEvent("pointerup", { pointerId: 11, pointerType: "touch" }));
    vp.dispatchEvent(pointerEvent("pointerup", { pointerId: 12, pointerType: "touch" }));
  });

  it("#btnLock переключает замок выбранного блока", () => {
    app.canvas.selectNode("free");
    const btn = document.getElementById("btnLock") as HTMLElement;
    expect(btn.classList.contains("active")).toBe(false);
    btn.click();
    expect(app.store.currentGraph().nodes.free.locked).toBe(true);
    expect(nodeEl("free").classList.contains("locked")).toBe(true);
    expect(btn.classList.contains("active")).toBe(true);
    btn.click();
    expect(app.store.currentGraph().nodes.free.locked).toBeUndefined();
    expect(nodeEl("free").classList.contains("locked")).toBe(false);
    expect(btn.classList.contains("active")).toBe(false);
  });
});
