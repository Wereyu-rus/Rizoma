// Copyright (c) 2026 Wereyu-rus. All rights reserved. Proprietary — see src/pro/LICENSE
import { sanitizeFileName } from "../domain/exportText";
import { getLocale } from "../i18n";
import { confirmDialog } from "../storage/dialog";
import * as vault from "../storage/vault";
import type { App } from "../ui/app";
import { escapeHtml, toast } from "../ui/dom";
import { requirePro } from "./access";
import type { ProAccessProvider } from "./access";
import {
  DEFAULT_APPEARANCE,
  FONT_IDS,
  THEME_IDS,
  applyAppearance,
  clampNoteSize,
  createAppearancePreview,
  normalizeAppearance,
} from "./appearance";
import type { Appearance, FontId, ThemeId } from "./appearance";
import { renderBookPreviewHtml } from "./export/bookHtml";
import { buildEpub } from "./export/epub";
import { printBook } from "./export/print";
import { tPro } from "./i18n";
import type { ProTranslationKey } from "./i18n";
import { readLicenseKey } from "./licenseKey";
import { collectStats, previewNumber } from "./stats";
import type { TextStats } from "./stats";
import { createTts, isTtsAvailable, speechParagraphs } from "./tts";
import type { TtsRate, TtsState } from "./tts";

function featureSvg(inner: string): string {
  return (
    '<svg class="pro-feature-svg" viewBox="0 0 24 24" width="22" height="22" fill="none" ' +
    'stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" ' +
    'aria-hidden="true">' +
    inner +
    "</svg>"
  );
}

const FEATURES: Array<{ key: string; icon: string; title: ProTranslationKey; sub: ProTranslationKey }> = [
  {
    key: "themes",
    icon: featureSvg('<circle cx="12" cy="12" r="9"/><circle cx="8.5" cy="10" r="1"/><circle cx="15.5" cy="10" r="1"/><circle cx="12" cy="15" r="1"/>'),
    title: "feat.themes.title",
    sub: "feat.themes.sub",
  },
  {
    key: "fonts",
    icon: featureSvg('<path d="M5 19L12 5l7 14"/><path d="M8 14h8"/>'),
    title: "feat.fonts.title",
    sub: "feat.fonts.sub",
  },
  {
    key: "epub",
    icon: featureSvg('<path d="M5 4h10a4 4 0 0 1 4 4v12H9a4 4 0 0 1-4-4z"/><path d="M5 16a4 4 0 0 1 4-4h10"/>'),
    title: "feat.epub.title",
    sub: "feat.epub.sub",
  },
  {
    key: "pdf",
    icon: featureSvg('<path d="M7 9V4h10v5"/><rect x="4" y="9" width="16" height="8" rx="2"/><path d="M7 14h10v6H7z"/>'),
    title: "feat.pdf.title",
    sub: "feat.pdf.sub",
  },
  {
    key: "stats",
    icon: featureSvg('<path d="M5 20V10"/><path d="M12 20V4"/><path d="M19 20v-7"/><path d="M3 20h18"/>'),
    title: "feat.stats.title",
    sub: "feat.stats.sub",
  },
  {
    key: "tts",
    icon: featureSvg('<path d="M4 10v4h4l5 4V6l-5 4z"/><path d="M16 9a4 4 0 0 1 0 6"/><path d="M18.5 6.5a8 8 0 0 1 0 11"/>'),
    title: "feat.tts.title",
    sub: "feat.tts.sub",
  },
  {
    key: "wiki",
    icon: featureSvg('<path d="M4 5h7a3 3 0 0 1 3 3v11a2 2 0 0 0-2-2H4z"/><path d="M20 5h-6a3 3 0 0 0-3 3v11a2 2 0 0 1 2-2h7z"/><path d="M7 9h4"/><path d="M13 9h4"/>'),
    title: "feat.wiki.title",
    sub: "feat.wiki.sub",
  },
  {
    key: "replace",
    icon: featureSvg('<path d="M4 7h10"/><path d="M11 4l3 3-3 3"/><path d="M20 17H10"/><path d="M13 14l-3 3 3 3"/>'),
    title: "feat.replace.title",
    sub: "feat.replace.sub",
  },
  {
    key: "versions",
    icon: featureSvg('<path d="M12 4l8 4-8 4-8-4z"/><path d="M4 12l8 4 8-4"/><path d="M4 16l8 4 8-4"/>'),
    title: "feat.versions.title",
    sub: "feat.versions.sub",
  },
];

