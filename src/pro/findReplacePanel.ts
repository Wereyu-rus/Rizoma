// Copyright (c) 2026 Wereyu-rus. All rights reserved. Proprietary — see src/pro/LICENSE
import { pathStringFromIds } from "../domain/graph";
import type { Book } from "../domain/types";
import { escapeHtml, toast } from "../ui/dom";
import { applyReplace, previewReplace } from "./findReplace";
import type { ReplacePreview } from "./findReplace";
import { tPro } from "./i18n";
import type { ExportPanelDeps } from "./panel";
import { quoteHtml } from "./textMatch";
import { lockedHtml, openToolModal, toolFooter, toolHeader } from "./toolModal";
import type { ToolModal } from "./toolModal";

const LIMIT_BLOCKS = 200;
const DEBOUNCE_MS = 200;

function buildGroupsHtml(book: Book, hits: ReplacePreview["hits"], excluded: ReadonlySet<string>): string {
  const parts: string[] = [];
  let currentGroup = "";
  for (const hit of hits) {
    const groupKey = hit.path.join("/");
    if (groupKey !== currentGroup) {
      currentGroup = groupKey;
      parts.push(
        '<div class="pro-label">' +
          escapeHtml(pathStringFromIds(book, hit.path)) +
          "</div>",
      );
    }
    const checked = excluded.has(hit.nodeId) ? "" : " checked";
    let row =
      '<div class="pro-row" data-fr-node="' +
      escapeHtml(hit.nodeId) +
      '">' +
      '<div class="pro-row-head">' +
      '<label class="pro-opt"><input type="checkbox" data-node-id="' +
      escapeHtml(hit.nodeId) +
      '"' +
      checked +
      '"> <span class="pro-row-title">§' +
      escapeHtml(String(hit.num || "?")) +
      "</span></label>" +
      '<span class="pro-row-meta">' +
      escapeHtml(String(hit.count)) +
      "</span>" +
      "</div>";
    for (const quote of hit.quotes) {
      row += '<div class="pro-quote">' + quoteHtml(quote) + "</div>";
    }
    row += "</div>";
    parts.push(row);
  }
  return parts.join("");
}

