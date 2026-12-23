import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Book, Library } from "../src/domain/types";
import type { IStorageAdapter } from "../src/storage/IStorageAdapter";
import { Store } from "../src/state/store";

function makeLibrary(): Library {
  const book: Book = {
    id: "b1",
    name: "Раздел",
    status: "progress",
    nextNum: 2,
    pinnedEmojis: [],
    root: {
      nodes: {
        n1: { id: "n1", num: 1, text: "исходный", x: 0, y: 0, w: 240, h: 56 },
      },
      edges: [],
    },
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

interface Deferred {
  promise: Promise<void>;
  resolve: () => void;
  reject: (err: Error) => void;
}

function deferred(): Deferred {
  let resolve!: () => void;
  let reject!: (err: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

class RecordingAdapter implements IStorageAdapter {
  lib: Library = makeLibrary();
  snapshots: string[] = [];
  searchSnapshots: string[] = [];
  maxActive = 0;
  active = 0;
  failNext = 0;
  saveHook: ((callIndex: number, snap: string) => Promise<void> | void) | null = null;
  searchHook: (() => Promise<void> | void) | null = null;
  saveIndex = 0;

  async init(): Promise<void> {}
  async loadLibrary(): Promise<Library> {
    return this.lib;
  }
  async reload(): Promise<Library> {
    return this.lib;
  }
  async saveLibrary(lib: Library): Promise<void> {
    const snap = JSON.stringify(lib);
    const idx = this.saveIndex++;
    this.snapshots.push(snap);
    this.active += 1;
    this.maxActive = Math.max(this.maxActive, this.active);
    try {
      if (this.failNext > 0) {
        this.failNext -= 1;
        throw new Error("disk full");
      }
      if (this.saveHook) await this.saveHook(idx, snap);
    } finally {
      this.active -= 1;
    }
  }
  async saveNode(): Promise<void> {}
  async deleteNode(): Promise<void> {}
  async search() {
    if (this.searchHook) await this.searchHook();
    this.searchSnapshots.push(JSON.stringify(this.lib));
    return [];
  }
  async exportBook(): Promise<string> {
    return "";
  }
  async importBook(): Promise<Book> {
    throw new Error("не используется");
  }
}

function installWindow(): void {
  vi.stubGlobal("window", {
    localStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
  });
}

describe("Store — стресс-тест сохранения и flush-and-close", () => {
  beforeEach(() => {
    installWindow();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("сериализует одновременные сохранения и сохраняет последний снимок", async () => {
    const adapter = new RecordingAdapter();
    const firstGate = deferred();
    adapter.saveHook = (idx) => (idx === 0 ? firstGate.promise : undefined);
    const store = new Store();
    await store.init(adapter);

    store.library.books.b1.root.nodes.n1.text = "v1";
    const p1 = store.saveNow();
    // Даём первой записи начаться и захватить снимок v1.
    await Promise.resolve();
    await Promise.resolve();

    store.library.books.b1.root.nodes.n1.text = "v2";
    const p2 = store.saveNow();
    store.library.books.b1.root.nodes.n1.text = "v3 — финал 🌱";
    const p3 = store.saveNow();

    firstGate.resolve();
    await Promise.all([p1, p2, p3]);

    expect(adapter.maxActive).toBe(1);
    expect(adapter.snapshots.length).toBeGreaterThanOrEqual(2);
    const persisted = JSON.parse(adapter.snapshots[adapter.snapshots.length - 1]) as Library;
    expect(persisted.books.b1.root.nodes.n1.text).toBe("v3 — финал 🌱");
    // Более старый снимок не должен оказаться последним.
    expect(adapter.snapshots[0]).toContain("v1");
  });

  it("50 быстрых правок + saveNow (flush-and-close) сохраняют финальное состояние", async () => {
    const adapter = new RecordingAdapter();
    const store = new Store();
    await store.init(adapter);

    for (let i = 0; i < 50; i++) {
      store.library.books.b1.root.nodes.n1.text = `быстрая правка ${i} 😀`;
      store.scheduleSave();
    }
    await store.saveNow();

    expect(adapter.snapshots.length).toBe(1);
    const persisted = JSON.parse(adapter.snapshots[0]) as Library;
    expect(persisted.books.b1.root.nodes.n1.text).toBe("быстрая правка 49 😀");
  });

  it("таймер сохранения, сработавший во время правок, не перезаписывает свежий flush", async () => {
    vi.useFakeTimers();
    installWindow();
    const adapter = new RecordingAdapter();
    const gate = deferred();
    adapter.saveHook = (idx) => (idx === 0 ? gate.promise : undefined);
    const store = new Store();
    await store.init(adapter);

    store.library.books.b1.root.nodes.n1.text = "v0";
    store.scheduleSave();
    await vi.advanceTimersByTimeAsync(400);
    expect(adapter.snapshots.length).toBe(1);
    expect(adapter.snapshots[0]).toContain("v0");

    store.library.books.b1.root.nodes.n1.text = "v1";
    store.scheduleSave();
    store.library.books.b1.root.nodes.n1.text = "v2 закрытие окна";
    const closePromise = store.saveNow();

    gate.resolve();
    await closePromise;
    await vi.advanceTimersByTimeAsync(1000);

    expect(adapter.maxActive).toBe(1);
    const persisted = JSON.parse(adapter.snapshots[adapter.snapshots.length - 1]) as Library;
    expect(persisted.books.b1.root.nodes.n1.text).toBe("v2 закрытие окна");
  });

  it("ошибка сохранения уведомляет, ретраит и не приводит к unhandled rejection", async () => {
    vi.useFakeTimers();
    installWindow();
    const adapter = new RecordingAdapter();
    adapter.failNext = 1;
    const store = new Store();
    const errors: string[] = [];
    store.onSaveError = (m) => errors.push(m);
    await store.init(adapter);

    store.library.books.b1.root.nodes.n1.text = "новая";
    store.scheduleSave();
    await vi.advanceTimersByTimeAsync(400);
    expect(adapter.snapshots.length).toBe(1);
    expect(errors).toEqual(["disk full"]);

    await vi.advanceTimersByTimeAsync(500);
    expect(adapter.snapshots.length).toBe(2);
    expect(errors).toHaveLength(1);
    const persisted = JSON.parse(adapter.snapshots[1]) as Library;
    expect(persisted.books.b1.root.nodes.n1.text).toBe("новая");
  });

  it("Store.search сбрасывает отложенное сохранение до запроса во FTS5", async () => {
    const adapter = new RecordingAdapter();
    const store = new Store();
    await store.init(adapter);

    store.library.books.b1.root.nodes.n1.text = "нужно найти сразу";
    store.scheduleSave();
    await store.search({ text: "найти", scope: "all" });

    expect(adapter.snapshots.length).toBe(1);
    expect(adapter.searchSnapshots.length).toBe(1);
    expect(adapter.searchSnapshots[0]).toContain("нужно найти сразу");
  });

  it("Store.search дожидается уже идущего сохранения", async () => {
    const adapter = new RecordingAdapter();
    const gate = deferred();
    adapter.saveHook = (idx) => (idx === 0 ? gate.promise : undefined);
    adapter.searchHook = () => Promise.resolve();
    const store = new Store();
    await store.init(adapter);

    store.library.books.b1.root.nodes.n1.text = "жду запись";
    const pSave = store.saveNow();
    await Promise.resolve();
    await Promise.resolve();
    const pSearch = store.search({ text: "жду", scope: "all" });

    gate.resolve();
    await pSave;
    await pSearch;

    expect(adapter.searchSnapshots[adapter.searchSnapshots.length - 1]).toContain("жду запись");
  });
});

describe("Store — восстановление вложенного пути и view", () => {
  beforeEach(() => {
    installWindow();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("санитизирует currentPath и берёт view текущего уровня, а не корня", async () => {
    const adapter = new RecordingAdapter();
    adapter.lib.books.b1.root.nodes.n1.child = {
      nodes: {
        c1: { id: "c1", num: 2, text: "внутри", x: 0, y: 0, w: 240, h: 56 },
      },
      edges: [],
      view: { x: 7, y: 8, z: 2 },
    };
    adapter.lib.books.b1.root.view = { x: 1, y: 2, z: 1 };
    adapter.lib.currentPath = ["n1", "missing-node"];
    const store = new Store();
    await store.init(adapter);
    expect(store.path).toEqual(["n1"]);
    expect(store.view).toEqual({ x: 7, y: 8, z: 2 });
    expect(store.currentGraph().nodes.c1).toBeTruthy();
  });
});

describe("Store — защита от устаревших выборок", () => {
  beforeEach(() => {
    installWindow();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("archiveSelection/copySelection игнорируют исчезнувшие id без падения", async () => {
    const adapter = new RecordingAdapter();
    const store = new Store();
    await store.init(adapter);
    store.isSelectMode = true;
    store.selectedNodes.add("missing-id");
    expect(store.copySelection()).toBe(0);
    expect(store.archiveSelection()).toBe("");
  });
});