/** Чистая функция: сетка возможностей Pro с inline SVG и пометкой недоступного TTS. */
export function buildFeatureGridHtml(ttsAvailable: boolean): string {
  const cards = FEATURES.map((f) => {
    const unavailable = f.key === "tts" && !ttsAvailable;
    return (
      '<button type="button" class="pro-feature' +
      (unavailable ? " unavailable" : "") +
      '" data-feature="' +
      f.key +
      '"' +
      (unavailable ? " disabled" : "") +
      ">" +
      '<span class="pro-feature-icon">' +
      f.icon +
      "</span>" +
      '<span class="pro-feature-title">' +
      escapeHtml(tPro(f.title)) +
      "</span>" +
      '<span class="pro-feature-sub">' +
      escapeHtml(tPro(f.sub)) +
      "</span>" +
      (unavailable
        ? '<span class="pro-feature-warn">' +
          escapeHtml(tPro("feat.ttsUnavailable")) +
          "</span>"
        : "") +
      "</button>"
    );
  }).join("");
  return '<div class="pro-feature-grid">' + cards + "</div>";
}

export interface ProPanelDeps {
  app: App;
  access: ProAccessProvider;
  getSaved(): Appearance;
  setSaved(next: Appearance): Promise<void>;
  openExport(): void;
  openStats(): void;
  openTts(): void;
  openWiki(): void;
  openReplace(): void;
  openVersions(): void;
}

