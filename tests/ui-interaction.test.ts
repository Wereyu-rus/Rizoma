// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale, t } from "../src/i18n";
import type { Book, Library, Node } from "../src/domain/types";
import type { IStorageAdapter } from "../src/storage/IStorageAdapter";
import {
  NODE_MIN_WIDTH,
  minNodeHeight,
  nodeControlMetrics,
  textAreaHeightForNode,
} from "../src/ui/nodeLayout";
import { App } from "../src/ui/app";
import { menuExtensionsFor } from "../src/ui/extensions";

// ===== Моки Tauri: браузерный режим (isTauri -> false), invoke/listen не вызываются =====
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

// ===== In-memory библиотека: два узла + ребро, выровнены под рамку выделения =====
const NODE_A = { id: "a", num: 1, text: "Alpha", x: 50, y: 50, w: 240, h: 120, customSize: true };
const NODE_B = { id: "b", num: 2, text: "Beta", x: 400, y: 200, w: 240, h: 120, customSize: true };

function makeLibrary(): Library {
  const book: Book = {
    id: "b1",
    name: "Test",
    root: {
      nodes: {
        a: { ...NODE_A },
        b: { ...NODE_B },
      },
      edges: [{ from: "a", to: "b" }],
    },
    nextNum: 3,
    status: "progress",
    pinnedEmojis: [],
  };
  return {
    version: 194,
    currentBookId: "b1",
    books: { b1: book },
    archive: [],
    currentPath: [],
    recentBlocks: [
      { bookId: "b1", bookName: "Test", path: [], nodeId: "b", num: 2, preview: "Beta", ts: 1 },
    ],
    lastEdited: { bookId: "b1", path: [], nodeId: "a", num: 1 },
  };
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

// ===== Полифиллы отсутствующих в jsdom API (исходный код под тест не упрощается) =====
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

  if (typeof w.requestAnimationFrame !== "function") {
    w.requestAnimationFrame = (cb: FrameRequestCallback) =>
      globalThis.setTimeout(() => cb(performance.now()), 16) as unknown as number;
  }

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

  if (typeof w.confirm !== "function") w.confirm = () => true;
}

/** Загрузить разметку index.html (без исполнения `/src/main.ts`) и подключить CSS для getComputedStyle. */
function injectDom(): void {
  const html = readFileSync(join(process.cwd(), "index.html"), "utf8");
  const head = /<head>([\s\S]*?)<\/head>/.exec(html)?.[1] ?? "";
  const body = /<body>([\s\S]*?)<\/body>/.exec(html)?.[1] ?? "";
  document.head.innerHTML = head;
  document.body.innerHTML = body.replace(
    /<script[^>]*src="\/src\/main\.ts"[^>]*>\s*<\/script>/g,
    "",
  );

  const baseCss = readFileSync(join(process.cwd(), "src", "ui", "styles", "base.css"), "utf8");
  const nodesCss = readFileSync(join(process.cwd(), "src", "ui", "styles", "nodes.css"), "utf8");
  const style = document.createElement("style");
  style.setAttribute("data-test-css", "base+nodes");
  style.textContent = baseCss + "\n" + nodesCss;
  document.head.appendChild(style);
}

