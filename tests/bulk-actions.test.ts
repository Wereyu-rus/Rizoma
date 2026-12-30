// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyLibrary } from "../src/domain/library";
import type { Book, Library } from "../src/domain/types";
import type { IStorageAdapter } from "../src/storage/IStorageAdapter";
import { Store } from "../src/state/store";
import type { AppEvent } from "../src/state/events";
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

function makeLibrary(): Library {
  const book: Book = {
    id: "b1",
    name: "Test",
    status: "progress",
    nextNum: 4,
    pinnedEmojis: [],
    root: {
      nodes: {
        a: { id: "a", num: 1, text: "A", x: 100, y: 100, w: 240, h: 120, customSize: true },
        b: { id: "b", num: 2, text: "B", x: 400, y: 100, w: 240, h: 120, customSize: true },
        c: { id: "c", num: 3, text: "C", x: 700, y: 100, w: 240, h: 120, customSize: true },
      },
      edges: [],
    },
  };
  return { ...createEmptyLibrary(), currentBookId: "b1", books: { b1: book } };
}

function fakeAdapter(template: Library): IStorageAdapter & { lastSaved: Library | null } {
  const fresh = (): Library => JSON.parse(JSON.stringify(template)) as Library;
  return {
    lastSaved: null,
    init: async () => {},
    loadLibrary: async () => fresh(),
    reload: async () => fresh(),
    saveLibrary: async (lib: Library) => {
      this.lastSaved = JSON.parse(JSON.stringify(lib)) as Library;
    },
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

describe("Store: массовые setNodes*", () => {
  let store: Store;
  let events: AppEvent[];

  beforeEach(async () => {
    vi.stubGlobal("window", {
      localStorage: {
        getItem: () => null,
        setItem: () => {},
        removeItem: () => {},
      },
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
    });
    store = new Store();
    await store.init(fakeAdapter(makeLibrary()));
    events = [];
    store.events.subscribe((ev) => events.push(ev));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllTimers();
  });

  it("цвет, метка и замок ставятся на 3 блока одним Undo и пропускают несуществующие id", () => {
    expect(store.setNodesColor(["a", "b", "c", "missing"], "red")).toBe(3);
    expect(store.currentGraph().nodes.a.color).toBe("red");
    expect(store.currentGraph().nodes.b.color).toBe("red");
    expect(store.currentGraph().nodes.c.color).toBe("red");
    expect(events.filter((e) => e.type === "nodeColored")).toHaveLength(3);
    expect(store.setNodesColor(["a", "b", "c"], "red")).toBe(0);
    store.undo();
    expect(store.currentGraph().nodes.a.color).toBeUndefined();
    expect(store.currentGraph().nodes.b.color).toBeUndefined();
    expect(store.currentGraph().nodes.c.color).toBeUndefined();

    events.length = 0;
    expect(store.setNodesIcon(["a", "b", "c", "missing"], "star")).toBe(3);
    expect(store.currentGraph().nodes.a.icon).toBe("star");
    expect(store.currentGraph().nodes.c.icon).toBe("star");
    expect(events.filter((e) => e.type === "nodeIconChanged")).toHaveLength(1);
    store.undo();
    expect(store.currentGraph().nodes.a.icon).toBeUndefined();
    expect(store.currentGraph().nodes.b.icon).toBeUndefined();
    expect(store.currentGraph().nodes.c.icon).toBeUndefined();

    expect(store.setNodesLocked(["a", "b", "c", "missing"], true)).toBe(3);
    expect(store.currentGraph().nodes.a.locked).toBe(true);
    expect(store.currentGraph().nodes.b.locked).toBe(true);
    expect(store.currentGraph().nodes.c.locked).toBe(true);
    expect(store.setNodesLocked(["a", "b", "c"], true)).toBe(0);
    store.undo();
    expect(store.currentGraph().nodes.a.locked).toBeUndefined();
    expect(store.currentGraph().nodes.b.locked).toBeUndefined();
    expect(store.currentGraph().nodes.c.locked).toBeUndefined();
    expect(store.setNodesColor(["missing"], "red")).toBe(0);
  });
});

describe("Массовые действия: #multiTools и справка", () => {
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
    app.viewport.applyView();
    app.canvas.render();
    app.store.isSelectMode = true;
    app.store.selected = null;
    app.store.selectedNodes.clear();
    for (const id of ["a", "b", "c"]) app.store.selectedNodes.add(id);
    app.canvas.syncSelectModeUi();
    app.canvas.applyMultiSelectionClasses();
    app.panels.updateMultiTools();
  });

  afterEach(() => {
    app.store.selectedNodes.clear();
    app.store.isSelectMode = false;
    app.canvas.syncSelectModeUi();
    vi.clearAllTimers();
  });

  afterAll(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("#multiTools содержит 6 цветов, иконку и замок и применяет их к выделению", () => {
    const multi = document.getElementById("multiTools") as HTMLElement;
    expect(multi.querySelectorAll(".color-dot")).toHaveLength(6);
    expect(document.getElementById("btnMultiIcon")).toBeTruthy();
    expect(document.getElementById("btnMultiLock")).toBeTruthy();
    expect(document.getElementById("blockTools")!.querySelectorAll(".color-dot")).toHaveLength(6);

    const red = multi.querySelector('.color-dot[data-color="red"]') as HTMLElement;
    red.click();
    expect(Object.values(app.store.currentGraph().nodes).map((n) => n.color)).toEqual([
      "red",
      "red",
      "red",
    ]);
    expect(app.store.selectedNodes.size).toBe(3);
    expect(multi.classList.contains("visible")).toBe(true);
    red.click();
    expect(Object.values(app.store.currentGraph().nodes).map((n) => n.color)).toEqual([
      null,
      null,
      null,
    ]);
    expect(app.store.selectedNodes.size).toBe(3);

    const lockBtn = document.getElementById("btnMultiLock") as HTMLElement;
    lockBtn.click();
    expect(Object.values(app.store.currentGraph().nodes).every((n) => n.locked === true)).toBe(true);
    expect(app.store.selectedNodes.size).toBe(3);
    expect(lockBtn.classList.contains("active")).toBe(true);
    lockBtn.click();
    expect(Object.values(app.store.currentGraph().nodes).every((n) => !n.locked)).toBe(true);
    expect(app.store.selectedNodes.size).toBe(3);

    (document.getElementById("btnMultiIcon") as HTMLElement).click();
    const picker = document.getElementById("iconPicker") as HTMLElement;
    expect(picker.classList.contains("visible")).toBe(true);
    (picker.querySelector("#iconGrid .icon-opt") as HTMLElement).click();
    expect(Object.values(app.store.currentGraph().nodes).every((n) => !!n.icon)).toBe(true);
    expect(app.store.selectedNodes.size).toBe(3);
    expect(picker.classList.contains("visible")).toBe(false);

    (document.getElementById("btnMultiIcon") as HTMLElement).click();
    (document.getElementById("customEmojiInput") as HTMLInputElement).value = "🔥";
    (document.getElementById("customEmojiApply") as HTMLElement).click();
    expect(Object.values(app.store.currentGraph().nodes).every((n) => n.icon === "🔥")).toBe(true);
    expect(app.store.selectedNodes.size).toBe(3);
    (document.getElementById("btnMultiIcon") as HTMLElement).click();
    (document.getElementById("iconClearBtn") as HTMLElement).click();
    expect(Object.values(app.store.currentGraph().nodes).every((n) => !n.icon)).toBe(true);
  });

  it("одиночный режим ведёт себя как раньше", () => {
    app.store.isSelectMode = false;
    app.store.selectedNodes.clear();
    app.canvas.syncSelectModeUi();
    app.canvas.applyMultiSelectionClasses();
    app.panels.updateMultiTools();
    app.canvas.selectNode("a");
    const green = document
      .getElementById("blockTools")!
      .querySelector('.color-dot[data-color="green"]') as HTMLElement;
    green.click();
    expect(app.store.currentGraph().nodes.a.color).toBe("green");
    expect(app.store.currentGraph().nodes.b.color).toBeUndefined();
    expect(app.store.selected).toBe("a");
    green.click();
    expect(app.store.currentGraph().nodes.a.color).toBeNull();
  });

  it("подсказки справки RU/EN описывают фиксацию и массовые действия", async () => {
    const { setLocale, t } = await import("../src/i18n");
    setLocale("ru", { persist: false });
    expect(t("help.basics.blocks.6.badge")).toBe("🔒");
    expect(t("help.basics.blocks.6.text")).toContain("синяя рамка");
    expect(t("help.nav.archive.4.text")).toContain("цвет");
    expect(t("toolbar.lock")).toContain("Зафиксировать");
    setLocale("en", { persist: false });
    expect(t("help.basics.blocks.6.text")).toContain("blue frame");
    expect(t("help.nav.archive.4.text")).toContain("color");
    setLocale("ru", { persist: false });
  });
});