function formatExpiry(ms: number): string {
  if (!ms) return "";
  try {
    const locale = getLocale() === "ru" ? "ru-RU" : "en-US";
    return new Date(ms).toLocaleString(locale, {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return new Date(ms).toISOString();
  }
}

function isCryptoUnavailableError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /WebCrypto|crypto\.subtle/i.test(message);
}

export function openAppearancePanel(deps: ProPanelDeps): void {
  const { app, access } = deps;
  const initiallyPro = access.isProActive();
  let current: Appearance = initiallyPro
    ? normalizeAppearance(deps.getSaved())
    : { ...DEFAULT_APPEARANCE };
  const preview = createAppearancePreview(current, applyAppearance);
  let previewTouched = false;
  let keyDraft = "";
  let error = "";
  let busy = false;
  let rendering = false;

  const fontOptions = (selected: FontId): string =>
    FONT_IDS.map(
      (id) =>
        '<option value="' +
        id +
        '"' +
        (selected === id ? " selected" : "") +
        ">" +
        escapeHtml(tPro(("font." + id) as ProTranslationKey)) +
        "</option>",
    ).join("");

  const buildStatusHtml = (): string => {
    const status = access.getProStatus();
    const trialState = access.getTrialState();
    let html = "";
    if (status.active) {
      const label =
        status.source === "offline_key"
          ? tPro("pro.activeKey")
          : tPro("pro.activeTrial", { time: formatExpiry(status.expiresAt ?? 0) });
      html +=
        '<div class="pro-status active"><span class="pro-dot"></span>' +
        escapeHtml(label) +
        "</div>";
    } else {
      html +=
        '<div class="pro-status"><span class="pro-dot"></span>' +
        escapeHtml(tPro("pro.inactive")) +
        "</div>";
      if (status.expiredKey) {
        html += '<div class="pro-error">' + escapeHtml(tPro("pro.keyExpired")) + "</div>";
      }
      html +=
        '<p class="pro-hint">' +
        escapeHtml(tPro("panel.proHint")) +
        "</p>";
    }
    if (status.source !== "offline_key") {
      html +=
        '<div class="pro-key-row">' +
        '<input class="pro-key-input" id="proKeyInput" type="text" value="' +
        escapeHtml(keyDraft) +
        '" placeholder="' +
        escapeHtml(tPro("key.placeholder")) +
        '" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false">' +
        '<button type="button" class="tool pro-activate" data-act="activate"' +
        (busy ? " disabled" : "") +
        ">" +
        escapeHtml(tPro("key.activate")) +
        "</button>" +
        "</div>";
      if (trialState === "available") {
        html +=
          '<button type="button" class="tool pro-trial-btn" data-act="trial-start"' +
          (busy ? " disabled" : "") +
          ">" +
          escapeHtml(tPro("trial.button")) +
          "</button>" +
          '<p class="pro-hint pro-trial-sub">' +
          escapeHtml(tPro("trial.sub")) +
          "</p>";
      } else if (trialState === "used") {
        html +=
          '<p class="pro-hint pro-trial-used">' +
          escapeHtml(tPro("trial.used")) +
          "</p>";
      }
    }
    if (error) {
      html += '<div class="pro-error">' + escapeHtml(error) + "</div>";
    }
    return html;
  };

  const buildToolsHtml = (): string => {
    const ttsAvailable = isTtsAvailable();
    return (
      '<div class="pro-section pro-tools-section">' +
      '<div class="pro-label">' +
      escapeHtml(tPro("panel.tools")) +
      "</div>" +
      '<div class="pro-tools">' +
      '<button type="button" class="tool pro-tool-btn" data-act="open-export">' +
      escapeHtml(tPro("tools.export")) +
      "</button>" +
      '<button type="button" class="tool pro-tool-btn" data-act="open-stats">' +
      escapeHtml(tPro("tools.stats")) +
      "</button>" +
      '<button type="button" class="tool pro-tool-btn" data-act="open-tts"' +
      (ttsAvailable ? "" : " disabled") +
      ">" +
      escapeHtml(tPro("tools.tts")) +
      "</button>" +
      '<button type="button" class="tool pro-tool-btn" data-act="open-wiki">' +
      escapeHtml(tPro("tools.wiki")) +
      "</button>" +
      '<button type="button" class="tool pro-tool-btn" data-act="open-replace">' +
      escapeHtml(tPro("tools.replace")) +
      "</button>" +
      '<button type="button" class="tool pro-tool-btn" data-act="open-versions">' +
      escapeHtml(tPro("tools.versions")) +
      "</button>" +
      "</div>" +
      (ttsAvailable
        ? ""
        : '<p class="pro-tool-note">' +
          escapeHtml(tPro("feat.ttsUnavailable")) +
          "</p>") +
      "</div>"
    );
  };

  const buildHtml = (): string => {
    const themeButtons = THEME_IDS.map(
      (id) =>
        '<button type="button" class="pro-theme' +
        (current.theme === id ? " active" : "") +
        '" data-pro-theme="' +
        id +
        '">' +
        '<span class="pro-swatch" data-swatch="' +
        id +
        '"></span>' +
        "<span>" +
        escapeHtml(tPro(("theme." + id) as ProTranslationKey)) +
        "</span>" +
        "</button>",
    ).join("");
    return (
      '<div class="modal-header"><h2>' +
      escapeHtml(tPro("panel.title")) +
      '</h2><button class="modal-close" data-act="close">×</button></div>' +
      buildToolsHtml() +
      '<div class="pro-section" id="proSettingsAnchor">' +
      '<div class="pro-label">' +
      escapeHtml(tPro("panel.theme")) +
      "</div>" +
      '<div class="pro-themes">' +
      themeButtons +
      "</div>" +
      "</div>" +
      '<div class="pro-grid">' +
      '<label class="pro-field"><span>' +
      escapeHtml(tPro("panel.uiFont")) +
      '</span><select class="pro-select" data-pro-ui-font>' +
      fontOptions(current.uiFont) +
      "</select></label>" +
      '<label class="pro-field"><span>' +
      escapeHtml(tPro("panel.noteFont")) +
      '</span><select class="pro-select" data-pro-note-font>' +
      fontOptions(current.noteFont) +
      "</select></label>" +
      "</div>" +
      '<label class="pro-field pro-size"><span>' +
      escapeHtml(tPro("panel.noteSize")) +
      ': <b id="proSizeValue">' +
      current.noteSize +
      "</b> px</span>" +
      '<input type="range" min="13" max="28" step="1" value="' +
      current.noteSize +
      '" data-pro-note-size></label>' +
      '<div class="pro-preview">' +
      '<div class="pro-preview-label">' +
      escapeHtml(tPro("panel.preview")) +
      "</div>" +
      '<div class="pro-preview-text">' +
      escapeHtml(tPro("panel.previewText")) +
      "</div>" +
      "</div>" +
      '<div class="pro-section pro-pro-section">' +
      '<div class="pro-label">' +
      escapeHtml(tPro("panel.pro")) +
      "</div>" +
      buildFeatureGridHtml(isTtsAvailable()) +
      buildStatusHtml() +
      "</div>" +
      '<div class="pro-footer"><button type="button" class="tool" data-act="close">' +
      escapeHtml(tPro("panel.close")) +
      "</button></div>"
    );
  };

  const applyCurrent = (next: Appearance, persist: boolean): void => {
    current = normalizeAppearance(next);
    if (access.isProActive()) {
      applyAppearance(current);
      if (persist) {
        void deps.setSaved(current).catch((err: unknown) => {
          console.error("[pro] save appearance error:", err);
        });
      }
    } else {
      previewTouched = true;
      preview.preview(current);
    }
  };

  const promoteAfterActivation = async (): Promise<void> => {
    if (previewTouched) {
      previewTouched = false;
      current = normalizeAppearance(current);
      applyAppearance(current);
      await deps.setSaved(current);
    } else {
      current = normalizeAppearance(deps.getSaved());
      applyAppearance(current);
    }
  };

  const activateKey = async (): Promise<void> => {
    if (busy) return;
    const key = keyDraft.trim();
    if (!key) {
      error = tPro("key.empty");
      render();
      return;
    }
    busy = true;
    error = "";
    try {
      const ok = await access.activateKey(key);
      busy = false;
      if (!ok) {
        const info = await readLicenseKey(key).catch(() => null);
        if (info && info.expiresAt !== null && info.expiresAt <= Date.now()) {
          error = tPro("pro.keyExpired");
        } else {
          error = tPro("key.invalid");
        }
        render();
        return;
      }
      keyDraft = "";
      await promoteAfterActivation();
      render();
    } catch (err) {
      busy = false;
      error = isCryptoUnavailableError(err)
        ? tPro("key.cryptoUnavailable")
        : err instanceof Error
          ? err.message
          : String(err);
      render();
    }
  };

  const startTrial = async (): Promise<void> => {
    if (busy) return;
    busy = true;
    error = "";
    let confirmed = false;
    try {
      confirmed = await confirmDialog(tPro("trial.confirm"));
    } catch {
      confirmed = false;
    }
    if (!confirmed) {
      busy = false;
      return;
    }
    try {
      const result = await access.activateTrial();
      busy = false;
      if (result === "used") {
        error = tPro("trial.used");
        render();
        return;
      }
      if (result === "failed") {
        error = tPro("trial.failed");
        render();
        return;
      }
      await promoteAfterActivation();
      render();
    } catch (err) {
      busy = false;
      error = err instanceof Error ? err.message : String(err);
      render();
    }
  };

  const onClose = (): void => {
    if (rendering) return;
    document.getElementById("modalOverlay")?.classList.remove("pro-overlay");
    document.getElementById("modalContent")?.classList.remove("pro-panel");
    if (!access.isProActive()) {
      preview.cancel();
      previewTouched = false;
    }
  };

  const wireContent = (content: HTMLElement): void => {
    content.onclick = (e) => {
      const target = e.target as HTMLElement;
      if (target.closest('[data-act="close"]')) {
        app.modals.closeModal();
        return;
      }
      const themeBtn = target.closest("[data-pro-theme]") as HTMLElement | null;
      if (themeBtn) {
        const theme = themeBtn.dataset.proTheme as ThemeId | undefined;
        if (theme) applyCurrent({ ...current, theme }, true);
        render();
        return;
      }
      const featureBtn = target.closest("[data-feature]") as HTMLElement | null;
      if (featureBtn) {
        const key = featureBtn.dataset.feature;
        if (key === "themes" || key === "fonts") {
          document
            .getElementById("proSettingsAnchor")
            ?.scrollIntoView({ behavior: "smooth", block: "start" });
          return;
        }
        if (key === "epub" || key === "pdf") {
          app.modals.closeModal();
          deps.openExport();
          return;
        }
        if (key === "stats") {
          app.modals.closeModal();
          deps.openStats();
          return;
        }
        if (key === "tts") {
          if (!isTtsAvailable()) return;
          app.modals.closeModal();
          deps.openTts();
          return;
        }
        if (key === "wiki") {
          app.modals.closeModal();
          deps.openWiki();
          return;
        }
        if (key === "replace") {
          app.modals.closeModal();
          deps.openReplace();
          return;
        }
        if (key === "versions") {
          app.modals.closeModal();
          deps.openVersions();
          return;
        }
      }
      if (target.closest('[data-act="open-export"]')) {
        app.modals.closeModal();
        deps.openExport();
        return;
      }
      if (target.closest('[data-act="open-stats"]')) {
        app.modals.closeModal();
        deps.openStats();
        return;
      }
      if (target.closest('[data-act="open-tts"]')) {
        if (!isTtsAvailable()) return;
        app.modals.closeModal();
        deps.openTts();
        return;
      }
      if (target.closest('[data-act="open-wiki"]')) {
        app.modals.closeModal();
        deps.openWiki();
        return;
      }
      if (target.closest('[data-act="open-replace"]')) {
        app.modals.closeModal();
        deps.openReplace();
        return;
      }
      if (target.closest('[data-act="open-versions"]')) {
        app.modals.closeModal();
        deps.openVersions();
        return;
      }
      if (target.closest('[data-act="activate"]')) {
        void activateKey();
        return;
      }
      if (target.closest('[data-act="trial-start"]')) {
        void startTrial();
      }
    };
    content.onchange = (e) => {
      const target = e.target as HTMLElement;
      if (target.matches("[data-pro-ui-font]")) {
        const value = (target as HTMLSelectElement).value as FontId;
        applyCurrent({ ...current, uiFont: value }, true);
        render();
        return;
      }
      if (target.matches("[data-pro-note-font]")) {
        const value = (target as HTMLSelectElement).value as FontId;
        applyCurrent({ ...current, noteFont: value }, true);
        render();
        return;
      }
      if (target.matches("[data-pro-note-size]") && access.isProActive()) {
        void deps.setSaved(current).catch((err: unknown) => {
          console.error("[pro] save appearance error:", err);
        });
      }
    };
    content.oninput = (e) => {
      const target = e.target as HTMLInputElement;
      if (target.id === "proKeyInput") {
        keyDraft = target.value;
        return;
      }
      if (target.matches("[data-pro-note-size]")) {
        const size = clampNoteSize(Number(target.value));
        applyCurrent({ ...current, noteSize: size }, false);
        const label = document.getElementById("proSizeValue");
        if (label) label.textContent = String(size);
      }
    };
    content.onkeydown = (e) => {
      const target = e.target as HTMLElement;
      if (target.id === "proKeyInput" && e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        void activateKey();
      }
    };
  };

  function render(): void {
    rendering = true;
    try {
      app.modals.openModal(buildHtml(), { onClose, refresh: render });
      document.getElementById("modalOverlay")?.classList.add("pro-overlay");
      const content = document.getElementById("modalContent");
      if (content) {
        content.classList.add("pro-panel");
        wireContent(content);
      }
    } finally {
      rendering = false;
    }
  }

  render();
}

export interface ExportPanelDeps {
  app: App;
  access: ProAccessProvider;
  openUnlock(): void;
}

/** Панель экспорта книги: EPUB и печать/PDF для Pro, превью первой главы без Pro. */
export function openExportPanel(deps: ExportPanelDeps): void {
  const { app, access } = deps;
  let busy = false;
  let error = "";
  let mobile = false;
  let rendering = false;

  void vault
    .isMobilePlatform()
    .then((value) => {
      if (value && !mobile) {
        mobile = true;
        const content = document.getElementById("modalContent");
        if (app.modals.isOpen() && content?.classList.contains("export-panel")) render();
      }
    })
    .catch(() => {
      mobile = false;
    });

  const exportEpub = async (): Promise<void> => {
    if (busy) return;
    const book = app.store.currentBook();
    if (!book) return;
    busy = true;
    error = "";
    render();
    try {
      const bytes = buildEpub(book, getLocale());
      const name = sanitizeFileName(book.name) + ".epub";
      if (vault.isDesktopVault()) {
        const path = await vault.saveBinaryFile(name, bytes, "epub");
        if (path) toast(tPro("export.saved", { path }), 2400);
      } else {
        const blob = new Blob([new Uint8Array(bytes)], { type: "application/epub+zip" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = name;
        a.click();
        window.setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        toast(tPro("export.downloaded"), 2000);
      }
    } catch (err) {
      error = tPro("export.error", {
        message: err instanceof Error ? err.message : String(err),
      });
    }
    busy = false;
    render();
  };

  const buildHtml = (): string => {
    const book = app.store.currentBook();
    let html =
      '<div class="modal-header"><h2>' +
      escapeHtml(tPro("export.title")) +
      '</h2><button class="modal-close" data-act="close">×</button></div>';
    if (!book) {
      html += '<div class="search-empty">' + escapeHtml(tPro("export.noBook")) + "</div>";
    } else {
      html +=
        '<div class="export-book-name">' + escapeHtml(book.name || "Rizoma") + "</div>";
      if (access.isProActive()) {
        html += '<div class="export-actions">';
        html +=
          '<button type="button" class="tool" data-act="export-epub"' +
          (busy ? " disabled" : "") +
          ">" +
          escapeHtml(tPro("export.epub")) +
          "</button>";
        if (!mobile) {
          html +=
            '<button type="button" class="tool" data-act="export-pdf">' +
            escapeHtml(tPro("export.pdf")) +
            "</button>";
        }
        html += "</div>";
        if (mobile) {
          html +=
            '<p class="export-hint">' + escapeHtml(tPro("export.mobilePdf")) + "</p>";
        }
      } else {
        html +=
          '<p class="export-hint">' + escapeHtml(tPro("export.lockedHint")) + "</p>" +
          '<div class="export-preview-label">' +
          escapeHtml(tPro("export.preview")) +
          "</div>" +
          '<iframe class="export-preview" sandbox srcdoc="' +
          escapeHtml(renderBookPreviewHtml(book)) +
          '"></iframe>' +
          '<button type="button" class="tool export-unlock" data-act="unlock">' +
          escapeHtml(tPro("export.unlock")) +
          "</button>";
      }
      if (error) {
        html += '<div class="pro-error">' + escapeHtml(error) + "</div>";
      }
    }
    html +=
      '<div class="pro-footer"><button type="button" class="tool" data-act="close">' +
      escapeHtml(tPro("export.close")) +
      "</button></div>";
    return html;
  };

  const onClose = (): void => {
    if (rendering) return;
    document.getElementById("modalContent")?.classList.remove("export-panel");
  };

  function render(): void {
    rendering = true;
    try {
      app.modals.openModal(buildHtml(), { onClose, refresh: render });
      const content = document.getElementById("modalContent");
      if (content) {
        content.classList.add("export-panel");
        content.onclick = (e) => {
          const target = e.target as HTMLElement;
          if (target.closest('[data-act="close"]')) {
            app.modals.closeModal();
            return;
          }
          if (target.closest('[data-act="export-epub"]')) {
            void exportEpub();
            return;
          }
          if (target.closest('[data-act="export-pdf"]')) {
            const book = app.store.currentBook();
            if (!book) return;
            app.modals.closeModal();
            printBook(book);
            return;
          }
          if (target.closest('[data-act="unlock"]')) {
            app.modals.closeModal();
            deps.openUnlock();
          }
        };
      }
    } finally {
      rendering = false;
    }
  }

  render();
}

/** Панель статистики: полная для Pro, ограниченная для Free. */
export function openStatsPanel(deps: ExportPanelDeps): void {
  const { app, access } = deps;
  let rendering = false;

  const buildMetricGrid = (stats: TextStats, mode: "full" | "masked" | "card"): string => {
    const masked = "•••";
    const rows: Array<[string, string]> = [];
    if (mode === "card") {
      rows.push([tPro("statsPanel.words"), String(stats.words)]);
      rows.push([tPro("statsPanel.nodes"), String(stats.nodes)]);
    } else {
      rows.push([
        tPro("statsPanel.words"),
        mode === "masked" ? previewNumber(stats.words) : String(stats.words),
      ]);
      rows.push([tPro("statsPanel.nodes"), mode === "masked" ? masked : String(stats.nodes)]);
      rows.push([tPro("statsPanel.chars"), mode === "masked" ? masked : String(stats.chars)]);
      rows.push([
        tPro("statsPanel.charsNoSpaces"),
        mode === "masked" ? masked : String(stats.charsNoSpaces),
      ]);
      rows.push([
        tPro("statsPanel.minutes"),
        mode === "masked" ? masked : String(stats.minutes),
      ]);
    }
    return (
      '<div class="pro-stat-grid">' +
      rows
        .map(
          ([label, value]) =>
            '<div class="pro-stat"><span class="pro-stat-value">' +
            escapeHtml(value) +
            '</span><span class="pro-stat-label">' +
            escapeHtml(label) +
            "</span></div>",
        )
        .join("") +
      "</div>"
    );
  };

  const buildGroup = (title: string, stats: TextStats, mode: "full" | "masked" | "card"): string =>
    '<div class="pro-stat-group"><div class="pro-label">' +
    escapeHtml(title) +
    "</div>" +
    buildMetricGrid(stats, mode) +
    "</div>";

  const buildBody = (): string => {
    const book = app.store.currentBook();
    if (!book) {
      return '<div class="search-empty">' + escapeHtml(tPro("export.noBook")) + "</div>";
    }
    const branchGraph = app.store.currentGraph();
    const branchStats = collectStats(branchGraph);
    const bookStats = collectStats(book.root);
    const selectedNode = app.store.selected ? branchGraph.nodes[app.store.selected] : undefined;
    const cardStats = selectedNode
      ? collectStats({ nodes: { [selectedNode.id]: selectedNode }, edges: [] })
      : null;
    let html = "";
    requirePro(
      access,
      () => {
        html += buildGroup(tPro("statsPanel.book"), bookStats, "full");
        html += buildGroup(tPro("statsPanel.branch"), branchStats, "full");
        if (cardStats) html += buildGroup(tPro("statsPanel.card"), cardStats, "full");
      },
      () => {
        html += buildGroup(tPro("statsPanel.book"), bookStats, "masked");
        html += buildGroup(tPro("statsPanel.branch"), branchStats, "masked");
        if (cardStats) html += buildGroup(tPro("statsPanel.card"), cardStats, "card");
      },
    );
    if (!access.isProActive()) {
      html +=
        '<p class="export-hint">' +
        escapeHtml(tPro("statsPanel.hint")) +
        "</p>" +
        '<button type="button" class="tool export-unlock" data-act="unlock">' +
        escapeHtml(tPro("statsPanel.unlock")) +
        "</button>";
    }
    return html;
  };

  const buildHtml = (): string =>
    '<div class="modal-header"><h2>' +
    escapeHtml(tPro("statsPanel.title")) +
    '</h2><button class="modal-close" data-act="close">×</button></div>' +
    buildBody() +
    '<div class="pro-footer"><button type="button" class="tool" data-act="close">' +
    escapeHtml(tPro("statsPanel.close")) +
    "</button></div>";

  const onClose = (): void => {
    if (rendering) return;
    document.getElementById("modalContent")?.classList.remove("pro-tool-panel");
  };

  function render(): void {
    rendering = true;
    try {
      app.modals.openModal(buildHtml(), { onClose, refresh: render });
      const content = document.getElementById("modalContent");
      if (content) {
        content.classList.add("pro-tool-panel");
        content.onclick = (e) => {
          const target = e.target as HTMLElement;
          if (target.closest('[data-act="close"]')) {
            app.modals.closeModal();
            return;
          }
          if (target.closest('[data-act="unlock"]')) {
            app.modals.closeModal();
            deps.openUnlock();
          }
        };
      }
    } finally {
      rendering = false;
    }
  }

  render();
}

export interface TtsSource {
  kind: "selection" | "note" | "card";
  text: string;
}

export function resolveTtsSource(app: App, selectionText?: string): TtsSource {
  const selection = (selectionText ?? app.page.getEditorSelectionText()).trim();
  if (selection) return { kind: "selection", text: selection };
  const note = app.page.currentNode;
  const noteText = note ? note.text || "" : "";
  if (noteText.trim()) return { kind: "note", text: noteText };
  const graph = app.store.currentGraph();
  const selected = app.store.selected ? graph.nodes[app.store.selected] : undefined;
  if (selected && (selected.text || "").trim()) {
    return { kind: "card", text: selected.text || "" };
  }
  return { kind: "card", text: "" };
}

const TTS_RATES: TtsRate[] = [0.8, 1, 1.25, 1.5];

/** Панель чтения вслух (Pro). Закрытие останавливает синтез речи. */
export function openTtsPanel(deps: ExportPanelDeps): void {
  const { app, access } = deps;
  const ttsAvailable = isTtsAvailable();
  let ttsState: TtsState = "idle";
  let rate: TtsRate = 1;
  let rendering = false;
  let open = true;
  let activeParagraph: number | null = null;
  let selectionSnapshot = "";

  const ttsStateText = (): string => {
    if (ttsState === "playing") return tPro("ttsPanel.playing");
    if (ttsState === "paused") return tPro("ttsPanel.paused");
    return tPro("ttsPanel.idle");
  };

  const captureSelection = (): void => {
    selectionSnapshot = app.page.getEditorSelectionText();
    if (selectionSnapshot) {
      try {
        const sel = window.getSelection();
        if (sel) sel.removeAllRanges();
      } catch {
        // ignore
      }
    }
  };

  const applyParagraphHighlight = (index: number | null): void => {
    activeParagraph = index;
    if (!open) return;
    const content = document.getElementById("modalContent");
    if (!content) return;
    const nodes = content.querySelectorAll<HTMLElement>(".pro-tts-paragraph");
    for (const el of Array.from(nodes)) {
      const idx = Number(el.dataset.ttsIndex);
      el.classList.toggle("is-reading", index !== null && idx === index);
    }
  };

  const updateControls = (): void => {
    if (!open) return;
    const content = document.getElementById("modalContent");
    if (!content) return;
    const stateEl = content.querySelector<HTMLElement>(".pro-tts-state");
    if (!stateEl) return;
    const playing = ttsState === "playing";
    const paused = ttsState === "paused";
    stateEl.textContent = ttsStateText();
    const playBtn = content.querySelector<HTMLButtonElement>('[data-act="tts-play"]');
    if (playBtn) playBtn.disabled = playing;
    const toggleBtn = content.querySelector<HTMLButtonElement>("[data-tts-toggle]");
    if (toggleBtn) {
      toggleBtn.textContent = tPro(paused ? "ttsPanel.resume" : "ttsPanel.pause");
      toggleBtn.dataset.act = paused ? "tts-resume" : "tts-pause";
      toggleBtn.disabled = !playing && !paused;
    }
    const stopBtn = content.querySelector<HTMLButtonElement>('[data-act="tts-stop"]');
    if (stopBtn) stopBtn.disabled = !playing && !paused;
  };

  const tts = ttsAvailable
    ? createTts(
        (next) => {
          ttsState = next;
          updateControls();
        },
        (index) => applyParagraphHighlight(index),
      )
    : null;

  const closePanel = (): void => {
    open = false;
    tts?.stop();
  };

  const onClose = (): void => {
    if (rendering) return;
    closePanel();
    document.getElementById("modalContent")?.classList.remove("pro-tool-panel");
  };

  const buildControls = (source: TtsSource): string => {
    const hasText = source.text.trim().length > 0;
    const playing = ttsState === "playing";
    const paused = ttsState === "paused";
    const sourceLabel =
      source.kind === "selection"
        ? tPro("ttsPanel.sourceSelection")
        : source.kind === "note"
          ? tPro("ttsPanel.sourceNote")
          : tPro("ttsPanel.sourceCard");
    let html =
      '<div class="pro-tts-source">' +
      escapeHtml(tPro("ttsPanel.source", { source: sourceLabel })) +
      "</div>";
    if (!hasText) {
      return html + '<p class="export-hint">' + escapeHtml(tPro("ttsPanel.empty")) + "</p>";
    }
    const paragraphs = speechParagraphs(source.text);
    html +=
      '<div class="pro-tts-state">' +
      escapeHtml(ttsStateText()) +
      "</div>" +
      '<div class="pro-tts-controls">' +
      '<button type="button" class="tool" data-act="tts-play"' +
      (playing ? " disabled" : "") +
      ">" +
      escapeHtml(tPro("ttsPanel.play")) +
      "</button>" +
      '<button type="button" class="tool" data-tts-toggle data-act="' +
      (paused ? "tts-resume" : "tts-pause") +
      '"' +
      (!playing && !paused ? " disabled" : "") +
      ">" +
      escapeHtml(tPro(paused ? "ttsPanel.resume" : "ttsPanel.pause")) +
      "</button>" +
      '<button type="button" class="tool" data-act="tts-stop"' +
      (!playing && !paused ? " disabled" : "") +
      ">" +
      escapeHtml(tPro("ttsPanel.stop")) +
      "</button>" +
      "</div>" +
      '<label class="pro-tts-rate"><span>' +
      escapeHtml(tPro("ttsPanel.rate")) +
      '</span><select class="pro-select" data-tts-rate>' +
      TTS_RATES.map(
        (r) =>
          '<option value="' +
          r +
          '"' +
          (r === rate ? " selected" : "") +
          ">" +
          r +
          "×</option>",
      ).join("") +
      "</select></label>" +
      '<div class="pro-tts-paragraphs">' +
      paragraphs
        .map(
          (paragraph, i) =>
            '<div class="pro-tts-paragraph' +
            (activeParagraph === i ? " is-reading" : "") +
            '" data-tts-index="' +
            i +
            '">' +
            escapeHtml(paragraph) +
            "</div>",
        )
        .join("") +
      "</div>";
    return html;
  };

  const buildBody = (): string => {
    if (!ttsAvailable) {
      return '<p class="export-hint">' + escapeHtml(tPro("ttsPanel.unavailable")) + "</p>";
    }
    let html = "";
    requirePro(
      access,
      () => {
        app.page.syncEditorToNode();
        html += buildControls(resolveTtsSource(app, selectionSnapshot));
      },
      () => {
        html +=
          '<p class="export-hint">' +
          escapeHtml(tPro("ttsPanel.lockedHint")) +
          "</p>" +
          '<button type="button" class="tool export-unlock" data-act="unlock">' +
          escapeHtml(tPro("ttsPanel.unlock")) +
          "</button>";
      },
    );
    return html;
  };

  const buildHtml = (): string =>
    '<div class="modal-header"><h2>' +
    escapeHtml(tPro("ttsPanel.title")) +
    '</h2><button class="modal-close" data-act="close">×</button></div>' +
    buildBody() +
    '<div class="pro-footer"><button type="button" class="tool" data-act="close">' +
    escapeHtml(tPro("ttsPanel.close")) +
    "</button></div>";

  function render(): void {
    rendering = true;
    try {
      app.modals.openModal(buildHtml(), { onClose, refresh: render });
      const content = document.getElementById("modalContent");
      if (content) {
        content.classList.add("pro-tool-panel");
        content.onclick = (e) => {
          const target = e.target as HTMLElement;
          if (target.closest('[data-act="close"]')) {
            app.modals.closeModal();
            return;
          }
          if (target.closest('[data-act="unlock"]')) {
            app.modals.closeModal();
            deps.openUnlock();
            return;
          }
          if (target.closest('[data-act="tts-play"]')) {
            if (!tts) return;
            app.page.syncEditorToNode();
            const source = resolveTtsSource(app, selectionSnapshot);
            if (!source.text.trim()) return;
            tts.play(source.text);
            return;
          }
          if (target.closest('[data-act="tts-pause"]')) {
            tts?.pause();
            return;
          }
          if (target.closest('[data-act="tts-resume"]')) {
            tts?.resume();
            return;
          }
          if (target.closest('[data-act="tts-stop"]')) {
            tts?.stop();
          }
        };
        content.onchange = (e) => {
          const target = e.target as HTMLElement;
          if (target.matches("[data-tts-rate]")) {
            const value = Number((target as HTMLSelectElement).value);
            if (value === 0.8 || value === 1 || value === 1.25 || value === 1.5) {
              rate = value;
              tts?.setRate(rate);
            }
          }
        };
      }
    } finally {
      rendering = false;
    }
  }

  app.page.syncEditorToNode();
  captureSelection();
  render();
}
