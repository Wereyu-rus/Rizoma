// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { setLocale } from "../src/i18n";
import { createEmptyLibrary } from "../src/domain/library";
import type { Book, Library } from "../src/domain/types";
import type { IStorageAdapter } from "../src/storage/IStorageAdapter";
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

function fakeAdapter(lib: Library): IStorageAdapter & { saves: number } {
  const adapter = {
    saves: 0,
    init: async () => {},
    loadLibrary: async () => lib,
    reload: async () => lib,
    saveLibrary: async () => {
      adapter.saves += 1;
    },
    saveNode: async () => {},
    deleteNode: async () => {},
    search: async () => [],
    exportBook: async () => "",
    importBook: async (): Promise<Book> => {
      throw new Error("не используется");
    },
  };
  return adapter;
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
  const ep = Element.prototype as unknown as Record<string, unknown>;
  if (typeof ep.setPointerCapture !== "function") ep.setPointerCapture = () => {};
  if (typeof ep.releasePointerCapture !== "function") ep.releasePointerCapture = () => {};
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
}

const tick = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 5));
};

describe("Обучение в песочнице: UI-поток", () => {
  beforeAll(() => {
    injectDom();
    installPolyfills();
    window.localStorage.clear();
    window.localStorage.setItem("rizoma_locale", "ru");
    setLocale("ru", { persist: false });
  });

  afterAll(() => {
    setLocale("ru", { persist: false });
    vi.unstubAllGlobals();
  });

  it("запускает шаг 1, создаёт блок, сохраняет шаг при смене языка и чистит пустой старт", async () => {
    const adapter = fakeAdapter(makeLibrary());
    const app = new App();
    await app.init(adapter);
    await tick();

    const banner = document.getElementById("desktopOnboardingBanner") as HTMLElement;
    expect(banner.classList.contains("visible")).toBe(true);

    (banner.querySelector('[data-act="tutorial"]') as HTMLElement).click();
    await tick();
    expect(app.store.isSandbox).toBe(true);
    expect(document.getElementById("tourOverlay")!.classList.contains("visible")).toBe(true);
    expect(document.getElementById("tutorialBanner")!.classList.contains("visible")).toBe(true);
    expect(document.getElementById("tourTooltip")!.textContent).toContain("Шаг 1 из 8");
    expect(Object.keys(app.store.currentGraph().nodes)).toHaveLength(0);

    (document.querySelector('[data-tour-act="next"]') as HTMLElement).click();
    await tick();
    expect(document.getElementById("tourTooltip")!.textContent).toContain("Шаг 2 из 8");

    (document.getElementById("fab") as HTMLElement).click();
    await tick();
    const created = Object.values(app.store.currentGraph().nodes)[0];
    expect(created).toBeTruthy();
    const nodeEl = app.canvas.elMap[created.id];
    expect(nodeEl).toBeTruthy();
    const ta = nodeEl.querySelector("textarea") as HTMLTextAreaElement;
    ta.value = "абв";
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    await tick();
    (document.querySelector('[data-tour-act="next"]') as HTMLElement).click();
    await tick();
    expect(document.getElementById("tourTooltip")!.textContent).toContain("Шаг 3 из 8");

    (document.querySelector('[data-lang="en"]') as HTMLElement).click();
    await tick();
    expect(document.getElementById("tourTooltip")!.textContent).toContain("Step 3 of 8");
    expect(document.getElementById("tourTooltip")!.textContent).toContain("Go inside the block");
    expect(Object.keys(app.store.currentGraph().nodes)).toHaveLength(1);

    (document.querySelector('[data-tour-act="finish"]') as HTMLElement).click();
    await tick();
    expect(app.store.isSandbox).toBe(false);
    expect(app.store.library.books["b-starter"]).toBeTruthy();
    expect(document.getElementById("modalOverlay")!.classList.contains("visible")).toBe(true);
    expect(window.localStorage.getItem("rizoma_onboarding_done")).toBe("1");

    (document.querySelector('.preset-card[data-preset="character"]') as HTMLElement).click();
    await tick();
    expect(Object.keys(app.store.library.books)).toHaveLength(1);
    expect(app.store.library.books["b-starter"]).toBeUndefined();
  });
});
