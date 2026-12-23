import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyLibrary } from "../domain/library";
import type { Book, Library } from "../domain/types";
import type { IStorageAdapter } from "../storage/IStorageAdapter";
import { Store } from "./store";

function fakeAdapter(save: (lib: Library) => Promise<void>): IStorageAdapter {
  const lib = createEmptyLibrary();
  return {
    init: async () => {},
    loadLibrary: async () => lib,
    reload: async () => lib,
    saveLibrary: save,
    saveNode: async () => {},
    deleteNode: async () => {},
    search: async () => [],
    exportBook: async () => "",
    importBook: async (): Promise<Book> => {
      throw new Error("не используется");
    },
  };
}

describe("Store.doSave — обработка ошибок сохранения (#3)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("window", {
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("уведомляет об ошибке сохранения и делает ретрай", async () => {
    const store = new Store();
    const errors: string[] = [];
    store.onSaveError = (m) => errors.push(m);

    let attempts = 0;
    const adapter = fakeAdapter(async () => {
      attempts += 1;
      throw new Error("FOREIGN KEY constraint failed");
    });

    await store.init(adapter);
    await store.saveNow();

    expect(attempts).toBe(1);
    expect(errors).toEqual(["FOREIGN KEY constraint failed"]);

    // Ретрай с паузой 500 мс.
    await vi.advanceTimersByTimeAsync(500);
    expect(attempts).toBe(2);
    expect(errors).toHaveLength(2);
  });

  it("не бросает исключение наружу и не уведомляет при успехе", async () => {
    const store = new Store();
    const errors: string[] = [];
    store.onSaveError = (m) => errors.push(m);

    let attempts = 0;
    const adapter = fakeAdapter(async () => {
      attempts += 1;
    });

    await store.init(adapter);
    await expect(store.saveNow()).resolves.toBeUndefined();

    expect(attempts).toBe(1);
    expect(errors).toHaveLength(0);
  });
});
