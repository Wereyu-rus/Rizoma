import { invoke, isTauri } from "@tauri-apps/api/core";

/** Метаданные одной резервной копии (см. `vault::BackupInfo` в Rust). */
export interface BackupInfo {
  name: string;
  path: string;
  size: number;
  createdMs: number;
}

/**
 * Фасад над Rust-командами Vault (`src-tauri/src/vault.rs`).
 * Используется только в десктопном режиме; в браузере все методы
 * либо не вызываются, либо корректно деградируют через `isDesktopVault()`.
 */
export function isDesktopVault(): boolean {
  return isTauri();
}

export async function getVaultPath(): Promise<string> {
  return invoke<string>("get_vault_path");
}

/** Сбросить WAL и сделать автобэкап при уходе приложения в фон (процесс не закрывается). */
export async function flushVault(): Promise<void> {
  return invoke<void>("flush_vault");
}

let mobilePlatformPromise: Promise<boolean> | null = null;

/** Мобильная цель (Android/iOS): узнаём у Rust, с fallback на User-Agent. */
export async function isMobilePlatform(): Promise<boolean> {
  if (!isTauri()) return false;
  if (!mobilePlatformPromise) {
    mobilePlatformPromise = invoke<boolean>("is_mobile_platform").catch(() => {
      const ua = typeof window !== "undefined" ? window.navigator.userAgent : "";
      return /Android|iPhone|iPad|iPod/i.test(ua);
    });
  }
  return mobilePlatformPromise;
}

export async function chooseVaultFolder(): Promise<string | null> {
  return invoke<string | null>("choose_vault_folder");
}

export async function backupVault(): Promise<BackupInfo> {
  return invoke<BackupInfo>("backup_vault");
}

export async function listBackups(): Promise<BackupInfo[]> {
  return invoke<BackupInfo[]>("list_backups");
}

export async function restoreBackup(path: string): Promise<void> {
  return invoke<void>("restore_backup", { path });
}

export async function deleteBackup(name: string): Promise<void> {
  return invoke<void>("delete_backup", { name });
}

export async function pruneBackups(keep: number): Promise<number> {
  return invoke<number>("prune_backups", { keep });
}

export async function exportFullLibrary(): Promise<string | null> {
  return invoke<string | null>("export_full_library");
}

export async function importFullLibrary(): Promise<string | null> {
  return invoke<string | null>("import_full_library");
}

export async function saveTextFile(
  defaultName: string,
  content: string,
  format: "txt" | "md" | "json",
): Promise<string | null> {
  return invoke<string | null>("save_text_file", {
    defaultName,
    content,
    format,
  });
}

/** Сохранить бинарный файл (EPUB) через нативный диалог сохранения. */
export async function saveBinaryFile(
  defaultName: string,
  data: Uint8Array,
  format: "epub",
): Promise<string | null> {
  return invoke<string | null>("save_binary_file", {
    defaultName,
    data: Array.from(data),
    format,
  });
}
