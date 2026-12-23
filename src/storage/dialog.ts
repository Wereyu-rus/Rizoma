import { isTauri } from "@tauri-apps/api/core";

/**
 * Подтверждение действия. В десктопе `window.confirm` в WebKitGTK возвращает
 * `true`, не дожидаясь ответа пользователя, поэтому используем нативный диалог
 * из `@tauri-apps/plugin-dialog`; в браузере — обычный `window.confirm`.
 */
export async function confirmDialog(message: string): Promise<boolean> {
  if (isTauri()) {
    try {
      const { confirm } = await import("@tauri-apps/plugin-dialog");
      return await confirm(message);
    } catch {
      // Если нативный плагин недоступен — не роняем промис, используем fallback.
    }
  }
  try {
    return window.confirm(message);
  } catch {
    return false;
  }
}
