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
import { openFindReplacePanel } from "./findReplacePanel";
import { openScenePanel } from "./scenePanel";
import { isTtsAvailable } from "./tts";
import { openWikiPanel } from "./wikiPanel";

export async function installPro(app: App): Promise<void> {
  const access = createProAccess();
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
  let touchTimer: number | null = null;
  const clearTouchTimer = (): void => {
    if (
      touchTimer !== null &&
      typeof window !== "undefined" &&
      typeof window.clearInterval === "function"
    ) {
      window.clearInterval(touchTimer);
    }
    touchTimer = null;
  };
  const syncTouchTimer = (): void => {
    clearTouchTimer();
    const status = access.getProStatus();
    if (!status.active || status.source !== "trial_24h") return;
    if (
      typeof window === "undefined" ||
      typeof window.setInterval !== "function"
    ) {
      return;
    }
    touchTimer = window.setInterval(
      () => {
        void access.touch().then(() => {
          restore();
          scheduleExpiry();
        });
      },
      10 * 60 * 1000,
    );
  };
  const scheduleExpiry = (): void => {
    clearTimer();
    const status = access.getProStatus();
    if (!status.active || !status.expiresAt) return;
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
        syncTouchTimer();
      },
      Math.min(delay + 100, 2147483647),
    );
  };
  const refresh = (): void => {
    restore();
    scheduleExpiry();
    syncTouchTimer();
  };

  await access.init();
  await access.touch();
  refresh();
  access.subscribe(refresh);

  if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
    document.addEventListener("visibilitychange", () => {
      void access
        .touch()
        .catch(() => {})
        .then(() => {
          refresh();
        });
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
    openExport: () => openExportPanel(toolDeps),
    openStats: () => openStatsPanel(toolDeps),
    openTts: () => openTtsPanel(toolDeps),
    openWiki: () => openWikiPanel(toolDeps),
    openReplace: () => openFindReplacePanel(toolDeps),
    openVersions: () => openScenePanel(toolDeps),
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
  menuExtensions.push({
    icon: "📖",
    label: () => tPro("menu.wiki"),
    open: () => openWikiPanel(toolDeps),
    inMenu: false,
    inPage: true,
  });
  menuExtensions.push({
    icon: "🔁",
    label: () => tPro("menu.replace"),
    open: () => openFindReplacePanel(toolDeps),
    inMenu: false,
    inPage: true,
  });
  menuExtensions.push({
    icon: "🎬",
    label: () => tPro("menu.versions"),
    open: () => openScenePanel(toolDeps),
    inMenu: false,
    inPage: true,
    inCard: true,
  });
}
