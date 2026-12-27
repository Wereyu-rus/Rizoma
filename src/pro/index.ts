// Copyright (c) 2026 Wereyu-rus. All rights reserved. Proprietary — see src/pro/LICENSE
import type { App } from "../ui/app";
import { menuExtensions } from "../ui/extensions";
import { createProAccess } from "./access";
import {
  DEFAULT_APPEARANCE,
  applyAppearance,
  loadSavedAppearance,
  normalizeAppearance,
  saveAppearancePreference,
} from "./appearance";
import type { Appearance } from "./appearance";
import { tPro } from "./i18n";
import { openAppearancePanel, openExportPanel, openStatsPanel, openTtsPanel } from "./panel";
import type { ExportPanelDeps, ProPanelDeps } from "./panel";
import { productionRewardedAds } from "./rewarded";
import { isTtsAvailable } from "./tts";

export async function installPro(app: App): Promise<void> {
  const access = createProAccess(productionRewardedAds);
  let saved = await loadSavedAppearance();

  const activeAppearance = (): Appearance =>
    access.isProActive() ? saved : { ...DEFAULT_APPEARANCE };
  const restore = (): void => {
    applyAppearance(activeAppearance());
  };

  let timer: number | null = null;
  const clearTimer = (): void => {
    if (timer !== null && typeof window !== "undefined" && typeof window.clearTimeout === "function") {
      window.clearTimeout(timer);
    }
    timer = null;
  };
  const scheduleExpiry = (): void => {
    clearTimer();
    const status = access.getProStatus();
    if (status.source !== "rewarded_24h" || !status.expiresAt) return;
    const delay = status.expiresAt - Date.now();
    if (
      delay <= 0 ||
      typeof window === "undefined" ||
      typeof window.setTimeout !== "function"
    ) {
      return;
    }
    timer = window.setTimeout(
      () => {
        timer = null;
        restore();
        scheduleExpiry();
      },
      Math.min(delay + 100, 2147483647),
    );
  };

  await access.init();
  restore();
  access.subscribe(() => {
    restore();
    scheduleExpiry();
  });
  scheduleExpiry();

  if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
    document.addEventListener("visibilitychange", () => {
      restore();
      scheduleExpiry();
    });
  }

  const save = async (next: Appearance): Promise<void> => {
    saved = normalizeAppearance(next);
    applyAppearance(saved);
    await saveAppearancePreference(saved);
  };

  const appearanceDeps: ProPanelDeps = {
    app,
    access,
    getSaved: () => saved,
    setSaved: save,
    adAvailable: () => productionRewardedAds.isAvailable(),
    openExport: () => openExportPanel(toolDeps),
    openStats: () => openStatsPanel(toolDeps),
    openTts: () => openTtsPanel(toolDeps),
  };

  const toolDeps: ExportPanelDeps = {
    app,
    access,
    openUnlock: () => openAppearancePanel(appearanceDeps),
  };

  menuExtensions.push({
    icon: "🎨",
    label: () => tPro("menu.appearance"),
    open: () => openAppearancePanel(appearanceDeps),
  });
  menuExtensions.push({
    icon: "📚",
    label: () => tPro("menu.export"),
    open: () => openExportPanel(toolDeps),
    inMenu: false,
  });
  menuExtensions.push({
    icon: "📊",
    label: () => tPro("menu.stats"),
    open: () => openStatsPanel(toolDeps),
    inMenu: false,
    inPage: true,
  });
  menuExtensions.push({
    icon: "🔊",
    label: () => tPro("menu.tts"),
    open: () => openTtsPanel(toolDeps),
    inMenu: false,
    inPage: true,
    inCard: isTtsAvailable(),
  });
}
