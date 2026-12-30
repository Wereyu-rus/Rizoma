// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyLibrary } from "../src/domain/library";
import type { Book, Library, Node, SceneVersion } from "../src/domain/types";
import type { IStorageAdapter } from "../src/storage/IStorageAdapter";
import { App } from "../src/ui/app";
import { findNodeInBook } from "../src/domain/graph";
import type { ProAccessProvider } from "../src/pro/access";
import { openFindReplacePanel } from "../src/pro/findReplacePanel";
import { openScenePanel } from "../src/pro/scenePanel";
import { openWikiPanel } from "../src/pro/wikiPanel";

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

function node(id: string, num: number, text: string, extra: Partial<Node> = {}): Node {
  return { id, num, text, x: num * 300, y: 50, w: 240, h: 56, ...extra };
}

function makeLibrary(): Library {
  const version: SceneVersion = {
    id: "vseed",
    name: "Старый",
    createdAt: 1000,
    scope: "node",
    words: 3,
    nodes: 1,
    preview: "Старый кот",
    snapshot: node("n1", 1, "Старый кот", { type: "page" }),
  };
  const book: Book = {
    id: "b1",
    name: "Книга",
    status: "progress",
    nextNum: 10,
    pinnedEmojis: [],
    root: {
      nodes: {
        n1: node("n1", 1, "Кот и кот", {
          type: "page",
          pageTitle: "Заметка",
          sceneVersions: [version],
        }),
        n2: node("n2", 2, "Второй кот"),
        n3: node("n3", 3, "Упоминание кота", {
          termMarks: [
            {
              term: "Кот",
              targetBookId: "b1",
              targetPath: [],
              targetNodeId: "nMissing",
            },
          ],
        }),
      },
      edges: [],
    },
  };
  return { ...createEmptyLibrary(), currentBookId: "b1", books: { b1: book } };
}

class RecordingAdapter implements IStorageAdapter {
  saves: string[] = [];
  private readonly template: Library;

  constructor(template: Library) {
    this.template = template;
  }

  private fresh(): Library {
    return JSON.parse(JSON.stringify(this.template)) as Library;
  }

  async init(): Promise<void> {}
  async loadLibrary(): Promise<Library> {
    return this.fresh();
  }
  async reload(): Promise<Library> {
    return this.fresh();
  }
  async saveLibrary(lib: Library): Promise<void> {
    this.saves.push(JSON.stringify(lib));
  }
  async saveNode(): Promise<void> {}
  async deleteNode(): Promise<void> {}
  async search() {
    return [];
  }
  async exportBook(): Promise<string> {
    return "";
  }
  async importBook(): Promise<Book> {
    throw new Error("не используется");
  }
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

function aliasWindowTimer(
  name: "setTimeout" | "clearTimeout" | "setInterval" | "clearInterval",
): void {
  const g = globalThis as unknown as Record<string, unknown>;
  try {
    Object.defineProperty(window, name, {
      value: g[name],
      writable: true,
      configurable: true,
    });
  } catch {
    (window as unknown as Record<string, unknown>)[name] = g[name];
  }
}

const flush = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};

const advance = async (ms: number): Promise<void> => {
  await flush();
  vi.advanceTimersByTime(ms);
  await flush();
};

function makeAccess(initiallyActive: boolean): {
  access: ProAccessProvider;
  setActive(value: boolean): void;
} {
  let active = initiallyActive;
  const access: ProAccessProvider = {
    init: async () => {},
    isProActive: () => active,
    getProStatus: () =>
      active ? { active: true, source: "offline_key" } : { active: false, source: "none" },
    activateKey: async () => false,
    activateTrial: async () => "failed",
    getTrialState: () => "used",
    touch: async () => {},
    subscribe: () => () => {},
  };
  return {
    access,
    setActive: (value: boolean) => {
      active = value;
    },
  };
}

