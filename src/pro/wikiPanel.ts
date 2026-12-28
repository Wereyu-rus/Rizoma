// Copyright (c) 2026 Wereyu-rus. All rights reserved. Proprietary — see src/pro/LICENSE
import { pathStringFromIds } from "../domain/graph";
import type { Book } from "../domain/types";
import { escapeHtml, toast } from "../ui/dom";
import { tPro } from "./i18n";
import type { ExportPanelDeps } from "./panel";
import { lockedHtml, openToolModal, toolFooter, toolHeader } from "./toolModal";
import type { ToolModal } from "./toolModal";
import { quoteHtml } from "./textMatch";
import { collectWiki, createTermCard, filterWiki } from "./wiki";
import type { WikiEntry, WikiFilter } from "./wiki";

const MENTIONS_PAGE = 100;

function pathAttr(path: string[]): string {
  return escapeHtml(JSON.stringify(path));
}

export function openWikiPanel(deps: ExportPanelDeps): void {
  const { app, access } = deps;
  const store = app.store;
  let entries: WikiEntry[] = [];
  let filterText = "";
  let tab: WikiFilter = "all";
  let expandedKey: string | null = null;
  let mentionLimit = MENTIONS_PAGE;
  let modal: ToolModal | null = null;

  const collect = (): void => {
    app.page.syncEditorToNode();
    const book = store.currentBook();
    entries = book ? collectWiki(store.library, book) : [];
  };

  collect();

  const buildListHtml = (book: Book | null): string => {
    if (entries.length === 0) {
      return '<div class="search-empty">' + escapeHtml(tPro("wiki.empty")) + "</div>";
    }
    const filtered = filterWiki(entries, tab, filterText);
    if (filtered.length === 0) {
      return '<div class="search-empty">' + escapeHtml(tPro("wiki.noMatches")) + "</div>";
    }
    const items: string[] = [];
    for (const entry of filtered) {
      const expanded = expandedKey === entry.key;
      const statusClass = entry.target ? "linked" : "orphan";
      const statusLabel = tPro(entry.target ? "wiki.linked" : "wiki.orphan");
      let html =
        '<div class="pro-row">' +
        '<button type="button" class="wiki-term" data-wiki-term="' +
        escapeHtml(entry.key) +
        '" aria-expanded="' +
        (expanded ? "true" : "false") +
        '">' +
        '<span class="pro-row-head">' +
        '<span class="pro-row-title">' +
        escapeHtml(entry.term) +
        "°</span>" +
        '<span class="pro-row-meta">' +
        escapeHtml(tPro("wiki.mentions", { count: entry.mentionCount })) +
        "</span>" +
        '<span class="wiki-status ' +
        statusClass +
        '">' +
        escapeHtml(statusLabel) +
        "</span>" +
        "</span>" +
        "</button>";
      if (expanded) {
        html += '<div class="wiki-mentions">';
        if (entry.target) {
          html +=
            '<div class="pro-row-actions">' +
            '<button type="button" class="tool" data-act="wiki-open" data-book-id="' +
            escapeHtml(entry.target.bookId) +
            '" data-node-id="' +
            escapeHtml(entry.target.nodeId) +
            '" data-path="' +
            pathAttr(entry.target.path) +
            '">' +
            escapeHtml(tPro("wiki.openCard")) +
            "</button></div>";
        } else {
          html +=
            '<div class="pro-row-actions">' +
            '<button type="button" class="tool" data-act="wiki-create" data-wiki-key="' +
            escapeHtml(entry.key) +
            '">' +
            escapeHtml(tPro("wiki.createCard")) +
            "</button></div>";
        }
        if (entry.mentions.length === 0) {
          html +=
            '<div class="search-empty">' + escapeHtml(tPro("wiki.noMentions")) + "</div>";
        } else {
          const shown = entry.mentions.slice(0, mentionLimit);
          for (const mention of shown) {
            let mentionHtml =
              '<div class="wiki-mention pro-row">' +
              '<div class="pro-row-head">' +
              '<span class="pro-row-title">§' +
              escapeHtml(String(mention.num || "?")) +
              "</span>" +
              '<span class="pro-row-meta">' +
              escapeHtml(mention.title) +
              "</span>" +
              '<span class="pro-row-meta">' +
              escapeHtml(book ? pathStringFromIds(book, mention.loc.path) : "") +
              "</span>" +
              "</div>";
            if (mention.count === 0) {
              mentionHtml +=
                '<div class="pro-row-meta">' +
                escapeHtml(tPro("wiki.markOnly")) +
                "</div>";
            }
            for (const quote of mention.quotes) {
              mentionHtml += '<div class="pro-quote">' + quoteHtml(quote) + "</div>";
            }
            mentionHtml +=
              '<div class="pro-row-actions">' +
              '<button type="button" class="tool" data-act="wiki-jump" data-book-id="' +
              escapeHtml(mention.loc.bookId) +
              '" data-node-id="' +
              escapeHtml(mention.loc.nodeId) +
              '" data-path="' +
              pathAttr(mention.loc.path) +
              '">' +
              escapeHtml(tPro("tool.go")) +
              "</button>" +
              "</div>" +
              "</div>";
            html += mentionHtml;
          }
          if (entry.mentions.length > shown.length) {
            html +=
              '<button type="button" class="tool" data-act="wiki-more">' +
              escapeHtml(tPro("tool.more")) +
              "</button>";
          }
        }
        html += "</div>";
      }
      html += "</div>";
      items.push(html);
    }
    return items.join("");
  };

  const currentBook = (): Book | null => store.currentBook();

  const updateList = (): void => {
    const list = document.getElementById("wikiList");
    if (!list) return;
    list.innerHTML = buildListHtml(currentBook());
  };

  const buildProHtml = (): string => {
    const tabs: Array<{ id: WikiFilter; label: string }> = [
      { id: "all", label: tPro("wiki.tabAll") },
      { id: "linked", label: tPro("wiki.tabLinked") },
      { id: "orphan", label: tPro("wiki.tabOrphan") },
    ];
    const tabsHtml = tabs
      .map(
        (item) =>
          '<button type="button" class="scope-tab' +
          (tab === item.id ? " active" : "") +
          '" data-wiki-tab="' +
          item.id +
          '">' +
          escapeHtml(item.label) +
          "</button>",
      )
      .join("");
    return (
      '<input type="text" class="search-input pro-key-input" id="wikiFilter" placeholder="' +
      escapeHtml(tPro("wiki.filter")) +
      '" value="' +
      escapeHtml(filterText) +
      '" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false">' +
      '<div class="scope-tabs">' +
      tabsHtml +
      "</div>" +
      '<div id="wikiList" class="pro-list">' +
      buildListHtml(currentBook()) +
      "</div>"
    );
  };

  const build = (): string =>
    toolHeader(tPro("wiki.title")) +
    (access.isProActive()
      ? buildProHtml()
      : lockedHtml(tPro("wiki.locked"), tPro("wiki.teaser", { count: entries.length }))) +
    toolFooter();

  const rerender = (): void => {
    modal?.render();
  };

  const jumpTo = (bookId: string, nodeId: string, path: string[]): void => {
    if (!access.isProActive()) {
      rerender();
      return;
    }
    app.modals.closeModal();
    if (app.page.isVisible()) app.page.closePageMode();
    app.canvas.jumpToRef({ bookId, path, nodeId }, false);
  };

  const wire = (content: HTMLElement): void => {
    content.oninput = (e) => {
      const target = e.target as HTMLInputElement;
      if (target.id !== "wikiFilter") return;
      filterText = target.value;
      updateList();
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
      const tabBtn = target.closest("[data-wiki-tab]") as HTMLElement | null;
      if (tabBtn) {
        tab = (tabBtn.dataset.wikiTab ?? "all") as WikiFilter;
        expandedKey = null;
        mentionLimit = MENTIONS_PAGE;
        const tabs = content.querySelectorAll("[data-wiki-tab]");
        for (const item of Array.from(tabs)) {
          const el = item as HTMLElement;
          el.classList.toggle("active", el.dataset.wikiTab === tab);
        }
        updateList();
        return;
      }
      const termBtn = target.closest("[data-wiki-term]") as HTMLElement | null;
      if (termBtn) {
        const key = termBtn.dataset.wikiTerm ?? "";
        expandedKey = expandedKey === key ? null : key;
        mentionLimit = MENTIONS_PAGE;
        updateList();
        return;
      }
      if (target.closest('[data-act="wiki-more"]')) {
        mentionLimit += MENTIONS_PAGE;
        updateList();
        return;
      }
      const jumpBtn = target.closest('[data-act="wiki-jump"]') as HTMLElement | null;
      if (jumpBtn) {
        const path = JSON.parse(jumpBtn.dataset.path ?? "[]") as string[];
        jumpTo(jumpBtn.dataset.bookId ?? "", jumpBtn.dataset.nodeId ?? "", path);
        return;
      }
      const openBtn = target.closest('[data-act="wiki-open"]') as HTMLElement | null;
      if (openBtn) {
        const path = JSON.parse(openBtn.dataset.path ?? "[]") as string[];
        jumpTo(openBtn.dataset.bookId ?? "", openBtn.dataset.nodeId ?? "", path);
        return;
      }
      const createBtn = target.closest('[data-act="wiki-create"]') as HTMLElement | null;
      if (createBtn) {
        if (!access.isProActive()) {
          rerender();
          return;
        }
        const key = createBtn.dataset.wikiKey ?? "";
        const entry = entries.find((item) => item.key === key);
        if (!entry) return;
        const node = createTermCard(store, entry);
        if (!node) return;
        app.refreshAfterHistory(null);
        collect();
        rerender();
        toast(tPro("wiki.created", { term: entry.term }), 2200);
      }
    };
  };

  modal = openToolModal(app, { build, wire, wide: true });
}