function aliasWindowTimer(name: "setTimeout" | "clearTimeout" | "setInterval" | "clearInterval"): void {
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

describe("UI-взаимодействие (реальный DOM index.html + App)", () => {
  let app!: App;
  let adapter: IStorageAdapter;

  beforeAll(async () => {
    vi.useFakeTimers();
    aliasWindowTimer("setTimeout");
    aliasWindowTimer("clearTimeout");
    aliasWindowTimer("setInterval");
    aliasWindowTimer("clearInterval");

    injectDom();
    installPolyfills();

    window.localStorage.setItem("rizoma_locale", "ru");
    window.localStorage.setItem("rizoma_onboarding_done", "1");
    window.localStorage.setItem("rizoma_template_chosen_v1", "1");
    window.localStorage.setItem("rizoma_onboarding_hidden_v1", "1");
    setLocale("ru");

    adapter = fakeAdapter(makeLibrary());
    app = new App();
    await app.init(adapter);
  });

  beforeEach(async () => {
    setLocale("ru");
    app.store.clipboard = null;
    await app.store.reloadFromDisk();
    app.viewport.applyView();
    app.canvas.render();

    const toastEl = document.getElementById("toast");
    if (toastEl) {
      toastEl.classList.remove("visible");
      toastEl.textContent = "";
    }
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });

  afterEach(() => {
    vi.clearAllTimers();
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  function nodeEl(id: string): HTMLElement {
    return app.canvas.elMap[id];
  }

  function textareaOf(id: string): HTMLTextAreaElement {
    return nodeEl(id).querySelector("textarea") as HTMLTextAreaElement;
  }

  describe("(a) ввод текста + Undo/Redo", () => {
    it("обновляет textarea/DOM, переключает состояние кнопок и откатывает текст", () => {
      const undoBtn = document.getElementById("btnUndo") as HTMLButtonElement;
      const redoBtn = document.getElementById("btnRedo") as HTMLButtonElement;
      expect(undoBtn.disabled).toBe(true);
      expect(redoBtn.disabled).toBe(true);

      const node = app.store.currentGraph().nodes.a;
      const ta = textareaOf("a");
      ta.dispatchEvent(pointerEvent("pointerdown", { clientX: 120, clientY: 120 }));
      expect(app.store.selected).toBe("a");
      expect(document.getElementById("blockTools")!.classList.contains("visible")).toBe(true);
      ta.focus();
      ta.value = node.text + " один";
      ta.dispatchEvent(new Event("input", { bubbles: true }));
      expect(undoBtn.disabled).toBe(false);

      // пауза > 600 мс (TEXT_COALESCE_MS) — ввод закрывает серию и даёт новый шаг
      vi.advanceTimersByTime(650);

      const ta2 = textareaOf("a");
      ta2.value = app.store.currentGraph().nodes.a.text + " два";
      ta2.dispatchEvent(new Event("input", { bubbles: true }));

      expect(textareaOf("a").value).toBe("Alpha один два");

      undoBtn.click();
      expect(textareaOf("a").value).toBe("Alpha один");
      expect(redoBtn.disabled).toBe(false);

      redoBtn.click();
      expect(textareaOf("a").value).toBe("Alpha один два");
      expect(undoBtn.disabled).toBe(false);
    });

    it("горячие клавиши Ctrl+Z / Ctrl+Shift+Z работают и глобально, и на textarea", () => {
      const ta = textareaOf("a");
      ta.focus();
      ta.value = "Alpha один";
      ta.dispatchEvent(new Event("input", { bubbles: true }));
      vi.advanceTimersByTime(650);
      ta.value = "Alpha один два";
      ta.dispatchEvent(new Event("input", { bubbles: true }));

      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true }),
      );
      expect(textareaOf("a").value).toBe("Alpha один");

      document.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "z",
          ctrlKey: true,
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
      expect(textareaOf("a").value).toBe("Alpha один два");

      // Ctrl+Z внутри .node textarea (project editor) тоже выполняет отмену
      const taNow = textareaOf("a");
      taNow.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "z",
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
      expect(textareaOf("a").value).toBe("Alpha один");
    });
  });

  describe("(b) перетаскивание и групповое выделение", () => {
    it("тащит узел за .grip одной записью в истории", () => {
      const g = app.store.currentGraph();
      const node = g.nodes.a;
      expect(app.store.canUndo()).toBe(false);

      const grip = nodeEl("a").querySelector(".grip") as HTMLElement;
      grip.dispatchEvent(pointerEvent("pointerdown", { clientX: 100, clientY: 100 }));
      grip.dispatchEvent(pointerEvent("pointermove", { clientX: 120, clientY: 110 }));
      grip.dispatchEvent(pointerEvent("pointermove", { clientX: 140, clientY: 125 }));
      grip.dispatchEvent(pointerEvent("pointermove", { clientX: 150, clientY: 130 }));
      grip.dispatchEvent(pointerEvent("pointerup", { clientX: 150, clientY: 130 }));

      expect(node.x).toBe(100);
      expect(node.y).toBe(80);
      expect(nodeEl("a").style.left).toBe("100px");
      expect(nodeEl("a").style.top).toBe("80px");

      expect(app.store.canUndo()).toBe(true);
      app.store.undo();
      const restored = app.store.currentGraph().nodes.a;
      expect(restored.x).toBe(50);
      expect(restored.y).toBe(50);
      expect(app.store.canUndo()).toBe(false);
      expect(app.store.canRedo()).toBe(true);

      expect(app.store.redo()).toBe(true);
      const redone = app.store.currentGraph().nodes.a;
      expect(redone.x).toBe(100);
      expect(redone.y).toBe(80);
      expect(app.store.canRedo()).toBe(false);
    });

    it("выделяет узлы рамкой и тащит группу одной записью в истории", () => {
      const viewport = document.getElementById("viewport") as HTMLElement;

      viewport.dispatchEvent(pointerEvent("pointerdown", { clientX: 170, clientY: 170, shiftKey: true }));
      viewport.dispatchEvent(pointerEvent("pointermove", { clientX: 760, clientY: 440, shiftKey: true }));
      viewport.dispatchEvent(pointerEvent("pointerup", { clientX: 760, clientY: 440, shiftKey: true }));

      expect(app.store.isSelectMode).toBe(true);
      expect(app.store.selectedNodes.has("a")).toBe(true);
      expect(app.store.selectedNodes.has("b")).toBe(true);
      expect(nodeEl("a").classList.contains("multi-sel")).toBe(true);
      expect(nodeEl("b").classList.contains("multi-sel")).toBe(true);
      expect(app.store.canUndo()).toBe(false);

      const g = app.store.currentGraph();
      const a = g.nodes.a;
      const b = g.nodes.b;

      const elA = nodeEl("a");
      elA.dispatchEvent(pointerEvent("pointerdown", { clientX: 200, clientY: 200 }));
      elA.dispatchEvent(pointerEvent("pointermove", { clientX: 230, clientY: 220 }));
      elA.dispatchEvent(pointerEvent("pointermove", { clientX: 260, clientY: 250 }));
      elA.dispatchEvent(pointerEvent("pointerup", { clientX: 260, clientY: 250 }));

      expect(a.x).toBe(110);
      expect(a.y).toBe(100);
      expect(b.x).toBe(460);
      expect(b.y).toBe(250);
      expect(nodeEl("a").style.left).toBe("110px");
      expect(nodeEl("b").style.left).toBe("460px");

      expect(app.store.canUndo()).toBe(true);
      app.store.undo();
      const ga = app.store.currentGraph().nodes.a;
      const gb = app.store.currentGraph().nodes.b;
      expect(ga.x).toBe(50);
      expect(ga.y).toBe(50);
      expect(gb.x).toBe(400);
      expect(gb.y).toBe(200);
      expect(app.store.canUndo()).toBe(false);

      expect(app.store.redo()).toBe(true);
      const ra = app.store.currentGraph().nodes.a;
      const rb = app.store.currentGraph().nodes.b;
      expect(ra.x).toBe(110);
      expect(ra.y).toBe(100);
      expect(rb.x).toBe(460);
      expect(rb.y).toBe(250);
    });
  });

  describe("(c) ресайз узла с клампом к минимумам", () => {
    it("клампит размеры к NODE_MIN_WIDTH / minNodeHeight и не даёт контенту переполниться", () => {
      const g = app.store.currentGraph();
      const node = g.nodes.a;
      const handle = nodeEl("a").querySelector(".resize-handle") as HTMLElement;
      const ta = textareaOf("a");

      handle.dispatchEvent(pointerEvent("pointerdown", { clientX: 500, clientY: 500 }));
      handle.dispatchEvent(pointerEvent("pointermove", { clientX: 200, clientY: 200 }));
      handle.dispatchEvent(pointerEvent("pointerup", { clientX: 200, clientY: 200 }));

      const minH = minNodeHeight(false);
      expect(node.w).toBe(NODE_MIN_WIDTH);
      expect(node.h).toBe(minH);
      expect(node.customSize).toBe(true);
      expect(nodeEl("a").style.width).toBe(NODE_MIN_WIDTH + "px");
      expect(nodeEl("a").style.height).toBe(minH + "px");
      expect(ta.style.height).toBe(textAreaHeightForNode(minH, false) + "px");
      expect(app.store.canUndo()).toBe(true);
      expect(app.store.undo()).toBe(true);
      const restored = app.store.currentGraph().nodes.a;
      expect(restored.w).toBe(240);
      expect(restored.h).toBe(120);
    });

    it("CSS обрезает текст, а контролы (бейдж/порт/ресайз-хэндл) не пересекаются на минимальной высоте", () => {
      const css = readFileSync(join(process.cwd(), "src", "ui", "styles", "nodes.css"), "utf8");
      const nodeBlock = css.match(/\.node\s*\{([\s\S]*?)\}/)?.[1] ?? "";
      const taBlock = css.match(/\.node textarea\s*\{([\s\S]*?)\}/)?.[1] ?? "";
      expect(nodeBlock).toContain("min-height:78px");
      expect(taBlock).toContain("overflow:hidden");
      expect(taBlock).toContain("min-height:54px");

      const m = nodeControlMetrics(false);
      const minH = minNodeHeight(false);
      const badgeBottom = 1 + m.badgeTop + m.badgeSize;
      const portTop = minH / 2 - m.portSize / 2;
      expect(portTop).toBeGreaterThanOrEqual(badgeBottom + m.buttonGap);

      const portBottom = minH / 2 + m.portSize / 2;
      const handleTop = minH - m.resizeHandleHeight;
      expect(handleTop).toBeGreaterThanOrEqual(portBottom + m.handleGap);
    });
  });

  describe("(d) меню ☰ и тост", () => {
    it("открывает модалку и соблюдает порядок: Разделы → Недавние → Продолжить", () => {
      document.getElementById("btnMenu")!.click();

      const overlay = document.getElementById("modalOverlay") as HTMLElement;
      expect(overlay.classList.contains("visible")).toBe(true);

      const content = document.getElementById("modalContent") as HTMLElement;
      const items = Array.from(content.querySelectorAll<HTMLElement>(".menu-item"));
      const idx = (act: string): number => items.findIndex((el) => el.dataset.act === act);

      const booksIdx = idx("books");
      const recentIdx = idx("recent");
      const continueIdx = idx("continue");
      expect(booksIdx).toBeGreaterThanOrEqual(0);
      expect(recentIdx).toBeGreaterThanOrEqual(0);
      expect(continueIdx).toBeGreaterThanOrEqual(0);

      const booksLabel = items[booksIdx].querySelector(".mi-label")?.textContent;
      expect(booksLabel).toBe(t("menu.books"));

      expect(booksIdx).toBeLessThan(continueIdx);
      expect(recentIdx).toBeLessThan(continueIdx);

      const continueLabel = items[continueIdx].querySelector(".mi-label")?.textContent;
      const expectedContinue = t("menu.continue", {
        title: t("menu.blockTitle", { num: 1, book: "Test" }),
      });
      expect(continueLabel).toBe(expectedContinue);

      const children = Array.from(content.children);
      const strongSep = content.querySelector("hr.menu-sep.menu-sep-strong") as Element;
      expect(strongSep).toBeTruthy();
      const strongIdx = children.indexOf(strongSep);
      expect(children.indexOf(items[booksIdx])).toBeLessThan(strongIdx);
      expect(children.indexOf(items[continueIdx])).toBeLessThan(strongIdx);
      expect(children.indexOf(items[idx("snippets")])).toBeGreaterThan(strongIdx);

      const ordered = ["books", "recent", "continue", "snippets", "archive", "import", "export", "help", "restart-tour"];
      let prev = -1;
      for (const act of ordered) {
        const pos = items.findIndex((el) => el.dataset.act === act);
        expect(pos, act).toBeGreaterThan(prev);
        prev = pos;
      }

      const thinSeps = Array.from(content.querySelectorAll("hr.menu-sep:not(.menu-sep-strong)"));
      expect(thinSeps).toHaveLength(2);
      expect(content.querySelectorAll("hr.menu-sep")).toHaveLength(3);
      for (let i = 1; i < children.length; i++) {
        expect(
          children[i].tagName === "HR" && children[i - 1].tagName === "HR",
          "adjacent separators",
        ).toBe(false);
      }
      expect(children[0].tagName === "HR").toBe(false);
      expect(children[children.length - 1].tagName === "HR").toBe(false);

      const extItems = Array.from(content.querySelectorAll<HTMLElement>("[data-ext-idx]"));
      expect(extItems.map((el) => el.dataset.extIdx)).toEqual(
        menuExtensionsFor("menu").map((_, i) => String(i)),
      );
      expect(content.querySelectorAll('[data-act="export"]')).toHaveLength(1);
      expect(content.querySelectorAll('[data-act="import"]')).toHaveLength(1);

      const ioItems = items.filter((el) => el.dataset.act === "io");
      expect(ioItems).toHaveLength(1);
      expect(ioItems[0].getAttribute("aria-expanded")).toBe("false");
      const sub = content.querySelector(".menu-sub") as HTMLElement;
      expect(sub).toBeTruthy();
      expect(sub.hidden).toBe(true);
      expect(sub.querySelectorAll('[data-act="import"]')).toHaveLength(1);
      expect(sub.querySelectorAll('[data-act="export"]')).toHaveLength(1);
      ioItems[0].click();
      expect(sub.hidden).toBe(false);
      expect(ioItems[0].getAttribute("aria-expanded")).toBe("true");
      expect(overlay.classList.contains("visible")).toBe(true);
      ioItems[0].click();
      expect(sub.hidden).toBe(true);
    });

    it("копирование выделения показывает тост с ожидаемым текстом", () => {
      app.canvas.selectNode("a");
      app.copySelection();

      const toastEl = document.getElementById("toast") as HTMLElement;
      expect(toastEl.classList.contains("visible")).toBe(true);
      expect(toastEl.textContent).toBe(t("app.copiedBlocks", { count: 1 }));
    });
  });
});
