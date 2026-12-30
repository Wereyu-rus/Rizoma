// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { en, ru, setLocale, t } from "../src/i18n";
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
    id: "b-starter",
    name: "Старт",
    status: "progress",
    nextNum: 1,
    pinnedEmojis: [],
    root: { nodes: {}, edges: [] },
  };
  return { ...createEmptyLibrary(), currentBookId: "b-starter", books: { "b-starter": book } };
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

const flush = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};

const settle = async (ms = 20): Promise<void> => {
  await flush();
  vi.advanceTimersByTime(ms);
  await flush();
};

const advance = async (ms: number): Promise<void> => {
  await flush();
  vi.advanceTimersByTime(ms);
  await flush();
};

describe("Интерактивное обучение: квест из 8 шагов", () => {
  let app!: App;
  let adapter: RecordingAdapter;

  const tooltip = (): HTMLElement => document.getElementById("tourTooltip") as HTMLElement;
  const control = (act: string): HTMLElement | null =>
    tooltip().querySelector(`[data-tour-act="${act}"]`) as HTMLElement | null;
  const stepText = (): string =>
    tooltip().querySelector(".tour-step-indicator")?.textContent ?? "";
  const rootNodes = () => Object.values(app.store.currentGraph().nodes);
  const nodeEls = (): HTMLElement[] =>
    Array.from(document.querySelectorAll<HTMLElement>("#world .node"));

  async function startTour(): Promise<void> {
    await app.onboarding.startTutorial();
    await flush();
  }

  async function stopTourAndCleanup(): Promise<void> {
    if (app.onboarding.isTutorialActive()) {
      const finish = control("finish");
      if (finish) {
        finish.click();
        await flush();
      }
    }
    if (app.modals.isOpen()) app.modals.closeModal();
    await flush();
  }

  async function reachStep(index: number): Promise<void> {
    await startTour();
    if (index === 0) return;
    const next = control("next");
    expect(next).toBeTruthy();
    (next as HTMLElement).click();
    await flush();
    for (let i = 1; i < index; i++) {
      const skip = control("skip-step");
      expect(skip).toBeTruthy();
      (skip as HTMLElement).click();
      await flush();
    }
  }

  function typeInNode(elNode: HTMLElement, value: string): void {
    const ta = elNode.querySelector("textarea") as HTMLTextAreaElement;
    ta.value = value;
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function dragPortToNode(fromEl: HTMLElement, toEl: HTMLElement): void {
    const port = fromEl.querySelector(".port") as HTMLElement;
    const spy = vi.spyOn(document, "elementFromPoint").mockReturnValue(toEl);
    try {
      port.dispatchEvent(pointerEvent("pointerdown", { pointerId: 1, clientX: 100, clientY: 100 }));
      port.dispatchEvent(pointerEvent("pointermove", { pointerId: 1, clientX: 200, clientY: 150 }));
      port.dispatchEvent(pointerEvent("pointerup", { pointerId: 1, clientX: 220, clientY: 160 }));
    } finally {
      spy.mockRestore();
    }
  }

  function tapNode(elNode: HTMLElement): void {
    elNode.dispatchEvent(pointerEvent("pointerdown", { pointerId: 7, clientX: 10, clientY: 10 }));
    elNode.dispatchEvent(pointerEvent("pointerup", { pointerId: 7, clientX: 10, clientY: 10 }));
  }

  async function openStep4Search(innerText: string): Promise<HTMLInputElement> {
    await reachStep(3);
    expect(stepText()).toContain("4.1");
    (document.getElementById("fab") as HTMLElement).click();
    await settle();
    const innerEl = nodeEls()[0];
    typeInNode(innerEl, innerText);
    await settle();
    (document.getElementById("btnIcon") as HTMLElement).click();
    await settle();
    (document.querySelector("#iconGrid .icon-opt") as HTMLElement).click();
    await settle();
    const parentCrumb = document.querySelector('[data-tour="crumb-parent"]') as HTMLElement;
    parentCrumb.click();
    await flush();
    (document.getElementById("btnSearch") as HTMLElement).click();
    await settle();
    expect(stepText()).toContain("4.5");
    return document.getElementById("searchInput") as HTMLInputElement;
  }

  function selectWordInPageEditor(word: string): void {
    const editor = document.getElementById("pageEditor") as HTMLElement;
    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
    let textNode: Text | null = null;
    let offset = -1;
    while (walker.nextNode()) {
      const current = walker.currentNode as Text;
      const idx = (current.nodeValue || "").indexOf(word);
      if (idx !== -1) {
        textNode = current;
        offset = idx;
        break;
      }
    }
    expect(textNode).toBeTruthy();
    const range = document.createRange();
    range.setStart(textNode as Text, offset);
    range.setEnd(textNode as Text, offset + word.length);
    const sel = window.getSelection() as Selection;
    sel.removeAllRanges();
    sel.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
  }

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
    setLocale("ru", { persist: false });

    adapter = new RecordingAdapter(makeLibrary());
    app = new App();
    await app.init(adapter);
    await flush();
  });

  beforeEach(async () => {
    await stopTourAndCleanup();
    setLocale("ru", { persist: false });
    await app.store.reloadFromDisk();
    app.viewport.applyView();
    app.canvas.render();
    adapter.saves = [];
    vi.clearAllTimers();
  });

  afterEach(() => {
    vi.clearAllTimers();
  });

  afterAll(() => {
    setLocale("ru", { persist: false });
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("проходит все 8 шагов реальными действиями и очищает песочницу", async () => {
    const initialLibrary = JSON.stringify(app.store.library);

    await startTour();
    expect(app.store.isSandbox).toBe(true);
    expect(rootNodes()).toHaveLength(0);
    expect(document.getElementById("tutorialBanner")!.classList.contains("visible")).toBe(true);
    expect(document.getElementById("tourOverlay")!.classList.contains("visible")).toBe(true);
    expect(stepText()).toContain("Шаг 1 из 8");
    expect(tooltip().textContent).toContain("Добро пожаловать в Rizoma!");

    (control("next") as HTMLElement).click();
    await settle();
    expect(stepText()).toContain("Шаг 2 из 8");
    expect(tooltip().textContent).toContain("Создайте первый блок");
    expect(rootNodes()).toHaveLength(0);

    (document.getElementById("fab") as HTMLElement).click();
    await settle();
    expect(rootNodes()).toHaveLength(1);
    expect(tooltip().textContent).toContain("Запишите мысль");
    const createdEl = nodeEls()[0];
    typeInNode(createdEl, "абв");
    await settle();
    const doneBtn = control("next") as HTMLElement;
    expect(doneBtn.hidden).toBe(false);
    expect(stepText()).toContain("Шаг 2 из 8");
    doneBtn.click();
    await settle();
    expect(stepText()).toContain("Шаг 3 из 8");
    expect(tooltip().textContent).toContain("Загляните внутрь блока");

    (nodeEls()[0].querySelector(".badge") as HTMLElement).click();
    await flush();
    expect(app.store.path).toHaveLength(1);
    expect(stepText()).toContain("Шаг 3 из 8");
    await advance(600);
    expect(stepText()).toContain("Шаг 4 из 8");
    expect(stepText()).toContain("4.1");
    expect(tooltip().textContent).toContain("Создайте блок внутри");
    expect(app.store.path).toHaveLength(1);

    (document.getElementById("fab") as HTMLElement).click();
    await settle();
    expect(nodeEls()).toHaveLength(1);
    expect(stepText()).toContain("4.2");
    expect(tooltip().textContent).toContain("Добавьте слово и смайлик");
    typeInNode(nodeEls()[0], "искра");
    await settle();
    expect(tooltip().textContent).toContain("Добавьте слово и смайлик");
    (document.getElementById("btnIcon") as HTMLElement).click();
    await settle();
    expect(document.getElementById("iconPicker")!.classList.contains("visible")).toBe(true);
    (document.querySelector("#iconGrid .icon-opt") as HTMLElement).click();
    await settle();
    expect(stepText()).toContain("4.3");
    expect(tooltip().textContent).toContain("Вернитесь на уровень выше");

    const parentCrumb = document.querySelector('[data-tour="crumb-parent"]') as HTMLElement;
    expect(parentCrumb).toBeTruthy();
    expect(parentCrumb.closest("#crumbs")).toBeTruthy();
    parentCrumb.click();
    await flush();
    expect(app.store.path).toHaveLength(0);
    expect(stepText()).toContain("4.4");
    expect(tooltip().textContent).toContain("Откройте поиск");
    (document.getElementById("btnSearch") as HTMLElement).click();
    await settle();
    expect(document.getElementById("searchInput")).toBeTruthy();
    expect(stepText()).toContain("4.5");
    expect(tooltip().textContent).toContain(
      "Введите слово или фразу из блока либо нажмите на его смайлик",
    );
    const searchInput = document.getElementById("searchInput") as HTMLInputElement;
    searchInput.value = "искра";
    searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    expect(document.getElementById("searchResults")!.textContent).toContain("искра");
    expect((control("next") as HTMLElement).hidden).toBe(false);
    (control("next") as HTMLElement).click();
    await settle();
    expect(stepText()).toContain("Шаг 5 из 8");
    expect(tooltip().textContent).toContain("Свяжите два блока");
    expect(rootNodes()).toHaveLength(2);

    const [firstEl, secondEl] = nodeEls();
    dragPortToNode(firstEl, secondEl);
    await settle();
    expect(app.store.currentGraph().edges).toHaveLength(1);
    expect(tooltip().textContent).toContain("Выберите цвет");
    await advance(60);
    await settle();
    const edgePopup = document.getElementById("edgePopup") as HTMLElement;
    expect(edgePopup.classList.contains("visible")).toBe(true);
    const colorDot = edgePopup.querySelector("#edgeColorRow .color-dot") as HTMLElement;
    expect(colorDot).toBeTruthy();
    colorDot.click();
    await settle();
    expect(app.store.currentGraph().edges[0].style?.color).toBeTruthy();
    expect(stepText()).toContain("Шаг 5 из 8");
    await advance(1000);
    expect(stepText()).toContain("Шаг 6 из 8");
    expect(tooltip().textContent).toContain("Включите выделение");

    (document.getElementById("btnSelectMode") as HTMLElement).click();
    await settle();
    expect(tooltip().textContent).toContain("Выделите блоки");
    tapNode(nodeEls()[0]);
    await settle();
    expect(app.store.selectedNodes.size).toBe(1);
    expect(tooltip().textContent).toContain("Сохраните свой шаблон");
    (document.getElementById("btnMultiTemplate") as HTMLElement).click();
    await settle();
    const nameInput = document.getElementById("templateNameInput") as HTMLInputElement;
    expect(nameInput).toBeTruthy();
    nameInput.value = "Мой шаблон";
    (document.getElementById("templateSaveApply") as HTMLElement).click();
    await settle();
    expect(app.store.library.userTemplates).toHaveLength(1);
    expect(stepText()).toContain("Шаг 6 из 8");
    await advance(1000);
    expect(stepText()).toContain("Шаг 7 из 8");
    expect(tooltip().textContent).toContain("Превратите блок в заметку");
    (document.getElementById("btnPageToggle") as HTMLElement).click();
    await settle();
    expect(tooltip().textContent).toContain("Откройте заметку");

    const pageEl = nodeEls().find((el) => el.classList.contains("type-page")) as HTMLElement;
    expect(pageEl).toBeTruthy();
    (pageEl.querySelector(".page-preview") as HTMLElement).click();
    await settle();
    expect(document.getElementById("pageMode")!.classList.contains("visible")).toBe(true);
    expect(tooltip().textContent).toContain("Выделите слово");

    selectWordInPageEditor("Герой");
    await settle();
    expect(tooltip().textContent).toContain("Превратите слово в термин");
    (document.getElementById("pageLinkSelectionBtn") as HTMLElement).click();
    await settle();
    expect(document.getElementById("modalOverlay")!.classList.contains("visible")).toBe(true);
    expect(document.body.classList.contains("tour-modal")).toBe(true);
    const tutorialCss = readFileSync(
      join(process.cwd(), "src", "ui", "styles", "tutorial.css"),
      "utf8",
    );
    expect(tutorialCss).toMatch(
      /body\.tour-modal\s+#tutorialBanner\s*\{[^}]*display\s*:\s*none/,
    );
    expect(tooltip().textContent).toContain("Выберите, куда ведёт термин");
    (document.getElementById("btnCreateTargetBlock") as HTMLElement).click();
    await settle();
    const pageNode = rootNodes().find((n) => n.type === "page");
    expect(pageNode?.termMarks).toHaveLength(1);
    await advance(1400);
    expect(stepText()).toContain("Шаг 8 из 8");
    expect(tooltip().querySelector(".tour-compare section.free")).toBeTruthy();
    expect(tooltip().querySelector(".tour-compare section.pro")).toBeTruthy();
    expect(
      tooltip().querySelectorAll(".tour-compare section.free li"),
    ).toHaveLength(9);
    expect(tooltip().querySelector(".tour-head [data-lang-switch]")).toBeNull();
    expect(tooltip().textContent).toContain("Начать работу");

    (control("finish") as HTMLElement).click();
    await settle();
    expect(app.store.isSandbox).toBe(false);
    expect(JSON.stringify(app.store.library)).toBe(initialLibrary);
    expect(rootNodes()).toHaveLength(0);
    expect(document.getElementById("modalOverlay")!.classList.contains("visible")).toBe(true);
    expect(document.querySelector('.preset-card[data-preset="empty"]')).toBeTruthy();
    expect(document.querySelector('.preset-card[data-template="novel"]')).toBeTruthy();
    expect(document.querySelector('.preset-card[data-template="diary"]')).toBeTruthy();
    expect(
      adapter.saves.every((saved) => !saved.includes(t("tutorial.sectionName"))),
    ).toBe(true);
    expect(window.localStorage.getItem("rizoma_onboarding_done")).toBe("1");
  });

  it("focusout из textarea созданного блока запускает автопереход", async () => {
    await startTour();
    (control("next") as HTMLElement).click();
    await settle();
    (document.getElementById("fab") as HTMLElement).click();
    await settle();
    const ta = nodeEls()[0].querySelector("textarea") as HTMLTextAreaElement;
    typeInNode(nodeEls()[0], "мы");
    await settle();
    ta.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    await settle();
    expect(stepText()).toContain("Шаг 2 из 8");
    expect((control("next") as HTMLElement).hidden).toBe(false);
    await advance(500);
    expect(stepText()).toContain("Шаг 3 из 8");
  });

  it("«Пропустить шаг» проходит обучение от шага 2 до 8 без действий", async () => {
    await startTour();
    (control("next") as HTMLElement).click();
    await settle();
    expect(stepText()).toContain("Шаг 2 из 8");
    for (let expected = 3; expected <= 8; expected++) {
      const skip = control("skip-step");
      expect(skip, `skip at step ${expected - 1}`).toBeTruthy();
      (skip as HTMLElement).click();
      await settle();
      expect(stepText(), `step ${expected}`).toContain(`Шаг ${expected} из 8`);
    }
    expect(tooltip().textContent).toContain("Начать работу");
  });

  it("шаг 8: 9 пунктов «Бесплатно навсегда», новые тексты и один переключатель языка", async () => {
    await reachStep(7);
    expect(stepText()).toContain("Шаг 8 из 8");
    const freeItems = Array.from(
      tooltip().querySelectorAll(".tour-compare section.free li"),
    );
    expect(freeItems).toHaveLength(9);
    expect(freeItems.map((li) => li.textContent)).toEqual([
      t("tour.free.graphs"),
      t("tour.free.edges"),
      t("tour.free.editor"),
      t("tour.free.templates"),
      t("tour.free.search"),
      t("tour.free.history"),
      t("tour.free.local"),
      t("tour.free.json"),
      t("tour.free.backups"),
    ]);
    expect(tooltip().textContent).toContain("Полноэкранный редактор");
    expect(tooltip().textContent).toContain("Мгновенный поиск");
    expect(tooltip().querySelector(".tour-head [data-lang-switch]")).toBeNull();
    const switchers = Array.from(
      document.querySelectorAll<HTMLElement>(
        "#tourTooltip [data-lang-switch], #tutorialBanner.visible [data-lang-switch]",
      ),
    );
    expect(switchers).toHaveLength(1);
    expect(switchers[0].closest("#tutorialBanner")).toBeTruthy();
  });

  it("«Завершить обучение» на каждом шаге не сохраняет песочницу", async () => {
    for (let index = 0; index < 8; index++) {
      await reachStep(index);
      expect(app.store.isSandbox).toBe(true);
      const finish = control("finish");
      expect(finish, `finish at step ${index + 1}`).toBeTruthy();
      (finish as HTMLElement).click();
      await settle();
      expect(app.store.isSandbox, `sandbox off after step ${index + 1}`).toBe(false);
      expect(
        adapter.saves.some((saved) => saved.includes(t("tutorial.sectionName"))),
        `no sandbox save at step ${index + 1}`,
      ).toBe(false);
      expect(app.store.library.books["b-starter"]).toBeTruthy();
      expect(document.getElementById("modalOverlay")!.classList.contains("visible")).toBe(true);
      app.modals.closeModal();
      await flush();
      await app.store.reloadFromDisk();
      app.viewport.applyView();
      app.canvas.render();
      vi.clearAllTimers();
    }
  });

  it("«Завершить обучение» при открытых редакторе и модалке безопасно закрывает их", async () => {
    await reachStep(6);
    (document.getElementById("btnPageToggle") as HTMLElement).click();
    await settle();
    const pageEl = nodeEls().find((el) => el.classList.contains("type-page")) as HTMLElement;
    (pageEl.querySelector(".page-preview") as HTMLElement).click();
    await settle();
    expect(document.getElementById("pageMode")!.classList.contains("visible")).toBe(true);
    (control("finish") as HTMLElement).click();
    await settle();
    expect(app.store.isSandbox).toBe(false);
    expect(document.getElementById("pageMode")!.classList.contains("visible")).toBe(false);
    expect(adapter.saves.some((saved) => saved.includes(t("tutorial.sectionName")))).toBe(false);
    app.modals.closeModal();
    await flush();

    await reachStep(5);
    (document.getElementById("btnSelectMode") as HTMLElement).click();
    await settle();
    tapNode(nodeEls()[0]);
    await settle();
    (document.getElementById("btnMultiTemplate") as HTMLElement).click();
    await settle();
    expect(document.getElementById("modalOverlay")!.classList.contains("visible")).toBe(true);
    (control("finish") as HTMLElement).click();
    await settle();
    expect(app.store.isSandbox).toBe(false);
    expect(document.getElementById("templateNameInput")).toBeNull();
    expect(document.getElementById("modalOverlay")!.classList.contains("visible")).toBe(true);
    expect(document.querySelector('.preset-card[data-template="diary"]')).toBeTruthy();
    expect(adapter.saves.some((saved) => saved.includes(t("tutorial.sectionName")))).toBe(false);
  });

  it("вставка заготовки и отправка в архив тоже завершают шаг шаблонов", async () => {
    await reachStep(5);
    expect(tooltip().textContent).toContain("Включите выделение");
    app.store.applySnippetToCurrentGraph("shopping");
    await settle();
    expect(stepText()).toContain("Шаг 6 из 8");
    await advance(1000);
    expect(stepText()).toContain("Шаг 7 из 8");

    await reachStep(5);
    (document.getElementById("btnSelectMode") as HTMLElement).click();
    await settle();
    tapNode(nodeEls()[0]);
    await settle();
    (document.getElementById("btnMultiArchive") as HTMLElement).click();
    await settle();
    expect(stepText()).toContain("Шаг 6 из 8");
    await advance(1000);
    expect(stepText()).toContain("Шаг 7 из 8");
  });

  it("клик «Отлично» во время ожидания автоперехода сдвигает ровно на один шаг", async () => {
    await startTour();
    (control("next") as HTMLElement).click();
    await settle();
    (document.getElementById("fab") as HTMLElement).click();
    await settle();
    typeInNode(nodeEls()[0], "абв");
    await settle();
    (control("next") as HTMLElement).click();
    await settle();
    expect(stepText()).toContain("Шаг 3 из 8");
    (nodeEls()[0].querySelector(".badge") as HTMLElement).click();
    await flush();
    expect((control("next") as HTMLElement).hidden).toBe(false);
    (control("next") as HTMLElement).click();
    await flush();
    expect(stepText()).toContain("Шаг 4 из 8");
    await advance(600);
    expect(stepText()).toContain("Шаг 4 из 8");
  });

  it("Undo после создания блока возвращает фазу create, а Undo связи — фазу link", async () => {
    await startTour();
    (control("next") as HTMLElement).click();
    await settle();
    (document.getElementById("fab") as HTMLElement).click();
    await settle();
    expect(tooltip().textContent).toContain("Запишите мысль");
    (document.getElementById("btnUndo") as HTMLButtonElement).click();
    await settle();
    expect(stepText()).toContain("Шаг 2 из 8");
    expect(tooltip().textContent).toContain("Создайте первый блок");
    expect(rootNodes()).toHaveLength(0);

    await reachStep(4);
    expect(stepText()).toContain("Шаг 5 из 8");
    const [firstEl, secondEl] = nodeEls();
    dragPortToNode(firstEl, secondEl);
    await settle();
    expect(app.store.currentGraph().edges).toHaveLength(1);
    expect(tooltip().textContent).toContain("Выберите цвет");
    (document.getElementById("btnUndo") as HTMLButtonElement).click();
    await settle();
    expect(app.store.currentGraph().edges).toHaveLength(0);
    expect(stepText()).toContain("Шаг 5 из 8");
    expect(tooltip().textContent).toContain("Свяжите два блока");
  });

  it("смена RU/EN на шагах 2, 5 и 7 меняет текст и сохраняет шаг и блоки", async () => {
    await reachStep(1);
    const step2Blocks = rootNodes().length;
    expect(tooltip().textContent).toContain("Создайте первый блок");
    (tooltip().querySelector('[data-lang="en"]') as HTMLElement).click();
    await settle();
    expect(stepText()).toContain("Step 2 of 8");
    expect(tooltip().textContent).toContain("Create your first block");
    expect(rootNodes()).toHaveLength(step2Blocks);

    await reachStep(4);
    const step5Blocks = rootNodes().length;
    (tooltip().querySelector('[data-lang="en"]') as HTMLElement).click();
    await settle();
    expect(stepText()).toContain("Step 5 of 8");
    expect(tooltip().textContent).toContain("Link two blocks");
    expect(rootNodes()).toHaveLength(step5Blocks);

    await reachStep(6);
    const step7Blocks = rootNodes().length;
    (tooltip().querySelector('[data-lang="en"]') as HTMLElement).click();
    await settle();
    expect(stepText()).toContain("Step 7 of 8");
    expect(tooltip().textContent).toContain("Turn the block into a note");
    expect(rootNodes()).toHaveLength(step7Blocks);
  });

  it("шаг 7: обычный блок и 📄 превращают его в заметку, индикатор показывает 7.1", async () => {
    await reachStep(6);
    const blockId = app.store.selected;
    expect(blockId).toBeTruthy();
    const block = app.store.currentGraph().nodes[blockId as string];
    expect(block).toBeTruthy();
    expect(block.type).not.toBe("page");
    expect(document.getElementById("blockTools")!.classList.contains("visible")).toBe(true);
    expect(stepText()).toContain("7.1");

    (document.getElementById("btnPageToggle") as HTMLElement).click();
    await settle();
    const converted = app.store.currentGraph().nodes[blockId as string];
    expect(converted.type).toBe("page");
    expect(stepText()).not.toContain("7.1");
    expect(tooltip().textContent).toContain("Откройте заметку");
  });

  it("Undo после 📄 возвращает фазу 7.1 и текст блока с «Герой»", async () => {
    await reachStep(6);
    const blockId = app.store.selected as string;
    (document.getElementById("btnPageToggle") as HTMLElement).click();
    await settle();
    expect(app.store.currentGraph().nodes[blockId].type).toBe("page");

    (document.getElementById("btnUndo") as HTMLButtonElement).click();
    await settle();
    const restored = app.store.currentGraph().nodes[blockId];
    expect(restored).toBeTruthy();
    expect(restored.type).not.toBe("page");
    expect(restored.text).toContain("Герой");
    expect(tooltip().textContent).toContain("Превратите блок в заметку");
    expect(stepText()).toContain("7.1");
  });

  it("двойное нажатие 📄 возвращает фазу 7.1 с тем же id блока", async () => {
    await reachStep(6);
    const blockId = app.store.selected as string;
    const btn = document.getElementById("btnPageToggle") as HTMLElement;
    btn.click();
    await settle();
    expect(app.store.currentGraph().nodes[blockId].type).toBe("page");
    btn.click();
    await settle();
    const block = app.store.currentGraph().nodes[blockId];
    expect(block).toBeTruthy();
    expect(block.type).not.toBe("page");
    expect(app.store.selected).toBe(blockId);
    expect(tooltip().textContent).toContain("Превратите блок в заметку");
    expect(stepText()).toContain("7.1");
  });

  it("шаг 6 блокирует посторонние кнопки, но пропускает режим выделения", async () => {
    await reachStep(5);
    expect(document.body.classList.contains("tour-lock-tools")).toBe(true);
    (document.getElementById("btnSearch") as HTMLElement).click();
    await settle();
    expect(document.getElementById("modalOverlay")!.classList.contains("visible")).toBe(false);
    (document.getElementById("btnMenu") as HTMLElement).click();
    await settle();
    expect(document.getElementById("modalOverlay")!.classList.contains("visible")).toBe(false);
    (document.getElementById("btnSelectMode") as HTMLElement).click();
    await settle();
    expect(app.store.isSelectMode).toBe(true);
  });

  it("после шага 6 замок снимается и кнопки снова работают", async () => {
    await reachStep(6);
    expect(document.body.classList.contains("tour-lock-tools")).toBe(false);
    (document.getElementById("btnSearch") as HTMLElement).click();
    await settle();
    expect(document.getElementById("modalOverlay")!.classList.contains("visible")).toBe(true);
    app.modals.closeModal();
    await flush();

    await reachStep(5);
    expect(document.body.classList.contains("tour-lock-tools")).toBe(true);
    (control("finish") as HTMLElement).click();
    await settle();
    expect(document.body.classList.contains("tour-lock-tools")).toBe(false);
    app.modals.closeModal();
    await flush();
    (document.getElementById("btnSearch") as HTMLElement).click();
    await settle();
    expect(document.getElementById("modalOverlay")!.classList.contains("visible")).toBe(true);
  });

  it("после завершения события шины не трогают обучение, повторный запуск работает", async () => {
    await startTour();
    (control("finish") as HTMLElement).click();
    await settle();
    expect(app.store.isSandbox).toBe(false);
    expect(document.getElementById("tourOverlay")!.classList.contains("visible")).toBe(false);
    expect(tooltip().innerHTML).toBe("");
    const events = app.store.events;
    events.emit({ type: "viewChanged" });
    events.emit({ type: "nodeEdited", nodeId: "x", field: "text", length: 5 });
    events.emit({ type: "historyRestored" });
    await settle(60);
    expect(document.getElementById("tourOverlay")!.classList.contains("visible")).toBe(false);
    expect(tooltip().innerHTML).toBe("");

    app.modals.closeModal();
    await flush();
    await startTour();
    expect(app.onboarding.isTutorialActive()).toBe(true);
    expect(stepText()).toContain("Шаг 1 из 8");
    expect(rootNodes()).toHaveLength(0);
  });

  it("карточка diary создаёт раздел и удаляет пустой стартовый", async () => {
    await startTour();
    (control("finish") as HTMLElement).click();
    await settle();
    const diaryCard = document.querySelector('.preset-card[data-template="diary"]') as HTMLElement;
    expect(diaryCard).toBeTruthy();
    diaryCard.click();
    await settle();
    expect(app.store.isSandbox).toBe(false);
    expect(app.store.library.books["b-starter"]).toBeUndefined();
    expect(Object.keys(app.store.library.books)).toHaveLength(1);
    expect(app.store.currentBook()?.name).toBe(t("tpl.start.diary.name"));
    expect(Object.keys(app.store.currentGraph().nodes).length).toBeGreaterThan(0);
    expect(document.getElementById("modalOverlay")!.classList.contains("visible")).toBe(false);
  });

  it("шаг 4: поиск находит блок по слову, фразе и смайлику, адаптер не вызывается", async () => {
    const searchSpy = vi.spyOn(adapter, "search");

    for (const query of ["искра", "искра света"]) {
      const input = await openStep4Search("искра света");
      input.value = query;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await settle();
      expect((control("next") as HTMLElement).hidden, query).toBe(false);
      expect(document.getElementById("searchResults")!.textContent).toContain("искра света");
    }

    const input = await openStep4Search("искра света");
    const chip = Array.from(
      document.querySelectorAll<HTMLElement>("#emojiChips .emoji-chip"),
    ).find((c) => c.textContent?.includes("👑"));
    expect(chip).toBeTruthy();
    (chip as HTMLElement).click();
    await settle();
    expect((control("next") as HTMLElement).hidden).toBe(false);
    expect(input.value).toBe("");
    expect(searchSpy).not.toHaveBeenCalled();
  });

  it("шаг 4: ранний выход в корень показывает enter и возвращает внутрь", async () => {
    await reachStep(3);
    (document.getElementById("fab") as HTMLElement).click();
    await settle();
    typeInNode(nodeEls()[0], "слово");
    await settle();
    expect(stepText()).toContain("4.2");
    const parentCrumb = document.querySelector('[data-tour="crumb-parent"]') as HTMLElement;
    parentCrumb.click();
    await flush();
    expect(app.store.path).toHaveLength(0);
    expect(tooltip().textContent).toContain("Загляните внутрь блока");
    expect(stepText()).toContain("4.1");
    (nodeEls()[0].querySelector(".badge") as HTMLElement).click();
    await flush();
    expect(app.store.path).toHaveLength(1);
    expect(tooltip().textContent).toContain("Добавьте слово и смайлик");
    expect(stepText()).toContain("4.2");
  });

  it("шаг 4: Undo удаления учебного блока сбрасывает innerId и возвращает 4.1", async () => {
    await reachStep(3);
    (document.getElementById("fab") as HTMLElement).click();
    await settle();
    expect(stepText()).toContain("4.2");
    (document.getElementById("btnUndo") as HTMLButtonElement).click();
    await settle();
    expect(stepText()).toContain("4.1");
    expect(app.store.path).toHaveLength(0);
    expect(tooltip().textContent).toContain("Загляните внутрь блока");
    (nodeEls()[0].querySelector(".badge") as HTMLElement).click();
    await flush();
    expect(app.store.path).toHaveLength(1);
    expect(tooltip().textContent).toContain("Создайте блок внутри");
    expect(nodeEls()).toHaveLength(0);
  });

  it("«Завершить» с открытым поиском закрывает окно и не сохраняет песочницу", async () => {
    await openStep4Search("искра света");
    expect(document.getElementById("searchInput")).toBeTruthy();
    (control("finish") as HTMLElement).click();
    await settle();
    expect(app.store.isSandbox).toBe(false);
    expect(document.getElementById("searchInput")).toBeNull();
    expect(document.querySelector('.preset-card[data-template="diary"]')).toBeTruthy();
    expect(adapter.saves.some((saved) => saved.includes(t("tutorial.sectionName")))).toBe(false);
  });

  it("наборы ключей ru и en совпадают, пустых значений нет", () => {
    const ruKeys = Object.keys(ru).sort();
    const enKeys = Object.keys(en).sort();
    expect(enKeys).toEqual(ruKeys);
    for (const key of ruKeys) {
      expect((ru as Record<string, string>)[key].length, `ru: ${key}`).toBeGreaterThan(0);
      expect((en as Record<string, string>)[key].length, `en: ${key}`).toBeGreaterThan(0);
    }
    expect("tour.step.welcome.title" in ru).toBe(false);
    expect("tour.prev" in ru).toBe(false);
  });
});

describe("События Store для квеста", () => {
  const makeEventLibrary = (): Library => {
    const book: Book = {
      id: "b1",
      name: "Test",
      status: "progress",
      nextNum: 1,
      pinnedEmojis: [],
      root: { nodes: {}, edges: [] },
    };
    return { ...createEmptyLibrary(), currentBookId: "b1", books: { b1: book } };
  };

  it("методы Store эмитят события, отказы молчат, отписка работает", async () => {
    const store = new Store();
    const events: AppEvent[] = [];
    const unsubscribe = store.events.subscribe((ev) => events.push(ev));
    await store.init(new RecordingAdapter(makeEventLibrary()));

    const n1 = store.createNode(10, 10);
    expect(events.pop()).toEqual({ type: "nodeCreated", nodeId: n1.id });
    n1.text = "привет";
    store.recordEdit(n1, "text");
    expect(events.pop()).toEqual({ type: "nodeEdited", nodeId: n1.id, field: "text", length: 6 });
    store.setNodeColor(n1.id, "red");
    expect(events.pop()).toEqual({ type: "nodeColored", nodeId: n1.id, color: "red" });

    const n2 = store.createTargetNode("Цель");
    events.length = 0;
    const edge = store.addEdge(n1.id, n2.id);
    expect(edge).toBeTruthy();
    expect(events.pop()?.type).toBe("edgeCreated");
    expect(store.addEdge(n1.id, n2.id)).toBeNull();
    expect(events).toHaveLength(0);
    const edgeRef = store.currentGraph().edges[0];
    store.setEdgeStyle(edgeRef, { color: "blue" });
    expect(events.pop()?.type).toBe("edgeStyled");

    store.selected = n1.id;
    const tpl1 = store.saveSelectionAsTemplate("Шаблон");
    expect(tpl1).toBeTruthy();
    expect(events.pop()?.type).toBe("templateSaved");
    const textTpl = store.saveTextAsTemplate("Текст", "abc");
    expect(textTpl).toBeTruthy();
    expect(events.pop()?.type).toBe("templateSaved");
    const inserted = store.insertUserTemplate(tpl1!.id, 0, 0);
    expect(inserted.length).toBeGreaterThan(0);
    expect(events.pop()).toEqual({ type: "templateInserted" });
    store.applySnippetToCurrentGraph("shopping");
    expect(events.pop()).toEqual({ type: "templateInserted" });

    store.selected = n1.id;
    store.archiveSelection();
    expect(events.pop()?.type).toBe("archived");

    const nodeForMark = store.createNode(300, 300);
    events.length = 0;
    store.applyTermMark(nodeForMark, "Термин", "b1", [], n2.id);
    expect(events.pop()).toEqual({ type: "termMarked", nodeId: nodeForMark.id, term: "Термин" });

    store.enterNode(nodeForMark.id);
    expect(events.pop()?.type).toBe("pathChanged");
    store.navigateTo([]);
    expect(events.pop()?.type).toBe("pathChanged");

    const beforeDelete = events.length;
    expect(store.deleteNodes(["missing"])).toBe(0);
    expect(events.length).toBe(beforeDelete);
    expect(store.saveSelectionAsTemplate("Пусто")).toBeNull();
    expect(store.insertUserTemplate("missing", 0, 0)).toEqual([]);
    expect(events.length).toBe(beforeDelete);

    store.selected = n2.id;
    expect(store.deleteNodes([n2.id])).toBe(1);
    expect(events.pop()?.type).toBe("nodesDeleted");

    store.createNode(50, 50);
    expect(store.undo()).toBe(true);
    expect(events.pop()?.type).toBe("historyRestored");

    unsubscribe();
    const afterUnsub = events.length;
    store.createNode(70, 70);
    expect(events.length).toBe(afterUnsub);
    vi.clearAllTimers();
  });
});