export function openFindReplacePanel(deps: ExportPanelDeps): void {
  const { app, access } = deps;
  const store = app.store;
  app.page.syncEditorToNode();

  let query = "";
  let replacement = "";
  let caseSensitive = false;
  let wholeWord = false;
  let updateTerms = true;
  const excluded = new Set<string>();
  let visibleBlocks = LIMIT_BLOCKS;
  let timer: number | null = null;
  let modal: ToolModal | null = null;

  const clearTimer = (): void => {
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
  };

  const computePreview = (): { preview: ReplacePreview; book: Book | null } => {
    const book = store.currentBook();
    if (!book) return { preview: { hits: [], total: 0, blocks: 0 }, book: null };
    return {
      preview: previewReplace(book, query, { caseSensitive, wholeWord }),
      book,
    };
  };

  const includedCount = (preview: ReplacePreview): number =>
    preview.hits.reduce((sum, hit) => (excluded.has(hit.nodeId) ? sum : sum + hit.count), 0);

  const buildResultsHtml = (): string => {
    if (!query) {
      return '<div class="search-empty">' + escapeHtml(tPro("replace.type")) + "</div>";
    }
    const { preview, book } = computePreview();
    let html =
      '<div class="pro-row-meta">' +
      escapeHtml(
        tPro("replace.summary", { total: preview.total, blocks: preview.blocks }),
      ) +
      "</div>";
    if (preview.total === 0 || !book) {
      return html + '<div class="search-empty">' + escapeHtml(tPro("replace.none")) + "</div>";
    }
    const visible = preview.hits.slice(0, visibleBlocks);
    html += buildGroupsHtml(book, visible, excluded);
    if (preview.hits.length > visible.length) {
      html +=
        '<div class="pro-row-meta">' +
        escapeHtml(
          tPro("replace.hidden", { count: preview.hits.length - visible.length }),
        ) +
        "</div>";
      html +=
        '<button type="button" class="tool" data-act="fr-more">' +
        escapeHtml(tPro("tool.more")) +
        "</button>";
    }
    return html;
  };

  const applyButtonState = (): { count: number; disabled: boolean } => {
    const { preview } = computePreview();
    const count = includedCount(preview);
    const disabled = !query || count === 0 || query === replacement;
    return { count, disabled };
  };

  const updateApplyButton = (): void => {
    const state = applyButtonState();
    const btn = document.getElementById("frApply") as HTMLButtonElement | null;
    if (!btn) return;
    btn.textContent = tPro("replace.apply", { count: state.count });
    btn.disabled = state.disabled;
  };

  const updateResults = (): void => {
    const box = document.getElementById("frResults");
    if (box) box.innerHTML = buildResultsHtml();
    updateApplyButton();
  };

  const scheduleUpdate = (): void => {
    clearTimer();
    timer = window.setTimeout(() => {
      timer = null;
      updateResults();
    }, DEBOUNCE_MS);
  };

  const build = (): string => {
    if (!access.isProActive()) {
      return (
        toolHeader(tPro("replace.title")) +
        lockedHtml(tPro("replace.locked")) +
        toolFooter()
      );
    }
    const initialState = applyButtonState();
    return (
      toolHeader(tPro("replace.title")) +
      '<label class="pro-field"><span>' +
      escapeHtml(tPro("replace.query")) +
      '</span><input type="text" class="search-input pro-key-input" id="frQuery" value="' +
      escapeHtml(query) +
      '" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false"></label>' +
      '<label class="pro-field"><span>' +
      escapeHtml(tPro("replace.replacement")) +
      '</span><input type="text" class="search-input pro-key-input" id="frReplacement" value="' +
      escapeHtml(replacement) +
      '" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false"></label>' +
      '<label class="pro-opt"><input type="checkbox" id="frCase"' +
      (caseSensitive ? " checked" : "") +
      "> " +
      escapeHtml(tPro("replace.case")) +
      "</label>" +
      '<label class="pro-opt"><input type="checkbox" id="frWord"' +
      (wholeWord ? " checked" : "") +
      "> " +
      escapeHtml(tPro("replace.word")) +
      "</label>" +
      '<label class="pro-opt"><input type="checkbox" id="frTerms"' +
      (updateTerms ? " checked" : "") +
      "> " +
      escapeHtml(tPro("replace.terms")) +
      "</label>" +
      '<p class="export-hint">' +
      escapeHtml(tPro("replace.termsHint")) +
      "</p>" +
      '<div id="frResults">' +
      buildResultsHtml() +
      "</div>" +
      '<div class="pro-row-actions">' +
      '<button type="button" class="tool" id="frApply" data-act="fr-apply"' +
      (initialState.disabled ? " disabled" : "") +
      ">" +
      escapeHtml(tPro("replace.apply", { count: initialState.count })) +
      "</button></div>" +
      toolFooter()
    );
  };

  const syncFieldsFromDom = (): void => {
    const queryEl = document.getElementById("frQuery") as HTMLInputElement | null;
    if (queryEl) query = queryEl.value;
    const replacementEl = document.getElementById("frReplacement") as HTMLInputElement | null;
    if (replacementEl) replacement = replacementEl.value;
    const caseEl = document.getElementById("frCase") as HTMLInputElement | null;
    if (caseEl) caseSensitive = caseEl.checked;
    const wordEl = document.getElementById("frWord") as HTMLInputElement | null;
    if (wordEl) wholeWord = wordEl.checked;
    const termsEl = document.getElementById("frTerms") as HTMLInputElement | null;
    if (termsEl) updateTerms = termsEl.checked;
  };

  const apply = (): void => {
    if (!access.isProActive()) {
      clearTimer();
      modal?.render();
      return;
    }
    syncFieldsFromDom();
    app.page.syncEditorToNode();
    const { preview } = computePreview();
    const ids = new Set<string>();
    for (const hit of preview.hits) {
      if (!excluded.has(hit.nodeId)) ids.add(hit.nodeId);
    }
    if (ids.size === 0) return;
    const result = applyReplace(
      store,
      query,
      replacement,
      { caseSensitive, wholeWord, updateTerms },
      ids,
    );
    if (result.replaced <= 0) {
      updateResults();
      return;
    }
    clearTimer();
    app.modals.closeModal();
    app.refreshAfterHistory(null);
    toast(tPro("replace.done", { count: result.replaced }), 3000);
  };

  const wire = (content: HTMLElement): void => {
    content.oninput = (e) => {
      const target = e.target as HTMLInputElement;
      if (target.id === "frQuery") {
        query = target.value;
        excluded.clear();
        visibleBlocks = LIMIT_BLOCKS;
        scheduleUpdate();
        return;
      }
      if (target.id === "frReplacement") {
        replacement = target.value;
        scheduleUpdate();
      }
    };
    content.onchange = (e) => {
      const target = e.target as HTMLInputElement;
      if (target.id === "frCase") {
        caseSensitive = target.checked;
        excluded.clear();
        visibleBlocks = LIMIT_BLOCKS;
        updateResults();
        return;
      }
      if (target.id === "frWord") {
        wholeWord = target.checked;
        excluded.clear();
        visibleBlocks = LIMIT_BLOCKS;
        updateResults();
        return;
      }
      if (target.id === "frTerms") {
        updateTerms = target.checked;
        excluded.clear();
        visibleBlocks = LIMIT_BLOCKS;
        updateResults();
        return;
      }
      if (target.hasAttribute("data-node-id")) {
        const nodeId = target.dataset.nodeId ?? "";
        if (target.checked) excluded.delete(nodeId);
        else excluded.add(nodeId);
        updateApplyButton();
      }
    };
    content.onkeydown = (e) => {
      const target = e.target as HTMLElement;
      if (target && (target.id === "frQuery" || target.id === "frReplacement")) {
        if (e.key === "Enter") {
          e.preventDefault();
          e.stopPropagation();
        }
      }
    };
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
      if (target.closest('[data-act="fr-more"]')) {
        visibleBlocks += LIMIT_BLOCKS;
        updateResults();
        return;
      }
      if (target.closest('[data-act="fr-apply"]')) {
        apply();
      }
    };
  };

  const stopModalWatch = app.store.events.subscribe((event) => {
    if (event.type === "modalVisibilityChanged" && !event.open) {
      clearTimer();
      stopModalWatch();
    }
  });

  modal = openToolModal(app, { build, wire, wide: true });
}