function setInput(id: string, value: string): void {
  const input = document.getElementById(id) as HTMLInputElement;
  expect(input, id).toBeTruthy();
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

const modalContent = (): HTMLElement => document.getElementById("modalContent") as HTMLElement;

describe("Панели Pro-инструментов (DOM)", () => {
  let app!: App;
  let adapter: RecordingAdapter;

  beforeAll(async () => {
    vi.useFakeTimers();
    aliasWindowTimer("setTimeout");
    aliasWindowTimer("clearTimeout");
    aliasWindowTimer("setInterval");
    aliasWindowTimer("clearInterval");

    injectDom();
    installPolyfills();
    window.localStorage.clear();
    window.localStorage.setItem("rizoma_locale", "ru");
    window.localStorage.setItem("rizoma_onboarding_done", "1");

    adapter = new RecordingAdapter(makeLibrary());
    app = new App();
    await app.init(adapter);
    await flush();
  });

  beforeEach(async () => {
    if (app.modals.isOpen()) app.modals.closeModal();
    if (app.page.isVisible()) app.page.closePageMode();
    await app.store.reloadFromDisk();
    app.viewport.applyView();
    app.canvas.render();
    adapter.saves = [];
    vi.clearAllTimers();
  });

  afterEach(() => {
    if (app.modals.isOpen()) app.modals.closeModal();
    if (app.page.isVisible()) app.page.closePageMode();
    vi.clearAllTimers();
  });

  afterAll(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function deps(access: ProAccessProvider, openUnlock: () => void) {
    return { app, access, openUnlock };
  }

  it("без Pro три панели показывают замок и вызывают openUnlock", () => {
    const { access } = makeAccess(false);
    const openUnlock = vi.fn();

    openWikiPanel(deps(access, openUnlock));
    expect(modalContent().querySelector('[data-act="unlock"]')).toBeTruthy();
    expect(modalContent().querySelector('[data-act="wiki-create"]')).toBeNull();
    (modalContent().querySelector('[data-act="unlock"]') as HTMLElement).click();
    expect(openUnlock).toHaveBeenCalledTimes(1);
    expect(app.modals.isOpen()).toBe(false);

    openFindReplacePanel(deps(access, openUnlock));
    expect(modalContent().querySelector('[data-act="unlock"]')).toBeTruthy();
    expect(document.getElementById("frApply")).toBeNull();
    (modalContent().querySelector('[data-act="unlock"]') as HTMLElement).click();
    expect(openUnlock).toHaveBeenCalledTimes(2);

    app.store.selected = "n1";
    openScenePanel(deps(access, openUnlock));
    expect(modalContent().querySelector('[data-act="unlock"]')).toBeTruthy();
    expect(modalContent().querySelector('[data-act="scene-restore"]')).toBeNull();
    expect(document.getElementById("sceneSave")).toBeNull();
    (modalContent().querySelector('[data-act="unlock"]') as HTMLElement).click();
    expect(openUnlock).toHaveBeenCalledTimes(3);
  });

  it("истёкший Pro при открытой панели не меняет библиотеку и показывает замок", async () => {
    const { access, setActive } = makeAccess(true);
    const openUnlock = vi.fn();

    openFindReplacePanel(deps(access, openUnlock));
    setInput("frQuery", "кот");
    setInput("frReplacement", "пёс");
    await advance(250);
    const applyBtn = document.getElementById("frApply") as HTMLButtonElement;
    expect(applyBtn.disabled).toBe(false);
    setActive(false);
    applyBtn.click();
    await flush();
    expect(modalContent().querySelector('[data-act="unlock"]')).toBeTruthy();
    expect(document.getElementById("frApply")).toBeNull();
    expect(app.store.currentGraph().nodes.n1.text).toBe("Кот и кот");

    app.modals.closeModal();
    app.store.selected = "n1";
    setActive(true);
    openScenePanel(deps(access, openUnlock));
    setActive(false);
    (modalContent().querySelector('[data-act="scene-restore"]') as HTMLElement).click();
    await flush();
    expect(modalContent().querySelector('[data-act="unlock"]')).toBeTruthy();
    expect(app.store.currentGraph().nodes.n1.text).toBe("Кот и кот");

    app.modals.closeModal();
    setActive(true);
    openWikiPanel(deps(access, openUnlock));
    const termBtn = modalContent().querySelector('[data-wiki-term="кот"]') as HTMLElement;
    expect(termBtn).toBeTruthy();
    termBtn.click();
    await flush();
    const createBtn = modalContent().querySelector('[data-act="wiki-create"]') as HTMLElement;
    expect(createBtn).toBeTruthy();
    const beforeCount = Object.keys(app.store.currentGraph().nodes).length;
    setActive(false);
    createBtn.click();
    await flush();
    expect(modalContent().querySelector('[data-act="unlock"]')).toBeTruthy();
    expect(Object.keys(app.store.currentGraph().nodes).length).toBe(beforeCount);
  });

  it("замена через DOM закрывает окно, а #btnUndo.click() возвращает текст", async () => {
    const { access } = makeAccess(true);
    openFindReplacePanel(deps(access, vi.fn()));
    setInput("frQuery", "кот");
    setInput("frReplacement", "пёс");
    await advance(250);
    const applyBtn = document.getElementById("frApply") as HTMLButtonElement;
    expect(applyBtn.disabled).toBe(false);
    applyBtn.click();
    await flush();
    expect(app.modals.isOpen()).toBe(false);
    expect(app.store.currentGraph().nodes.n1.text).toBe("пёс и пёс");
    expect(app.store.currentGraph().nodes.n2.text).toBe("Второй пёс");

    (document.getElementById("btnUndo") as HTMLButtonElement).click();
    await flush();
    expect(app.store.currentGraph().nodes.n1.text).toBe("Кот и кот");
    expect(app.store.currentGraph().nodes.n2.text).toBe("Второй кот");
  });

  it("при открытой заметке замена обновляет #pageEditor, closePageMode() не возвращает старый текст", async () => {
    const { access } = makeAccess(true);
    const note = app.store.currentGraph().nodes.n1;
    app.page.openPageMode(note);
    const editor = document.getElementById("pageEditor") as HTMLElement;
    expect(editor.textContent).toContain("Кот и кот");

    openFindReplacePanel(deps(access, vi.fn()));
    setInput("frQuery", "кот");
    setInput("frReplacement", "пёс");
    await advance(250);
    (document.getElementById("frApply") as HTMLButtonElement).click();
    await flush();
    expect(editor.textContent).toContain("пёс и пёс");
    expect(editor.textContent).not.toContain("Кот");

    app.page.closePageMode();
    const saved = findNodeInBook(app.store.currentBook(), "n1");
    expect(saved?.node.text).toBe("пёс и пёс");
  });

  it("ввод в #frQuery не пересоздаёт поле", async () => {
    const { access } = makeAccess(true);
    openFindReplacePanel(deps(access, vi.fn()));
    const field = document.getElementById("frQuery") as HTMLInputElement;
    expect(field).toBeTruthy();
    field.value = "кот";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    await advance(250);
    expect(document.getElementById("frQuery")).toBe(field);
    expect(document.getElementById("frResults")?.textContent).toContain("§1");
  });

  it("после закрытия content.oninput === null", () => {
    const { access } = makeAccess(true);
    openFindReplacePanel(deps(access, vi.fn()));
    const content = modalContent();
    expect(typeof content.oninput).toBe("function");
    expect(typeof content.onkeydown).toBe("function");
    app.modals.closeModal();
    expect(content.oninput).toBeNull();
    expect(content.onkeydown).toBeNull();
  });
});
