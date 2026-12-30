// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale, t } from "../src/i18n";
import type { Book, Library } from "../src/domain/types";
import type { IStorageAdapter } from "../src/storage/IStorageAdapter";
import { App } from "../src/ui/app";

const vaultMocks = vi.hoisted(() => ({
  isDesktopVault: vi.fn(() => true),
  getVaultPath: vi.fn(async () => "C:\\Vault"),
  flushVault: vi.fn(async () => {}),
  isMobilePlatform: vi.fn(async () => false),
  chooseVaultFolder: vi.fn(async () => null),
  backupVault: vi.fn(),
  listBackups: vi.fn(),
  restoreBackup: vi.fn(async () => {}),
  deleteBackup: vi.fn(async () => {}),
  pruneBackups: vi.fn(async () => 0),
  exportFullLibrary: vi.fn(async () => null),
  importFullLibrary: vi.fn(async () => null),
  saveTextFile: vi.fn(async () => null),
  saveBinaryFile: vi.fn(async () => null),
}));

const dialogMocks = vi.hoisted(() => ({
  confirmDialog: vi.fn(async () => true),
}));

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
vi.mock("../src/storage/vault", () => vaultMocks);
vi.mock("../src/storage/dialog", () => dialogMocks);

function makeLibrary(): Library {
  const book: Book = {
    id: "b1",
    name: "Test",
    root: { nodes: {}, edges: [] },
    nextNum: 1,
    status: "progress",
    pinnedEmojis: [],
  };
  return {
    version: 194,
    currentBookId: "b1",
    books: { b1: book },
    archive: [],
    currentPath: [],
    recentBlocks: [],
    lastEdited: null,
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

const BACKUPS = [
  { name: "rizoma-2026-12-23-161301.riz.json", createdMs: 7, size: 100, path: "C:\\Vault\\backups\\a" },
  { name: "rizoma-2026-12-23-090000.riz.json", createdMs: 6, size: 100, path: "C:\\Vault\\backups\\b" },
  { name: "rizoma-2026-12-22-120000.riz.json", createdMs: 5, size: 100, path: "C:\\Vault\\backups\\c" },
  { name: "rizoma-2026-12-22-110000.riz.json", createdMs: 4, size: 100, path: "C:\\Vault\\backups\\d" },
  { name: "rizoma-2026-12-22-100000.riz.json", createdMs: 3, size: 100, path: "C:\\Vault\\backups\\e" },
  { name: "rizoma-2026-12-21-120000.riz.json", createdMs: 2, size: 100, path: "C:\\Vault\\backups\\f" },
  { name: "rizoma-2026-12-21-110000.riz.json", createdMs: 1, size: 100, path: "C:\\Vault\\backups\\g" },
];

async function flush(): Promise<void> {
  for (let i = 0; i < 30; i++) await Promise.resolve();
}

describe("Панель Vault: бэкапы", () => {
  let app!: App;

  beforeAll(async () => {
    injectDom();
    installPolyfills();
    window.localStorage.setItem("rizoma_locale", "ru");
    window.localStorage.setItem("rizoma_onboarding_done", "1");
    window.localStorage.setItem("rizoma_template_chosen_v1", "1");
    window.localStorage.setItem("rizoma_onboarding_hidden_v1", "1");
    setLocale("ru");
    app = new App();
    await app.init(fakeAdapter(makeLibrary()));
  });

  beforeEach(async () => {
    setLocale("ru");
    if (app.store.isSandbox) app.store.endSandbox();
    vaultMocks.isDesktopVault.mockReturnValue(true);
    vaultMocks.getVaultPath.mockResolvedValue("C:\\Vault");
    vaultMocks.isMobilePlatform.mockResolvedValue(false);
    vaultMocks.listBackups.mockResolvedValue(BACKUPS.map((b) => ({ ...b })));
    vaultMocks.deleteBackup.mockResolvedValue(undefined);
    vaultMocks.pruneBackups.mockResolvedValue(4);
    dialogMocks.confirmDialog.mockReset();
    dialogMocks.confirmDialog.mockResolvedValue(true);
    vaultMocks.deleteBackup.mockClear();
    vaultMocks.pruneBackups.mockClear();
    await app.store.reloadFromDisk();
    app.canvas.render();
  });

  afterAll(() => {
    if (app.store.isSandbox) app.store.endSandbox();
  });

  function openPanel(): Promise<void> {
    app.modals.openVaultPanel();
    return flush();
  }

  function content(): HTMLElement {
    return document.getElementById("modalContent") as HTMLElement;
  }

  it("список закрыт по умолчанию, дни сгруппированы, открыт только самый новый", async () => {
    await openPanel();
    const outer = content().querySelector("details.vault-backups") as HTMLDetailsElement;
    expect(outer).toBeTruthy();
    expect(outer.open).toBe(false);
    const summary = outer.querySelector("summary") as HTMLElement;
    expect(summary.textContent).toBe(t("vault.backupsCount", { count: 7 }));

    summary.click();
    expect(outer.open).toBe(true);
    const days = Array.from(content().querySelectorAll<HTMLDetailsElement>("details.vault-day"));
    expect(days.map((d) => d.dataset.day)).toEqual(["2026-12-23", "2026-12-22", "2026-12-21"]);
    expect(days[0].open).toBe(true);
    expect(days[1].open).toBe(false);
    expect(days[2].open).toBe(false);
  });

  it("отказ в подтверждении не вызывает удаление и prune", async () => {
    dialogMocks.confirmDialog.mockResolvedValue(false);
    await openPanel();
    (content().querySelector("summary") as HTMLElement).click();

    (content().querySelector('[data-act="delete-backup"]') as HTMLElement).click();
    await flush();
    expect(dialogMocks.confirmDialog).toHaveBeenCalled();
    expect(vaultMocks.deleteBackup).not.toHaveBeenCalled();

    (content().querySelector('[data-act="prune-backups"]') as HTMLElement).click();
    await flush();
    expect(vaultMocks.pruneBackups).not.toHaveBeenCalled();
  });

  it("после удаления раскрытие списка и дня сохраняется", async () => {
    await openPanel();
    (content().querySelector("details.vault-backups summary") as HTMLElement).click();
    const newestDay = content().querySelector("details.vault-day") as HTMLDetailsElement;
    expect(newestDay.open).toBe(true);

    const delBtn = newestDay.querySelector('[data-act="delete-backup"]') as HTMLElement;
    const name = delBtn.dataset.name;
    delBtn.click();
    await flush();

    expect(vaultMocks.deleteBackup).toHaveBeenCalledWith(name);
    const outerAfter = content().querySelector("details.vault-backups") as HTMLDetailsElement;
    expect(outerAfter.open).toBe(true);
    const dayAfter = content().querySelector("details.vault-day") as HTMLDetailsElement;
    expect(dayAfter.open).toBe(true);
  });

  it("кнопка prune отключается, когда копий не больше выбранного числа", async () => {
    await openPanel();
    (content().querySelector("summary") as HTMLElement).click();
    const btn = content().querySelector('[data-act="prune-backups"]') as HTMLButtonElement;
    expect(btn.disabled).toBe(false);
    const sel = content().querySelector(".vault-keep-select") as HTMLSelectElement;
    sel.value = "10";
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    expect(sel.value).toBe("10");
    expect((content().querySelector('[data-act="prune-backups"]') as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("в песочнице удаление и prune заблокированы", async () => {
    await app.store.beginSandbox();
    await openPanel();
    (content().querySelector("summary") as HTMLElement).click();
    dialogMocks.confirmDialog.mockClear();

    (content().querySelector('[data-act="delete-backup"]') as HTMLElement).click();
    await flush();
    (content().querySelector('[data-act="prune-backups"]') as HTMLElement).click();
    await flush();

    expect(dialogMocks.confirmDialog).not.toHaveBeenCalled();
    expect(vaultMocks.deleteBackup).not.toHaveBeenCalled();
    expect(vaultMocks.pruneBackups).not.toHaveBeenCalled();
    const toastEl = document.getElementById("toast") as HTMLElement;
    expect(toastEl.textContent).toBe(t("tutorial.blocked"));
  });
});
