import { isTauri } from "@tauri-apps/api/core";
import { BrowserStorageAdapter } from "./BrowserStorageAdapter";
import type { IStorageAdapter } from "./IStorageAdapter";

/**
 * Автоматический выбор адаптера хранилища по среде исполнения:
 * внутри Tauri — SQLite/FTS5 через IPC, в браузере — localStorage.
 */
export async function createStorageAdapter(): Promise<IStorageAdapter> {
  if (isTauri()) {
    const { TauriStorageAdapter } = await import("./TauriStorageAdapter");
    return new TauriStorageAdapter();
  }
  return new BrowserStorageAdapter();
}
