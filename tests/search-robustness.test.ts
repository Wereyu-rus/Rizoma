import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { STORAGE_KEY } from "../src/domain/constants";
import type { Library, Node } from "../src/domain/types";
import { BrowserStorageAdapter, type StorageLike } from "../src/storage/BrowserStorageAdapter";
import { TauriStorageAdapter } from "../src/storage/TauriStorageAdapter";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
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

function node(id: string, num: number, text: string): Node {
  return { id, num, text, x: 0, y: 0, w: 240, h: 56 };
}

function makeLib(): Library {
  return {
    version: 194,
    currentBookId: "b1",
    books: {
      b1: {
        id: "b1",
        name: "Тест",
        status: "progress",
        nextNum: 16,
        pinnedEmojis: [],
        root: {
          nodes: {
            n1: node("n1", 1, "Конфликт героев в сюжете"),
            n15: node("n15", 15, "Пятнадцатый блок"),
            nText: node("nText", 3, "В тексте написано 15 и #15, но это не номер"),
            nYod: node("nYod", 4, "Йод и подъём наверх"),
            nSpecial: node("nSpecial", 5, 'AND OR NOT "кавычки" * (скобки) C++ foo-bar'),
          },
          edges: [],
        },
      },
    },
    archive: [],
    currentPath: [],
    recentBlocks: [],
    lastEdited: null,
  };
}

async function makeBrowserAdapter(): Promise<BrowserStorageAdapter> {
  const storage = new MemoryStorage();
  storage.setItem(STORAGE_KEY, JSON.stringify(makeLib()));
  const adapter = new BrowserStorageAdapter(storage);
  const lib = await adapter.loadLibrary();
  // normalizeLibrary перенумеровала узлы; возвращаем узлу n15 номер 15.
  lib.books.b1.root.nodes.n15.num = 15;
  await adapter.saveLibrary(lib);
  return adapter;
}

describe("BrowserStorageAdapter — устойчивость поиска", () => {
  it("роутинг номеров: #15 — строго номер, 15 — номер ИЛИ текст", async () => {
    const adapter = await makeBrowserAdapter();

    const exact = await adapter.search({ text: "#15", scope: "all" });
    expect(exact.map((r) => r.nodeId)).toEqual(["n15"]);

    const bare = await adapter.search({ text: "15", scope: "all" });
    expect(bare.map((r) => r.nodeId).sort()).toEqual(["n15", "nText"]);

    // #99 не существует как номер, и текст с «#15» не должен подхватываться.
    const missing = await adapter.search({ text: "#99", scope: "all" });
    expect(missing).toEqual([]);
  });

  it("кириллица ищется регистронезависимо в любом регистре", async () => {
    const adapter = await makeBrowserAdapter();
    for (const q of ["КОНФЛИКТ", "конфликт", "Конфликт"]) {
      const res = await adapter.search({ text: q, scope: "all" });
      expect(res.map((r) => r.nodeId), q).toEqual(["n1"]);
    }
  });

  it("поиск по фразе из нескольких слов", async () => {
    const adapter = await makeBrowserAdapter();
    for (const q of ["конфликт героев", "героев в сюжете", "КОНФЛИКТ ГЕРОЕВ В СЮЖЕТЕ"]) {
      const res = await adapter.search({ text: q, scope: "all" });
      expect(res.map((r) => r.nodeId), q).toEqual(["n1"]);
    }
  });

  it("нормализация NFD -> NFC для мобильного ввода", async () => {
    const adapter = await makeBrowserAdapter();
    const nfdLower = "йод".normalize("NFD");
    const nfdUpper = "ЙОД".normalize("NFD");
    expect(nfdLower).not.toBe("йод");
    expect(nfdLower.normalize("NFC")).toBe("йод");

    const lower = await adapter.search({ text: nfdLower, scope: "all" });
    expect(lower.map((r) => r.nodeId)).toEqual(["nYod"]);
    const upper = await adapter.search({ text: nfdUpper, scope: "all" });
    expect(upper.map((r) => r.nodeId)).toEqual(["nYod"]);
  });

  it("спецсимволы и FTS5-операторы не ломают поиск", async () => {
    const adapter = await makeBrowserAdapter();
    const queries = [
      '"', // кавычка внутри запроса
      '"кавычки"',
      "*",
      "(",
      ")",
      "(скобки)",
      "AND",
      "OR",
      "NOT",
      "C++",
      "foo-bar",
    ];
    for (const q of queries) {
      const res = await adapter.search({ text: q, scope: "all" });
      expect(res.map((r) => r.nodeId), q).toContain("nSpecial");
    }
  });
});

interface TauriState {
  raw: string;
  search: (text: string) => unknown;
  calls: { cmd: string; args?: Record<string, unknown> }[];
}

let tState: TauriState;

function installInvoke(): void {
  (invoke as Mock).mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
    tState.calls.push({ cmd, args });
    switch (cmd) {
      case "migrate":
        return undefined;
      case "load_library":
        return tState.raw;
      case "save_library":
        tState.raw = String(args?.json ?? "");
        return undefined;
      case "search_nodes":
        return tState.search(String(args?.text ?? ""));
      default:
        throw new Error("unexpected command: " + cmd);
    }
  });
}

async function makeTauriAdapter(): Promise<TauriStorageAdapter> {
  const adapter = new TauriStorageAdapter();
  await adapter.init();
  return adapter;
}

describe("TauriStorageAdapter — IPC-устойчивость поиска", () => {
  beforeEach(() => {
    tState = {
      raw: JSON.stringify(makeLib()),
      search: () => [],
      calls: [],
    };
    installInvoke();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it("принимает JSON-строку от Rust IPC (регрессия бага сериализации)", async () => {
    tState.search = () => JSON.stringify([{ nodeId: "n1", bookId: "b1" }]);
    const adapter = await makeTauriAdapter();
    const res = await adapter.search({ text: "конфликт", scope: "all" });
    expect(res.map((r) => r.nodeId)).toEqual(["n1"]);
  });

  it("принимает массив от Rust IPC (обратная совместимость)", async () => {
    tState.search = () => [{ nodeId: "n1", bookId: "b1" }];
    const adapter = await makeTauriAdapter();
    const res = await adapter.search({ text: "конфликт", scope: "all" });
    expect(res.map((r) => r.nodeId)).toEqual(["n1"]);
  });

  it("нормализует NFD-запрос в NFC перед отправкой в IPC и находит узел", async () => {
    const nfd = "Йод".normalize("NFD");
    expect(nfd.normalize("NFC")).toBe("Йод");
    tState.search = (text) => (text === "Йод" ? [{ nodeId: "nYod", bookId: "b1" }] : []);
    const adapter = await makeTauriAdapter();
    const res = await adapter.search({ text: nfd + "  ", scope: "all" });
    expect(res.map((r) => r.nodeId)).toEqual(["nYod"]);
    const call = tState.calls.filter((c) => c.cmd === "search_nodes").pop();
    expect(call?.args?.text).toBe("Йод");
  });

  it("логирует ошибку IPC и возвращает пустой результат вместо падения", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    tState.search = () => {
      throw new Error("ipc failure");
    };
    const adapter = await makeTauriAdapter();
    const res = await adapter.search({ text: "конфликт", scope: "all" });
    expect(res).toEqual([]);
    expect(errSpy).toHaveBeenCalled();
  });
});
