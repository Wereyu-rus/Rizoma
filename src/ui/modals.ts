import { t } from "../i18n";
import type { TranslationKey } from "../i18n";
import { BOOK_STATUSES, resolveIcon, statusOf } from "../domain/constants";
import {
  buildBookMarkdown,
  buildBookText,
  buildNoteMarkdown,
  buildNoteText,
  sanitizeFileName,
} from "../domain/exportText";
import { findNodeInBook, pathStringFromIds, traverseGraph, viewOrDefault } from "../domain/graph";
import { SNIPPET_TEMPLATES, START_TEMPLATES, WRITER_PRESETS } from "../domain/templates";
import type { SnippetId, StartTemplateId, WriterPresetId } from "../domain/templates";
import type { Book, BookStatus, Graph, Node as DomainNode, SearchScope } from "../domain/types";
import { applyBookImport } from "../storage/bookIO";
import { confirmDialog } from "../storage/dialog";
import * as vault from "../storage/vault";
import type { UiContext } from "./context";
import { groupBackupsByDay } from "./backupGroups";
import { $, countWords, el, escapeHtml, getEl, toast } from "./dom";
import { menuExtensionsFor } from "./extensions";
import { highlightMatch } from "./richtext";
import { langSwitchHtml } from "./staticI18n";

interface SearchHit {
  node: DomainNode;
  path: string[];
  book: Book;
}

interface LinkTargetHit {
  node: DomainNode;
  path: string[];
  book: Book;
}

interface HelpItem {
  badge: string;
  text: string;
}
interface HelpSection {
  id: string;
  icon: string;
  title: string;
  items: HelpItem[];
}
interface HelpTab {
  id: string;
  label: string;
  sections: HelpSection[];
}

function helpSection(id: string, icon: string, prefix: string, count: number): HelpSection {
  const items: HelpItem[] = [];
  for (let i = 0; i < count; i++) {
    items.push({
      badge: t(`${prefix}.${i}.badge` as TranslationKey),
      text: t(`${prefix}.${i}.text` as TranslationKey),
    });
  }
  return { id, icon, title: t(`${prefix}.title` as TranslationKey), items };
}

function getHelpTabs(): HelpTab[] {
  return [
    {
      id: "basics",
      label: t("help.tab.basics"),
      sections: [
        helpSection("qs", "🚀", "help.basics.qs", 6),
        helpSection("blocks", "🧱", "help.basics.blocks", 7),
        helpSection("nest", "🪆", "help.basics.nest", 3),
        helpSection("edges", "🔗", "help.basics.edges", 4),
        helpSection("gestures", "🖐", "help.basics.gestures", 3),
      ],
    },
    {
      id: "manuscript",
      label: t("help.tab.manuscript"),
      sections: [
        helpSection("page", "📄", "help.manuscript.page", 7),
        helpSection("marks", "🔗", "help.manuscript.marks", 6),
      ],
    },
    {
      id: "nav",
      label: t("help.tab.nav"),
      sections: [
        helpSection("search", "🔍", "help.nav.search", 5),
        helpSection("books", "🗂", "help.nav.books", 4),
        helpSection("archive", "📦", "help.nav.archive", 5),
      ],
    },
    {
      id: "data",
      label: t("help.tab.data"),
      sections: [helpSection("data", "💾", "help.data.data", 6)],
    },
  ];
}

/**
 * Модальные окна: меню, поиск, разделы, архив, недавние, справка, линковка термина,
 * карточка метки, список меток и статистика заметки.
 */
export class ModalsView {
  private readonly ctx: UiContext;
  private readonly modalOverlay: HTMLElement;
  private readonly modalContent: HTMLElement;
  private refreshHandler: (() => void) | null = null;
  private onCloseHandler: (() => void) | null = null;

  constructor(ctx: UiContext) {
    this.ctx = ctx;
    this.modalOverlay = $("modalOverlay");
    this.modalContent = $("modalContent");
  }

  isOpen(): boolean {
    return this.modalOverlay.classList.contains("visible");
  }

  /** Перерисовать открытое окно после смены языка. */
  refreshLocale(): void {
    if (this.isOpen() && this.refreshHandler) this.refreshHandler();
  }

  openModal(html: string, opts?: { onClose?: () => void; refresh?: () => void }): void {
    if (this.isOpen()) this.runOnClose();
    else this.onCloseHandler = null;
    const active = document.activeElement;
    if (active instanceof HTMLElement && this.modalOverlay.contains(active)) active.blur();
    this.modalContent.classList.remove("vault-panel");
    this.modalContent.innerHTML = html;
    this.modalOverlay.classList.add("visible");
    this.onCloseHandler = opts?.onClose ?? null;
    this.refreshHandler = opts?.refresh ?? null;
    this.ctx.store.events.emit({ type: "modalVisibilityChanged", open: true });
  }

  private runOnClose(): void {
    const handler = this.onCloseHandler;
    this.onCloseHandler = null;
    if (!handler) return;
    try {
      handler();
    } catch (err) {
      console.error("[modal] onClose error:", err);
    }
  }

  closeModal(): void {
    const active = document.activeElement;
    if (active instanceof HTMLElement) active.blur();
    this.modalOverlay.classList.remove("visible");
    this.modalContent.innerHTML = "";
    this.modalContent.onclick = null;
    this.modalContent.onchange = null;
    this.refreshHandler = null;
    this.runOnClose();
    this.ctx.store.events.emit({ type: "modalVisibilityChanged", open: false });
  }

  // ===== Меню =====

  openMenu(): void {
    const store = this.ctx.store;
    const menuExts = menuExtensionsFor("menu");
    let html =
      '<div class="modal-header"><h2>' +
      escapeHtml(t("menu.appTitle")) +
      '</h2><button class="modal-close" data-act="close">×</button></div>';
    html +=
      '<div class="menu-item" data-act="books"><span class="mi-icon">🗂</span><span class="mi-label">' +
      escapeHtml(t("menu.books")) +
      '</span><span class="mi-arrow">›</span></div>';
    if (store.library.recentBlocks && store.library.recentBlocks.length > 0) {
      html +=
        '<div class="menu-item" data-act="recent"><span class="mi-icon">🕘</span><span class="mi-label">' +
        escapeHtml(t("menu.recent", { count: store.library.recentBlocks.length })) +
        '</span><span class="mi-arrow">›</span></div>';
    }
    if (store.library.lastEdited) {
      const ref = store.library.lastEdited;
      const book = store.library.books[ref.bookId];
      let title = book
        ? t("menu.blockTitle", { num: ref.num || "?", book: book.name })
        : t("menu.lastBlock");
      if (book) {
        const sanitized = sanitizePathForMenu(book, ref.path);
        let g: Graph = book.root;
        for (const id of sanitized) g = g.nodes[id].child ?? { nodes: {}, edges: [] };
        if (g.nodes[ref.nodeId]) {
          title = t("menu.blockTitle", { num: g.nodes[ref.nodeId].num || "?", book: book.name });
        }
      }
      html +=
        '<div class="menu-item continue-item" data-act="continue">' +
        '<span class="mi-icon">⏮</span><span class="mi-label">' +
        escapeHtml(t("menu.continue", { title })) +
        '</span><span class="mi-arrow">›</span></div>';
    }
    html += '<hr class="menu-sep menu-sep-strong">';

    const groups: string[] = [];
    groups.push(
      '<div class="menu-item" data-act="snippets"><span class="mi-icon">🪄</span><span class="mi-label">' +
        escapeHtml(t("menu.snippets")) +
        '</span><span class="mi-arrow">›</span></div>' +
        '<div class="menu-item" data-act="archive"><span class="mi-icon">📦</span><span class="mi-label">' +
        escapeHtml(t("menu.archive")) +
        '</span><span class="mi-arrow">›</span></div>',
    );
    let sectionGroup =
      '<div class="menu-item" data-act="io" aria-expanded="false"><span class="mi-icon">🔄</span><span class="mi-label">' +
      escapeHtml(t("menu.io")) +
      '</span><span class="mi-arrow">›</span></div>' +
      '<div class="menu-sub" hidden>' +
      '<div class="menu-item" data-act="import"><span class="mi-icon">📥</span><span class="mi-label">' +
      escapeHtml(t("menu.import")) +
      '</span><span class="mi-arrow">›</span></div>' +
      '<div class="menu-item" data-act="export"><span class="mi-icon">📤</span><span class="mi-label">' +
      escapeHtml(t("menu.export")) +
      '</span><span class="mi-arrow">›</span></div>' +
      '</div>';
    if (vault.isDesktopVault()) {
      sectionGroup +=
        '<div class="menu-item" data-act="vault"><span class="mi-icon">💾</span><span class="mi-label">' +
        escapeHtml(t("menu.vault")) +
        '</span><span class="mi-arrow">›</span></div>';
    }
    groups.push(sectionGroup);
    if (menuExts.length > 0) {
      let extGroup = "";
      for (let i = 0; i < menuExts.length; i++) {
        const ext = menuExts[i];
        extGroup +=
          '<div class="menu-item" data-ext-idx="' +
          i +
          '"><span class="mi-icon">' +
          escapeHtml(ext.icon) +
          '</span><span class="mi-label">' +
          escapeHtml(ext.label()) +
          '</span><span class="mi-arrow">›</span></div>';
      }
      groups.push(extGroup);
    }
    groups.push(
      '<div class="menu-item" data-act="help"><span class="mi-icon">❓</span><span class="mi-label">' +
        escapeHtml(t("menu.help")) +
        '</span><span class="mi-arrow">›</span></div>' +
        '<div class="menu-item" data-act="restart-tour"><span class="mi-icon">🎓</span><span class="mi-label">' +
        escapeHtml(t("menu.restartTour")) +
        '</span><span class="mi-arrow">›</span></div>' +
        '<div class="menu-lang"><span class="mi-icon">🌐</span><span class="mi-label">' +
        escapeHtml(t("menu.language")) +
        "</span>" +
        langSwitchHtml(false) +
        "</div>",
    );
    html += groups.join('<hr class="menu-sep">');
    this.openModal(html);
    this.refreshHandler = () => this.openMenu();
    this.modalContent.onclick = (e) => {
      const tgt = e.target as HTMLElement;
      const menuEl = tgt.closest(".menu-item") as HTMLElement | null;
      if (menuEl && menuEl.dataset.extIdx !== undefined) {
        const ext = menuExts[parseInt(menuEl.dataset.extIdx, 10)];
        this.closeModal();
        if (ext) ext.open();
        return;
      }
      const el2 = menuEl || (tgt.dataset.act === "close" ? tgt : null);
      if (!el2) return;
      const act = el2.dataset.act;
      if (act === "io") {
        const sub = this.modalContent.querySelector(".menu-sub") as HTMLElement | null;
        if (sub) {
          sub.hidden = !sub.hidden;
          el2.setAttribute("aria-expanded", sub.hidden ? "false" : "true");
        }
        return;
      }
      if (act === "close") this.closeModal();
      else if (act === "continue") {
        this.closeModal();
        const r = store.library.lastEdited;
        if (r) this.ctx.canvas.jumpToRef(r, true);
      } else if (act === "recent") {
        this.closeModal();
        window.setTimeout(() => this.openRecentPanel(), 50);
      } else if (act === "books") {
        this.closeModal();
        window.setTimeout(() => this.openBooksPanel(), 50);
      } else if (act === "snippets") {
        this.closeModal();
        window.setTimeout(() => this.openSnippetPanel(), 55);
      } else if (act === "archive") {
        this.closeModal();
        window.setTimeout(() => this.openArchivePanel(), 50);
      } else if (act === "import") {
        if (store.isSandbox) {
          toast(t("tutorial.blocked"));
          return;
        }
        this.closeModal();
        $("fileInput").click();
      } else if (act === "export") {
        this.closeModal();
        this.exportCurrentBook();
      } else if (act === "vault") {
        this.closeModal();
        window.setTimeout(() => this.openVaultPanel(), 50);
      } else if (act === "help") {
        this.closeModal();
        window.setTimeout(() => this.openHelp(), 50);
      } else if (act === "restart-tour") {
        this.closeModal();
        void this.ctx.onboarding.restartTour();
      }
    };
  }

  // ===== Недавние =====

  openRecentPanel(): void {
    const store = this.ctx.store;
    const recs = store.library.recentBlocks || [];
    let html =
      '<div class="modal-header"><h2>' +
      escapeHtml(t("recent.title")) +
      '</h2><button class="modal-close" data-act="close">×</button></div>';
    if (recs.length === 0) {
      html += '<div class="search-empty">' + escapeHtml(t("recent.empty")) + "</div>";
    } else {
      for (let i = 0; i < recs.length; i++) {
        const r = recs[i];
        const book = store.library.books[r.bookId];
        const bName = book ? book.name : r.bookName || t("recent.sectionFallback");
        html +=
          '<div class="recent-item" data-rec-idx="' +
          i +
          '">' +
          '<div class="ri-title">#' +
          escapeHtml(String(r.num || "?")) +
          " · " +
          escapeHtml(bName) +
          "</div>" +
          '<div class="ri-preview">' +
          escapeHtml(r.preview || "") +
          "</div>" +
          '<div class="ri-origin">📍 ' +
          escapeHtml(pathStringFromIds(book, r.path)) +
          "</div></div>";
      }
    }
    this.openModal(html);
    this.refreshHandler = () => this.openRecentPanel();
    this.modalContent.onclick = (e) => {
      const t = e.target as HTMLElement;
      if (t.dataset.act === "close") {
        this.closeModal();
        return;
      }
      const item = t.closest(".recent-item") as HTMLElement | null;
      if (item) {
        const idx = parseInt(item.dataset.recIdx ?? "0", 10);
        const rec = store.library.recentBlocks && store.library.recentBlocks[idx];
        if (rec) {
          this.closeModal();
          this.ctx.canvas.jumpToRef(rec, true);
        }
      }
    };
  }

  // ===== Архив =====

  openArchivePanel(): void {
    const store = this.ctx.store;
    let html =
      '<div class="modal-header"><h2>' +
      escapeHtml(t("archive.title")) +
      '</h2><button class="modal-close" data-act="close">×</button></div>';
    if (store.library.archive.length === 0) {
      html += '<div class="search-empty">' + escapeHtml(t("archive.empty")) + "</div>";
    } else {
      for (let i = store.library.archive.length - 1; i >= 0; i--) {
        const a = store.library.archive[i];
        html +=
          '<div class="archive-item" data-arch-id="' +
          a.id +
          '">' +
          '<div class="ai-title">' +
          escapeHtml(a.title) +
          "</div>" +
          '<div class="ai-preview">' +
          escapeHtml(a.preview) +
          "</div>" +
          '<div class="ai-origin">📍 ' +
          escapeHtml(a.origin) +
          "</div>" +
          '<div class="ai-actions">' +
          '<button class="restore" data-act="restore" data-arch-id="' +
          a.id +
          '">' +
          escapeHtml(t("archive.restore")) +
          "</button>" +
          '<button class="delete" data-act="delete-arch" data-arch-id="' +
          a.id +
          '">' +
          escapeHtml(t("archive.delete")) +
          "</button>" +
          "</div></div>";
      }
    }
    this.openModal(html);
    this.refreshHandler = () => this.openArchivePanel();
    this.modalContent.onclick = async (e) => {
      const t2 = e.target as HTMLElement;
      if (t2.dataset.act === "close") {
        this.closeModal();
        return;
      }
      const archId = t2.dataset.archId;
      if (!archId) return;
      if (t2.dataset.act === "delete-arch") {
        if (!(await confirmDialog(t("archive.confirmDelete")))) return;
        store.deleteArchiveItem(archId);
        this.closeModal();
        this.openArchivePanel();
        return;
      }
      if (t2.dataset.act === "restore") {
        const archItem = store.library.archive.find((x) => x.id === archId);
        if (!archItem) return;
        const c = this.ctx.viewport.worldCenter();
        store.restoreArchiveItem(archId, c.x, c.y);
        this.closeModal();
        this.ctx.canvas.render();
        toast(t("archive.restored", { title: archItem.title }));
      }
    };
  }

  // ===== Разделы =====

  openBooksPanel(): void {
    const store = this.ctx.store;
    let currentFilter = "all";
    const renderBooksModal = (): void => {
      let tabsHtml = '<div class="status-tabs">';
      const tabDefs = [
        { k: "all", label: t("books.all") },
        ...Object.keys(BOOK_STATUSES).map((k) => {
          const meta = BOOK_STATUSES[k as BookStatus];
          return { k, label: meta.icon + " " + meta.label };
        }),
      ];
      tabDefs.forEach((tab) => {
        tabsHtml +=
          '<button class="status-tab' +
          (currentFilter === tab.k ? " active" : "") +
          '" data-filter="' +
          tab.k +
          '">' +
          escapeHtml(tab.label) +
          "</button>";
      });
      tabsHtml += "</div>";
      let html =
        '<div class="modal-header"><h2>' +
        escapeHtml(t("books.title")) +
        '</h2><button class="modal-close" data-act="close">×</button></div>' +
        '<div class="book-actions"><button class="tool" data-act="new" style="font-size:13px;padding:7px 12px">' +
        escapeHtml(t("books.new")) +
        "</button></div>" +
        tabsHtml;
      const ids = Object.keys(store.library.books);
      let shown = 0;
      for (const id of ids) {
        const b = store.library.books[id];
        const stKey = statusOf(b);
        if (currentFilter !== "all" && stKey !== currentFilter) continue;
        shown++;
        const cur = id === store.library.currentBookId;
        const st = this.bookStats(b);
        html +=
          '<div class="book-item' +
          (cur ? " current" : "") +
          " status-" +
          stKey +
          '" data-book="' +
          id +
          '">' +
          '<div class="book-name">' +
          escapeHtml(b.name) +
          '<span class="book-meta">' +
          escapeHtml(t("books.stats", { count: st.count, chars: st.chars })) +
          "</span></div>" +
          '<select class="status-select" data-book="' +
          id +
          '" title="' +
          escapeHtml(t("books.statusTitle")) +
          '">';
        Object.keys(BOOK_STATUSES).forEach((k) => {
          const meta = BOOK_STATUSES[k as BookStatus];
          html +=
            '<option value="' +
            k +
            '"' +
            (k === stKey ? " selected" : "") +
            ">" +
            meta.icon +
            " " +
            escapeHtml(meta.label) +
            "</option>";
        });
        html +=
          "</select>" +
          '<button data-act="rename" data-book="' +
          id +
          '" title="' +
          escapeHtml(t("books.renameTitle")) +
          '">✏️</button>' +
          (ids.length > 1
            ? '<button data-act="delete" data-book="' + id + '" title="' + escapeHtml(t("books.deleteTitle")) + '">🗑</button>'
            : "") +
          "</div>";
      }
      if (shown === 0) {
        html += '<div class="search-empty">' + escapeHtml(t("books.emptyFilter")) + "</div>";
      }
      this.openModal(html);
      this.refreshHandler = () => renderBooksModal();
      this.modalContent.onclick = async (e) => {
        const tgt = e.target as HTMLElement;
        const filterBtn = tgt.closest(".status-tab") as HTMLElement | null;
        if (filterBtn) {
          currentFilter = filterBtn.dataset.filter ?? "all";
          renderBooksModal();
          return;
        }
        if (tgt.closest(".status-select")) return;
        const act = tgt.dataset.act;
        if (act === "close") {
          this.closeModal();
          return;
        }
        if (act === "new") {
          this.openNewBookPresetModal();
          return;
        }
        const bookId = tgt.dataset.book;
        if (act === "rename" && bookId) {
          const b = store.library.books[bookId];
          this.openRenameBookModal(
            b.name,
            (name) => {
              store.renameBook(bookId, name);
              renderBooksModal();
              this.ctx.canvas.updateCrumbs();
            },
            () => renderBooksModal(),
          );
          return;
        }
        if (act === "delete" && bookId) {
          if (Object.keys(store.library.books).length <= 1) return;
          const bb = store.library.books[bookId];
          if (!(await confirmDialog(t("books.confirmDelete", { name: bb.name })))) return;
          store.deleteBook(bookId);
          this.ctx.viewport.applyView();
          this.ctx.canvas.render();
          this.ctx.panels.updatePinnedUI();
          renderBooksModal();
          return;
        }
        const item = tgt.closest(".book-item") as HTMLElement | null;
        if (item && item.dataset.book) {
          const targetId = item.dataset.book;
          this.closeModal();
          if (targetId !== store.library.currentBookId) this.ctx.canvas.switchBook(targetId);
        }
      };
      this.modalContent.onchange = (e) => {
        const sel = e.target as HTMLSelectElement;
        if (sel.classList.contains("status-select")) {
          const bid = sel.dataset.book ?? "";
          store.setBookStatus(bid, sel.value as BookStatus);
          this.ctx.canvas.updateCrumbs();
          renderBooksModal();
        }
      };
    };
    renderBooksModal();
  }

  private createNewBook(): void {
    this.ctx.store.createBook();
    this.ctx.onboarding.pruneEmptyStarterSection();
    this.ctx.viewport.applyView();
    this.ctx.canvas.render();
    this.ctx.panels.updatePinnedUI();
    this.closeModal();
    toast(t("books.created"));
  }

  /** Диалог выбора каркаса нового раздела: пустой или один из писательских пресетов. */
  openNewBookPresetModal(): void {
    const store = this.ctx.store;
    let html =
      '<div class="modal-header"><h2>' +
      escapeHtml(t("books.newTitle")) +
      '</h2><button class="modal-close" data-act="close">×</button></div>' +
      '<p class="nb-hint">' +
      escapeHtml(t("books.newHint")) +
      "</p>" +
      '<div class="preset-grid">' +
      '<button class="preset-card" data-preset="empty">' +
      '<span class="preset-icon">📄</span>' +
      '<span class="preset-name">' +
      escapeHtml(t("books.emptyCardName")) +
      "</span>" +
      '<span class="preset-desc">' +
      escapeHtml(t("books.emptyCardDesc")) +
      "</span>" +
      "</button>";
    const templateIds: StartTemplateId[] = ["novel", "diary"];
    for (const templateId of templateIds) {
      const meta = START_TEMPLATES.find((tpl) => tpl.id === templateId);
      if (!meta) continue;
      html +=
        '<button class="preset-card" data-template="' +
        escapeHtml(meta.id) +
        '">' +
        '<span class="preset-icon">' +
        escapeHtml(meta.icon) +
        "</span>" +
        '<span class="preset-name">' +
        escapeHtml(meta.name) +
        "</span>" +
        '<span class="preset-desc">' +
        escapeHtml(meta.description) +
        "</span>" +
        "</button>";
    }
    for (const p of WRITER_PRESETS) {
      html +=
        '<button class="preset-card" data-preset="' +
        p.id +
        '">' +
        '<span class="preset-icon">' +
        escapeHtml(p.icon) +
        "</span>" +
        '<span class="preset-name">' +
        escapeHtml(p.name) +
        "</span>" +
        '<span class="preset-desc">' +
        escapeHtml(p.description) +
        "</span>" +
        "</button>";
    }
    html += "</div>";
    this.openModal(html);
    this.refreshHandler = () => this.openNewBookPresetModal();
    this.modalContent.onclick = (e) => {
      const tot = e.target as HTMLElement;
      if (tot.closest('[data-act="close"]')) {
        this.closeModal();
        return;
      }
      const card = tot.closest(".preset-card") as HTMLElement | null;
      if (!card) return;
      if (card.dataset.template) {
        const book = store.createBookFromTemplate(card.dataset.template as StartTemplateId);
        this.ctx.onboarding.pruneEmptyStarterSection();
        this.ctx.viewport.applyView();
        this.ctx.canvas.render();
        this.ctx.panels.updatePinnedUI();
        this.closeModal();
        toast(t("books.createdNamed", { name: book.name }));
        return;
      }
      const presetId = card.dataset.preset;
      if (!presetId || presetId === "empty") {
        this.createNewBook();
        return;
      }
      const book = store.createBookFromPreset(presetId as WriterPresetId);
      this.ctx.onboarding.pruneEmptyStarterSection();
      this.ctx.viewport.applyView();
      this.ctx.canvas.render();
      this.ctx.panels.updatePinnedUI();
      this.closeModal();
      toast(t("books.createdNamed", { name: book.name }));
    };
  }

  // ===== Вставка готовых заготовок (сниппетов) =====

  openSnippetPanel(): void {
    const store = this.ctx.store;
    let filter: "all" | "writer" | "everyday" | "mine" = "all";

    const render = (): void => {
      const tabs: Array<{ k: "all" | "writer" | "everyday" | "mine"; label: string }> = [
        { k: "all", label: t("snippets.tabAll") },
        { k: "writer", label: t("snippets.tabWriter") },
        { k: "everyday", label: t("snippets.tabEveryday") },
        { k: "mine", label: t("snippets.tabMine") },
      ];
      let tabsHtml = '<div class="scope-tabs snippet-tabs">';
      for (const tab of tabs) {
        tabsHtml +=
          '<button class="scope-tab snippet-tab' +
          (filter === tab.k ? " active" : "") +
          '" data-filter="' +
          tab.k +
          '">' +
          escapeHtml(tab.label) +
          "</button>";
      }
      tabsHtml += "</div>";

      const items = SNIPPET_TEMPLATES.filter((s) => filter === "all" || s.category === filter);
      let html =
        '<div class="modal-header"><h2>' +
        escapeHtml(t("snippets.title")) +
        '</h2><button class="modal-close" data-act="close">×</button></div>' +
        '<p class="nb-hint">' +
        escapeHtml(t("snippets.hint")) +
        "</p>" +
        tabsHtml;
      if (filter === "mine") {
        const mine = Array.isArray(store.library.userTemplates) ? store.library.userTemplates : [];
        if (mine.length === 0) {
          html += '<div class="search-empty">' + escapeHtml(t("snippets.mineEmpty")) + "</div>";
        } else {
          html += '<div class="preset-grid snippet-grid">';
          for (const tpl of mine) {
            const count = Object.keys(tpl.fragment && tpl.fragment.nodes ? tpl.fragment.nodes : {}).length;
            html +=
              '<div class="preset-card snippet-card user-template-card" data-user-template="' +
              escapeHtml(tpl.id) +
              '" role="button" tabindex="0">' +
              '<span class="preset-icon">💾</span>' +
              '<span class="preset-name">' +
              escapeHtml(tpl.name) +
              "</span>" +
              '<span class="preset-desc">' +
              escapeHtml(t("snippets.mineDesc", { count })) +
              "</span>" +
              '<button type="button" class="ut-delete" data-act="delete-template" data-template-id="' +
              escapeHtml(tpl.id) +
              '" title="' +
              escapeHtml(t("common.delete")) +
              '">🗑</button>' +
              "</div>";
          }
          html += "</div>";
        }
      } else {
        html += '<div class="preset-grid snippet-grid">';
        for (const s of items) {
          html +=
            '<button class="preset-card snippet-card" data-snippet="' +
            s.id +
            '" data-category="' +
            s.category +
            '">' +
            '<span class="preset-icon">' +
            escapeHtml(s.icon) +
            "</span>" +
            '<span class="preset-name">' +
            escapeHtml(s.name) +
            "</span>" +
            '<span class="preset-desc">' +
            escapeHtml(s.description) +
            "</span></button>";
        }
        html += "</div>";
      }
      this.openModal(html);
      this.refreshHandler = () => render();

      this.modalContent.onclick = async (e) => {
        const tgt = e.target as HTMLElement;
        if (tgt.closest('[data-act="close"]')) {
          this.closeModal();
          return;
        }
        const tab = tgt.closest(".snippet-tab") as HTMLElement | null;
        if (tab) {
          filter = (tab.dataset.filter ?? "all") as "all" | "writer" | "everyday" | "mine";
          render();
          return;
        }
        const delBtn = tgt.closest('[data-act="delete-template"]') as HTMLElement | null;
        if (delBtn) {
          const tplId = delBtn.dataset.templateId ?? "";
          const tpl = (store.library.userTemplates || []).find((item) => item.id === tplId);
          if (!tpl) return;
          if (!(await confirmDialog(t("snippets.confirmDelete", { name: tpl.name })))) return;
          store.deleteUserTemplate(tplId);
          toast(t("snippets.deleted"));
          render();
          return;
        }
        const userCard = tgt.closest(".user-template-card") as HTMLElement | null;
        if (userCard) {
          const tplId = userCard.dataset.userTemplate ?? "";
          const tpl = (store.library.userTemplates || []).find((item) => item.id === tplId);
          if (!tpl) return;
          const c = this.ctx.viewport.worldCenter();
          const nodes = store.insertUserTemplate(tplId, c.x, c.y);
          if (nodes.length === 0) return;
          this.ctx.viewport.applyView();
          this.ctx.canvas.render();
          this.ctx.canvas.updateEmptyHint();
          this.ctx.panels.updatePinnedUI();
          this.closeModal();
          toast(t("snippets.inserted", { name: tpl.name }));
          return;
        }
        const card = tgt.closest(".snippet-card") as HTMLElement | null;
        if (!card) return;
        const snippetId = card.dataset.snippet as SnippetId | undefined;
        if (!snippetId) return;
        const meta = SNIPPET_TEMPLATES.find((s) => s.id === snippetId);
        store.applySnippetToCurrentGraph(snippetId);
        this.ctx.viewport.applyView();
        this.ctx.canvas.render();
        this.ctx.canvas.updateEmptyHint();
        this.ctx.panels.updatePinnedUI();
        this.closeModal();
        toast(t("snippets.inserted", { name: meta ? meta.name : snippetId }));
      };
    };

    render();
  }

  /** Модалка ввода имени и сохранения выделения/текста в пользовательские шаблоны. */
  openSaveTemplateModal(mode: "selection" | "text", text?: string): void {
    const store = this.ctx.store;
    if (mode === "selection") {
      const g = store.currentGraph();
      const ids = store.isSelectMode
        ? Array.from(store.selectedNodes)
        : store.selected
          ? [store.selected]
          : [];
      if (!ids.some((id) => !!g.nodes[id])) {
        toast(t("templateSave.emptySelection"));
        return;
      }
    } else if (!text || !text.trim()) {
      toast(t("page.selectFirst"));
      return;
    }
    const html =
      '<div class="modal-header"><h2>' +
      escapeHtml(t("templateSave.title")) +
      '</h2><button class="modal-close" data-act="cancel">×</button></div>' +
      '<input type="text" class="search-input" id="templateNameInput" placeholder="' +
      escapeHtml(t("templateSave.placeholder")) +
      '" autocomplete="off">' +
      '<div class="book-actions">' +
      '<button class="tool" id="templateSaveApply" style="font-size:13px;padding:7px 12px">' +
      escapeHtml(t("common.save")) +
      "</button>" +
      '<button class="tool" id="templateSaveCancel" style="font-size:13px;padding:7px 12px">' +
      escapeHtml(t("common.cancel")) +
      "</button>" +
      "</div>";
    this.openModal(html);
    this.refreshHandler = () => this.openSaveTemplateModal(mode, text);
    const input = getEl<HTMLInputElement>("templateNameInput");
    const apply = (): void => {
      const name = ((input && input.value) || "").trim() || t("templateSave.untitled");
      const tpl =
        mode === "text"
          ? store.saveTextAsTemplate(name, text || "")
          : store.saveSelectionAsTemplate(name);
      if (!tpl) {
        toast(t("templateSave.emptySelection"));
        return;
      }
      this.closeModal();
      toast(t("templateSave.saved", { name: tpl.name }));
    };
    const cancel = (): void => {
      this.closeModal();
    };
    if (input) {
      input.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Enter") {
          e.preventDefault();
          apply();
        } else if (e.key === "Escape") {
          e.preventDefault();
          cancel();
        }
      });
      input.focus();
      input.select();
    }
    const applyBtn = getEl("templateSaveApply");
    if (applyBtn) applyBtn.onclick = apply;
    const cancelBtn = getEl("templateSaveCancel");
    if (cancelBtn) cancelBtn.onclick = cancel;
    this.modalContent.onclick = (e) => {
      if ((e.target as HTMLElement).closest('[data-act="cancel"]')) cancel();
    };
  }

  /** Встроенное окно переименования (не зависит от window.prompt в WebView2/WebKitGTK). */
  private openRenameBookModal(
    initial: string,
    onApply: (name: string) => void,
    onCancel: () => void,
  ): void {
    const html =
      '<div class="modal-header"><h2>' +
      escapeHtml(t("rename.title")) +
      '</h2><button class="modal-close" data-act="cancel">×</button></div>' +
      '<input type="text" class="search-input" id="renameBookInput" value="' +
      escapeHtml(initial) +
      '" placeholder="' +
      escapeHtml(t("rename.placeholder")) +
      '" autocomplete="off">' +
      '<div class="book-actions">' +
      '<button class="tool" id="renameBookApply" style="font-size:13px;padding:7px 12px">' +
      escapeHtml(t("common.save")) +
      "</button>" +
      '<button class="tool" id="renameBookCancel" style="font-size:13px;padding:7px 12px">' +
      escapeHtml(t("common.cancel")) +
      "</button>" +
      "</div>";
    this.openModal(html);
    this.refreshHandler = () => this.openRenameBookModal(initial, onApply, onCancel);
    const input = getEl<HTMLInputElement>("renameBookInput");
    const apply = (): void => {
      const value = (input?.value || "").trim();
      if (!value) return;
      this.closeModal();
      onApply(value);
    };
    const cancel = (): void => {
      this.closeModal();
      onCancel();
    };
    if (input) {
      input.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Enter") {
          e.preventDefault();
          apply();
        } else if (e.key === "Escape") {
          e.preventDefault();
          cancel();
        }
      });
      input.focus();
      input.select();
    }
    const applyBtn = getEl("renameBookApply");
    if (applyBtn) applyBtn.onclick = apply;
    const cancelBtn = getEl("renameBookCancel");
    if (cancelBtn) cancelBtn.onclick = cancel;
    this.modalContent.onclick = (e) => {
      if ((e.target as HTMLElement).closest('[data-act="cancel"]')) cancel();
    };
  }

  private bookStats(book: Book): { count: number; chars: number } {
    let count = 0;
    let chars = 0;
    traverseGraph(book.root, (n) => {
      count++;
      chars += (n.text || "").length;
    });
    return { count, chars };
  }

  // ===== Поиск =====

  openSearchPanel(): void {
    const store = this.ctx.store;
    const defaultScope: SearchScope = store.path.length > 0 ? "branch" : "book";
    let currentScope: SearchScope = defaultScope;
    const html =
      '<div class="modal-header"><h2>' +
      escapeHtml(t("search.title")) +
      '</h2><button class="modal-close" data-act="close">×</button></div>' +
      '<input type="text" class="search-input" id="searchInput" placeholder="' +
      escapeHtml(t("search.placeholder")) +
      '" autocomplete="off" enterkeyhint="search" autocapitalize="none" autocorrect="off" spellcheck="false">' +
      '<div class="scope-tabs" id="scopeTabs">' +
      '<button class="scope-tab" data-scope="branch">' +
      escapeHtml(t("search.scope.branch")) +
      "</button>" +
      '<button class="scope-tab" data-scope="book">' +
      escapeHtml(t("search.scope.book")) +
      "</button>" +
      '<button class="scope-tab" data-scope="all">' +
      escapeHtml(t("search.scope.all")) +
      "</button>" +
      "</div>" +
      '<div id="emojiChips" class="emoji-chips"></div>' +
      '<button id="btnHighlightEmoji" class="search-highlight-btn" style="display:none">' +
      escapeHtml(t("search.highlight")) +
      "</button>" +
      '<div id="searchResults"><div class="search-empty">' +
      escapeHtml(t("search.emptyPrompt")) +
      "</div></div>";
    this.openModal(html);
    this.refreshHandler = () => this.openSearchPanel();

    const input = getEl<HTMLInputElement>("searchInput");
    const scopeTabs = getEl("scopeTabs");
    const chipsBox = getEl("emojiChips");
    const highlightBtn = getEl("btnHighlightEmoji");
    if (!input || !scopeTabs || !chipsBox || !highlightBtn) return;
    let currentEmoji: string | null = store.activeEmojiFilter || null;

    const updateScopeTabsUI = (): void => {
      const btns = scopeTabs.querySelectorAll(".scope-tab");
      for (const b of Array.from(btns)) {
        (b as HTMLElement).classList.toggle("active", (b as HTMLElement).dataset.scope === currentScope);
      }
      if (store.path.length === 0) {
        const branchBtn = scopeTabs.querySelector('[data-scope="branch"]');
        if (branchBtn) branchBtn.textContent = t("search.scope.tree");
      }
    };

    const getSearchTargets = (): { book: Book; graph: Graph; basePath: string[] }[] => {
      if (currentScope === "all") {
        return Object.values(store.library.books).map((b) => ({ book: b, graph: b.root, basePath: [] as string[] }));
      }
      const book = store.currentBook();
      if (!book) return [];
      if (currentScope === "branch" && store.path.length > 0) {
        return [{ book, graph: store.currentGraph(), basePath: store.path.slice() }];
      }
      return [{ book, graph: book.root, basePath: [] as string[] }];
    };

    const rebuildChips = (): void => {
      const targets = getSearchTargets();
      const stats: Record<string, { emoji: string; count: number }> = {};
      for (const t of targets) {
        const st = this.collectEmojiStatsFromGraph(t.graph);
        for (const k of Object.keys(st)) {
          if (!stats[k]) stats[k] = { emoji: k, count: 0 };
          stats[k].count += st[k].count;
        }
      }
      const pinned = store.getBookPinned();
      const keySet: Record<string, boolean> = {};
      Object.keys(stats).forEach((k) => {
        keySet[k] = true;
      });
      if (currentScope !== "all") pinned.forEach((k) => (keySet[k] = true));
      const keys = Object.keys(keySet);
      keys.sort((a, b) => {
        const pa = pinned.indexOf(a);
        const pb = pinned.indexOf(b);
        if (pa !== -1 || pb !== -1) {
          if (pa === -1) return 1;
          if (pb === -1) return -1;
          return pa - pb;
        }
        return (stats[b] ? stats[b].count : 0) - (stats[a] ? stats[a].count : 0);
      });
      chipsBox.innerHTML = "";
      if (keys.length === 0) {
        chipsBox.innerHTML =
          '<span style="font-size:12px;color:var(--text-dim)">' + escapeHtml(t("search.noEmoji")) + "</span>";
        return;
      }
      keys.forEach((k) => {
        const count = stats[k] ? stats[k].count : 0;
        const isPin = store.isPinnedEmoji(k);
        const chip = el<HTMLDivElement>("div", "emoji-chip" + (currentEmoji === k ? " active" : ""));
        chip.innerHTML = "<span>" + escapeHtml(k) + '</span><span class="cnt">' + count + "</span>";
        if (currentScope !== "all") {
          const pinBtn = el<HTMLButtonElement>("button", "pin-btn" + (isPin ? " pinned" : ""), isPin ? "★" : "☆");
          pinBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            store.togglePinEmoji(k);
            this.ctx.panels.updatePinnedUI();
            rebuildChips();
            updateHighlightBtn();
          });
          chip.appendChild(pinBtn);
        }
        chip.addEventListener("click", () => {
          currentEmoji = currentEmoji === k ? null : k;
          rebuildChips();
          updateHighlightBtn();
          runSearch();
        });
        chipsBox.appendChild(chip);
      });
    };

    const updateHighlightBtn = (): void => {
      if (currentEmoji) {
        highlightBtn.style.display = "block";
        highlightBtn.textContent = t("search.highlightWith", { emoji: currentEmoji });
      } else highlightBtn.style.display = "none";
    };

    let searchSeq = 0;
    const runSearch = async (): Promise<void> => {
      const seq = ++searchSeq;
      const raw = input.value.trim().normalize("NFC");
      const qLower = raw.toLowerCase().normalize("NFC");
      const results: SearchHit[] = [];
      if (raw || currentEmoji) {
        try {
          const found = await this.ctx.store.search({
            text: raw,
            scope: currentScope,
            emoji: currentEmoji ?? undefined,
          });
          if (seq !== searchSeq) return;
          for (const r of found) {
            const book = store.library.books[r.bookId];
            if (!book) continue;
            const ref = findNodeInBook(book, r.nodeId);
            if (!ref) continue;
            results.push({ node: ref.node, path: r.path.slice(), book });
          }
        } catch (err) {
          console.error(t("search.errorConsole"), err);
          toast(t("search.error", { message: (err as Error).message || String(err) }), 2200);
        }
      }
      if (seq !== searchSeq) return;
      this.renderResults(qLower, currentEmoji, results);
      store.events.emit({
        type: "searchCompleted",
        text: raw,
        emoji: currentEmoji,
        nodeIds: results.map((r) => r.node.id),
      });
    };

    updateScopeTabsUI();
    scopeTabs.onclick = (e) => {
      const btn = (e.target as HTMLElement).closest(".scope-tab") as HTMLElement | null;
      if (!btn) return;
      currentScope = (btn.dataset.scope ?? "book") as SearchScope;
      updateScopeTabsUI();
      rebuildChips();
      updateHighlightBtn();
      runSearch();
    };
    input.addEventListener("input", runSearch);
    input.addEventListener("change", runSearch);
    input.addEventListener("compositionend", runSearch);
    input.addEventListener("keydown", (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        runSearch();
        input.blur();
      }
    });
    highlightBtn.onclick = () => {
      if (!currentEmoji) return;
      this.ctx.panels.setEmojiFilter(currentEmoji);
      this.closeModal();
      const hiddenCount = store.findHiddenEmojiMatches(currentEmoji).length;
      if (hiddenCount > 0) {
        toast(t("search.highlightedNested", { emoji: currentEmoji, count: hiddenCount }), 2200);
      } else {
        toast(t("search.highlighted", { emoji: currentEmoji }));
      }
    };
    rebuildChips();
    updateHighlightBtn();
    runSearch();
    input.focus();
    this.modalContent.onclick = (e) => {
      const t = e.target as HTMLElement;
      if (t.dataset.act === "close") {
        this.closeModal();
        return;
      }
      const r = t.closest(".search-result") as HTMLElement | null;
      if (r && r.dataset.bookId && r.dataset.nodeId) {
        this.jumpToResult(r.dataset.bookId, r.dataset.nodeId, JSON.parse(r.dataset.path || "[]") as string[]);
      }
    };
  }

  private collectEmojiStatsFromGraph(rootGraph: Graph): Record<string, { emoji: string; count: number }> {
    const stats: Record<string, { emoji: string; count: number }> = {};
    const walk = (g: Graph): void => {
      for (const id of Object.keys(g.nodes)) {
        const n = g.nodes[id];
        const ic = resolveIcon(n.icon);
        if (ic) {
          if (!stats[ic]) stats[ic] = { emoji: ic, count: 0 };
          stats[ic].count++;
        }
        if (n.child) walk(n.child);
      }
    };
    walk(rootGraph);
    return stats;
  }

  private renderResults(q: string, emoji: string | null, results: SearchHit[]): void {
    const box = getEl("searchResults");
    if (!box) return;
    if (!q && !emoji) {
      box.innerHTML = '<div class="search-empty">' + escapeHtml(t("search.emptyPrompt")) + "</div>";
      return;
    }
    if (results.length === 0) {
      box.innerHTML = '<div class="search-empty">' + escapeHtml(t("search.nothing")) + "</div>";
      return;
    }
    let html = "";
    for (let i = 0; i < results.length && i < 150; i++) {
      const r = results[i];
      const ic = resolveIcon(r.node.icon);
      const pathJson = JSON.stringify(r.path).replace(/'/g, "&#39;").replace(/"/g, "&quot;");
      const displayText =
        r.node.type === "page" && r.node.pageTitle ? r.node.pageTitle + " · " + (r.node.text || "") : r.node.text || "";
      html +=
        '<div class="search-result" data-book-id="' +
        r.book.id +
        '" data-node-id="' +
        r.node.id +
        '" data-path="' +
        pathJson +
        '">' +
        '<div class="sr-text">' +
        (ic ? escapeHtml(ic) + " " : "") +
        (r.node.type === "page" ? "📄 " : "") +
        "§" +
        (r.node.num || "?") +
        " · " +
        highlightMatch(displayText, q) +
        "</div>" +
        '<div class="sr-path">' +
        escapeHtml(pathStringFromIds(r.book, r.path)) +
        "</div></div>";
    }
    if (results.length > 150) {
      html +=
        '<div class="search-empty">' + escapeHtml(t("search.more", { count: results.length - 150 })) + "</div>";
    }
    box.innerHTML = html;
  }

  private jumpToResult(bookId: string, nodeId: string, path: string[]): void {
    this.closeModal();
    this.ctx.canvas.jumpToRef({ bookId, path, nodeId }, false);
  }

  // ===== Эмодзи-совпадения во вложенных графах =====

  openEmojiMatchesModal(emoji: string, matches: { bookId: string; bookName: string; path: string[]; nodeId: string; num: number | string; text: string }[]): void {
    const store = this.ctx.store;
    let html =
      '<div class="modal-header"><h2>' +
      escapeHtml(t("emojiMatches.title", { emoji })) +
      '</h2><button class="modal-close" data-act="close">×</button></div>';
    if (!matches || matches.length === 0) {
      html += '<div class="search-empty">' + escapeHtml(t("emojiMatches.empty")) + "</div>";
    } else {
      for (let i = 0; i < matches.length; i++) {
        const m = matches[i];
        const book = store.library.books[m.bookId];
        let preview = (m.text || "").trim().replace(/\s+/g, " ");
        if (preview.length > 70) preview = preview.slice(0, 70) + "…";
        html +=
          '<div class="nested-match-item" data-match-idx="' +
          i +
          '">' +
          '<div class="ni-title">' +
          escapeHtml(emoji) +
          " §" +
          escapeHtml(String(m.num)) +
          " · " +
          escapeHtml(m.bookName) +
          "</div>" +
          '<div class="ni-preview">' +
          escapeHtml(preview || t("emojiMatches.noText")) +
          "</div>" +
          '<div class="ni-origin">📍 ' +
          escapeHtml(pathStringFromIds(book, m.path)) +
          "</div></div>";
      }
    }
    this.openModal(html);
    this.refreshHandler = () => this.openEmojiMatchesModal(emoji, matches);
    this.modalContent.onclick = (e) => {
      const tot = e.target as HTMLElement;
      if (tot.dataset.act === "close") {
        this.closeModal();
        return;
      }
      const item = tot.closest(".nested-match-item") as HTMLElement | null;
      if (item) {
        const idx = parseInt(item.dataset.matchIdx ?? "0", 10);
        const target = matches[idx];
        if (target) {
          this.closeModal();
          this.ctx.canvas.jumpToRef(target, false);
          toast(t("emojiMatches.jump", { emoji, num: target.num }));
        }
      }
    };
  }

  // ===== Линковка термина =====

  openLinkTargetModal(term: string, existingIdx: number | null): void {
    const store = this.ctx.store;
    const html =
      '<div class="modal-header"><h2>' +
      escapeHtml(t("link.title", { term })) +
      '</h2><button class="modal-close" data-act="close">×</button></div>' +
      '<p style="font-size:12px;color:var(--text-muted);margin:0 0 10px">' +
      escapeHtml(t("link.hint")) +
      "</p>" +
      '<input type="text" class="search-input" id="linkSearchInput" value="' +
      escapeHtml(term) +
      '" placeholder="' +
      escapeHtml(t("link.placeholder")) +
      '" autocomplete="off" enterkeyhint="search" autocapitalize="none" autocorrect="off" spellcheck="false">' +
      '<label class="search-opt"><input type="checkbox" id="linkAllBooks"> ' +
      escapeHtml(t("link.allBooks")) +
      "</label>" +
      '<div class="book-actions"><button class="tool" id="btnCreateTargetBlock" style="font-size:13px;padding:7px 12px">' +
      escapeHtml(t("link.create", { term })) +
      "</button></div>" +
      '<div id="linkTargetResults"></div>';
    this.openModal(html);
    this.refreshHandler = () => this.openLinkTargetModal(term, existingIdx);

    const input = getEl<HTMLInputElement>("linkSearchInput");
    const allCheck = getEl<HTMLInputElement>("linkAllBooks");
    const resultsBox = getEl("linkTargetResults");
    const createBtn = getEl("btnCreateTargetBlock");
    if (!input || !allCheck || !resultsBox || !createBtn) return;

    const runSearch = (): void => {
      const q = input.value.trim().normalize("NFC").toLowerCase().normalize("NFC");
      if (!q) {
        resultsBox.innerHTML =
          '<div class="search-empty">' + escapeHtml(t("link.typeWord")) + "</div>";
        return;
      }
      const allBooks = allCheck.checked ? Object.values(store.library.books) : [store.currentBook()].filter((b): b is Book => !!b);
      const results: LinkTargetHit[] = [];
      for (const bk of allBooks) {
        const walk = (g: Graph, path: string[]): void => {
          for (const id of Object.keys(g.nodes)) {
            const n = g.nodes[id];
            const hay = ((n.text || "") + " " + (n.pageTitle || "")).normalize("NFC").toLowerCase();
            if (hay.indexOf(q) !== -1) {
              const skipCurrent = this.ctx.page.currentNode && bk.id === this.ctx.page.currentBookId && id === this.ctx.page.currentNode.id;
              if (!skipCurrent) results.push({ book: bk, node: n, path: path.slice() });
            }
            if (n.child) walk(n.child, path.concat([id]));
          }
        };
        walk(bk.root, []);
      }
      if (results.length === 0) {
        resultsBox.innerHTML =
          '<div class="search-empty">' + escapeHtml(t("link.noneCreate")) + "</div>";
        return;
      }
      let rHtml = "";
      for (let i = 0; i < results.length && i < 50; i++) {
        const r = results[i];
        const disp = (r.node.pageTitle ? r.node.pageTitle + " · " : "") + (r.node.text || "");
        const pathJson = JSON.stringify(r.path).replace(/'/g, "&#39;").replace(/"/g, "&quot;");
        rHtml +=
          '<div class="link-target-item" data-book-id="' +
          r.book.id +
          '" data-node-id="' +
          r.node.id +
          '" data-path="' +
          pathJson +
          '">' +
          '<div class="sr-text">§' +
          (r.node.num || "?") +
          " · " +
          highlightMatch(disp, q) +
          "</div>" +
          '<div class="sr-path">' +
          escapeHtml(pathStringFromIds(r.book, r.path)) +
          "</div></div>";
      }
      resultsBox.innerHTML = rHtml;
    };

    input.addEventListener("input", runSearch);
    input.addEventListener("change", runSearch);
    input.addEventListener("compositionend", runSearch);
    input.addEventListener("keydown", (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        runSearch();
        input.blur();
      }
    });
    allCheck.addEventListener("change", runSearch);
    runSearch();
    input.focus();

    createBtn.onclick = () => {
      const book = store.currentBook();
      if (!book) return;
      const newN = store.createTargetNode(term);
      this.ctx.page.applyTermMark(term, book.id, store.path.slice(), newN.id, existingIdx);
      this.closeModal();
      toast(t("link.createdToast", { term }));
    };

    this.modalContent.onclick = (e) => {
      const tot = e.target as HTMLElement;
      if (tot.closest('[data-act="close"]')) {
        this.closeModal();
        return;
      }
      const item = tot.closest(".link-target-item") as HTMLElement | null;
      if (item) {
        const bid = item.dataset.bookId ?? "";
        const nid = item.dataset.nodeId ?? "";
        const pth = JSON.parse(item.dataset.path || "[]") as string[];
        this.ctx.page.applyTermMark(term, bid, pth, nid, existingIdx);
        this.closeModal();
      }
    };
  }

  // ===== Карточка метки =====

  openMarkDetailsModal(idx: number): void {
    const n = this.ctx.page.currentNode;
    if (!n || !n.termMarks || !n.termMarks[idx]) return;
    const mark = n.termMarks[idx];
    const store = this.ctx.store;
    const tb = store.library.books[mark.targetBookId];
    const found = tb ? findNodeInBook(tb, mark.targetNodeId) : null;
    let html =
      '<div class="modal-header"><h2>' +
      escapeHtml(t("markDetails.title", { term: mark.term })) +
      '</h2><button class="modal-close" data-act="close">×</button></div>';
    if (found && tb) {
      const tNode = found.node;
      const title = (tNode.pageTitle || ((tNode.text || "").split("\n")[0] || t("markDetails.blockFallback"))).slice(0, 40);
      let prev = (tNode.text || "").trim().replace(/\s+/g, " ");
      if (prev.length > 120) prev = prev.slice(0, 120) + "…";
      html +=
        '<div class="archive-item">' +
        '<div class="ai-title">§' +
        (tNode.num || "?") +
        " · " +
        escapeHtml(title) +
        "</div>" +
        '<div class="ai-preview">' +
        escapeHtml(prev || t("markDetails.noText")) +
        "</div>" +
        '<div class="ai-origin">📍 ' +
        escapeHtml(pathStringFromIds(tb, found.path)) +
        "</div></div>";
    } else {
      html +=
        '<div class="search-empty" style="color:var(--danger-text)">' +
        escapeHtml(t("markDetails.targetMissing")) +
        "</div>";
    }
    html +=
      '<div class="book-actions">' +
      (found
        ? '<button class="tool" id="mdGo" style="font-size:13px;padding:7px 12px">' +
          escapeHtml(t("markDetails.go")) +
          "</button>"
        : "") +
      '<button class="tool" id="mdReassign" style="font-size:13px;padding:7px 12px">' +
      escapeHtml(t("markDetails.reassign")) +
      "</button>" +
      '<button class="tool" id="mdDelete" style="font-size:13px;padding:7px 12px;color:var(--danger-text-soft)">' +
      escapeHtml(t("markDetails.delete")) +
      "</button>" +
      "</div>";
    this.openModal(html);
    this.refreshHandler = () => this.openMarkDetailsModal(idx);

    const goBtn = getEl("mdGo");
    if (goBtn)
      goBtn.onclick = () => {
        this.closeModal();
        this.ctx.page.goToMarkTarget(mark);
      };
    const reassignBtn = getEl("mdReassign");
    if (reassignBtn)
      reassignBtn.onclick = () => {
        this.closeModal();
        this.openLinkTargetModal(mark.term, idx);
      };
    const deleteBtn = getEl("mdDelete");
    if (deleteBtn)
      deleteBtn.onclick = () => {
        this.closeModal();
        this.ctx.page.removeTermMark(idx);
      };
    this.modalContent.onclick = (e) => {
      if ((e.target as HTMLElement).closest('[data-act="close"]')) this.closeModal();
    };
  }

  // ===== Список меток =====

  openMarksListModal(): void {
    const n = this.ctx.page.currentNode;
    if (!n) return;
    const marks = n.termMarks || [];
    const store = this.ctx.store;
    let html =
      '<div class="modal-header"><h2>' +
      escapeHtml(t("marksList.title")) +
      '</h2><button class="modal-close" data-act="close">×</button></div>';
    if (marks.length === 0) {
      html += '<div class="search-empty">' + escapeHtml(t("marksList.empty")) + "</div>";
    } else {
      for (let i = 0; i < marks.length; i++) {
        const m = marks[i];
        const tb = store.library.books[m.targetBookId];
        const found = tb ? findNodeInBook(tb, m.targetNodeId) : null;
        const targetTitle = found
          ? "§" + (found.node.num || "?") + " · " + ((found.node.pageTitle || found.node.text || "").split("\n")[0] || "").slice(0, 30)
          : t("marksList.targetDeleted");
        const targetPath = tb ? pathStringFromIds(tb, found ? found.path : []) : "";
        html +=
          '<div class="mark-item" data-mark-idx="' +
          i +
          '">' +
          '<div class="mi-title">«' +
          escapeHtml(m.term) +
          "» → " +
          escapeHtml(targetTitle) +
          "</div>" +
          '<div class="mi-origin">📍 ' +
          escapeHtml(targetPath) +
          "</div>" +
          '<div class="mi-actions">' +
          (found ? '<button class="go">' + escapeHtml(t("marksList.go")) + "</button>" : "") +
          '<button class="reassign">' +
          escapeHtml(t("marksList.reassign")) +
          "</button>" +
          '<button class="delete">' +
          escapeHtml(t("marksList.delete")) +
          "</button>" +
          "</div></div>";
      }
    }
    this.openModal(html);
    this.refreshHandler = () => this.openMarksListModal();
    this.modalContent.onclick = (e) => {
      const tot = e.target as HTMLElement;
      if (tot.closest('[data-act="close"]')) {
        this.closeModal();
        return;
      }
      const item = tot.closest(".mark-item") as HTMLElement | null;
      if (!item) return;
      const idx = parseInt(item.dataset.markIdx ?? "0", 10);
      const mark = (n.termMarks || [])[idx];
      if (!mark) return;
      if (tot.classList.contains("go")) {
        this.closeModal();
        this.ctx.page.goToMarkTarget(mark);
      } else if (tot.classList.contains("reassign")) {
        this.closeModal();
        this.openLinkTargetModal(mark.term, idx);
      } else if (tot.classList.contains("delete")) {
        this.closeModal();
        this.ctx.page.removeTermMark(idx);
      }
    };
  }

  // ===== Статистика =====

  openStatsModal(text: string): void {
    const seconds = Math.max(1, Math.round(countWords(text) / 200));
    this.openModal(
      '<div class="modal-header"><h2>' +
        escapeHtml(t("stats.title")) +
        '</h2><button class="modal-close" data-act="close">×</button></div>' +
        '<p style="font-size:14px;line-height:1.7">' +
        t("stats.chars", { count: text.length }) +
        "<br>" +
        t("stats.words", { count: countWords(text) }) +
        "<br>" +
        t("stats.paragraphs", { count: text.split(/\n+/).filter(Boolean).length }) +
        "<br>" +
        t("stats.reading", { min: seconds }) +
        "</p>",
    );
    this.refreshHandler = () => this.openStatsModal(text);
    this.modalContent.onclick = (e) => {
      if ((e.target as HTMLElement).closest('[data-act="close"]')) this.closeModal();
    };
  }

  // ===== Справка =====

  openHelp(): void {
    const helpTabs = getHelpTabs();
    const helpState = { tab: "basics", query: "", open: new Set<string>(["basics:qs"]) };
    const stripHtml = (s: string): string => String(s).replace(/<[^>]*>/g, "");

    this.openModal(
      '<div class="modal-header"><h2>' +
        escapeHtml(t("help.title")) +
        '</h2><button class="modal-close" data-act="close">×</button></div>' +
        '<div class="h-toolbar">' +
        '<input type="text" class="h-search" id="helpSearch" placeholder="' +
        escapeHtml(t("help.searchPlaceholder")) +
        '" autocomplete="off" enterkeyhint="search" autocapitalize="none" autocorrect="off" spellcheck="false">' +
        '<button class="h-toggle-all" id="helpToggleAll">' +
        escapeHtml(t("help.expandAll")) +
        "</button>" +
        '<button class="h-toggle-all" id="helpStartTour">' +
        escapeHtml(t("help.tutorial")) +
        "</button>" +
        "</div>" +
        '<div class="h-tabs" id="helpTabs"></div>' +
        '<div id="helpBody"></div>',
    );
    this.refreshHandler = () => this.openHelp();

    const tabsEl = getEl("helpTabs");
    if (tabsEl) {
      helpTabs.forEach((t) => {
        const b = el<HTMLButtonElement>("button", "h-tab" + (t.id === helpState.tab ? " active" : ""), t.label);
        b.dataset.tab = t.id;
        tabsEl.appendChild(b);
      });
    }

    const renderBody = (): void => {
      const body = getEl("helpBody");
      if (!body) return;
      const q = helpState.query.trim().toLowerCase().normalize("NFC");
      let html = "";

      if (q) {
        let found = false;
        helpTabs.forEach((tab) => {
          tab.sections.forEach((sec) => {
            const titleMatch = sec.title.normalize("NFC").toLowerCase().indexOf(q) !== -1;
            const matchedItems = sec.items.filter((it) => {
              const hay = (stripHtml(it.text) + " " + it.badge).normalize("NFC").toLowerCase();
              return hay.indexOf(q) !== -1;
            });
            if (titleMatch || matchedItems.length) {
              found = true;
              const itemsToShow = titleMatch ? sec.items : matchedItems;
              html +=
                '<div class="h-acc open">' +
                '<div class="h-acc-head">' +
                '<span class="h-ico">' +
                sec.icon +
                "</span>" +
                '<span class="h-title">' +
                sec.title +
                '<span class="h-section-tab">' +
                tab.label +
                "</span></span>" +
                '<span class="h-arrow">▸</span>' +
                '</div><div class="h-acc-body">';
              itemsToShow.forEach((it) => {
                html +=
                  '<div class="h-item"><span class="h-badge">' +
                  it.badge +
                  '</span><span class="h-text">' +
                  it.text +
                  "</span></div>";
              });
              html += "</div></div>";
            }
          });
        });
        if (!found) {
          html =
            '<div class="h-empty">' +
            escapeHtml(t("help.notFound", { query: helpState.query })) +
            "</div>";
        }
      } else {
        const tab = helpTabs.find((t) => t.id === helpState.tab) || helpTabs[0];
        tab.sections.forEach((sec) => {
          const key = tab.id + ":" + sec.id;
          const isOpen = helpState.open.has(key);
          html +=
            '<div class="h-acc' +
            (isOpen ? " open" : "") +
            '">' +
            '<div class="h-acc-head" data-key="' +
            key +
            '">' +
            '<span class="h-ico">' +
            sec.icon +
            "</span>" +
            '<span class="h-title">' +
            sec.title +
            "</span>" +
            '<span class="h-arrow">▸</span>' +
            '</div><div class="h-acc-body">';
          sec.items.forEach((it) => {
            html +=
              '<div class="h-item"><span class="h-badge">' +
              it.badge +
              '</span><span class="h-text">' +
              it.text +
              "</span></div>";
          });
          html += "</div></div>";
        });
      }

      body.innerHTML = html;

      const tabs = getEl("helpTabs");
      if (tabs) {
        for (const b of Array.from(tabs.children)) {
          (b as HTMLElement).classList.toggle("active", (b as HTMLElement).dataset.tab === helpState.tab && !helpState.query.trim());
        }
      }

      const toggleBtn = getEl("helpToggleAll");
      if (toggleBtn) {
        if (helpState.query.trim()) toggleBtn.style.display = "none";
        else {
          toggleBtn.style.display = "";
          const curTab = helpTabs.find((t) => t.id === helpState.tab) || helpTabs[0];
          const allOpen = curTab.sections.every((s) => helpState.open.has(curTab.id + ":" + s.id));
          toggleBtn.textContent = allOpen ? t("help.collapseAll") : t("help.expandAll");
        }
      }
    };

    const helpSearch = getEl<HTMLInputElement>("helpSearch");
    if (helpSearch) {
      const syncHelpQuery = (): void => {
        helpState.query = helpSearch.value.normalize("NFC");
        renderBody();
      };
      helpSearch.addEventListener("input", syncHelpQuery);
      helpSearch.addEventListener("change", syncHelpQuery);
      helpSearch.addEventListener("compositionend", syncHelpQuery);
      helpSearch.addEventListener("keydown", (e) => {
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === "Enter") {
          e.preventDefault();
          e.stopPropagation();
          syncHelpQuery();
          helpSearch.blur();
        }
      });
    }

    const toggleAll = getEl("helpToggleAll");
    if (toggleAll)
      toggleAll.onclick = () => {
        const tab = helpTabs.find((t) => t.id === helpState.tab) || helpTabs[0];
        const allOpen = tab.sections.every((s) => helpState.open.has(tab.id + ":" + s.id));
        tab.sections.forEach((s) => {
          const key = tab.id + ":" + s.id;
          if (allOpen) helpState.open.delete(key);
          else helpState.open.add(key);
        });
        renderBody();
      };

    const startTourBtn = getEl("helpStartTour");
    if (startTourBtn)
      startTourBtn.onclick = () => {
        this.closeModal();
        void this.ctx.onboarding.restartTour();
      };

    this.modalContent.onclick = (e) => {
      const t = e.target as HTMLElement;
      if (t.closest('[data-act="close"]')) {
        this.closeModal();
        return;
      }
      const tabBtn = t.closest(".h-tab") as HTMLElement | null;
      if (tabBtn) {
        helpState.tab = tabBtn.dataset.tab ?? "basics";
        helpState.query = "";
        const search = getEl<HTMLInputElement>("helpSearch");
        if (search) search.value = "";
        renderBody();
        return;
      }
      const head = t.closest(".h-acc-head") as HTMLElement | null;
      if (head) {
        if (helpState.query.trim()) return;
        const key = head.dataset.key;
        if (!key) return;
        if (helpState.open.has(key)) helpState.open.delete(key);
        else helpState.open.add(key);
        renderBody();
      }
    };

    renderBody();
  }

  // ===== Импорт / Экспорт =====

  async exportCurrentBook(): Promise<void> {
    const store = this.ctx.store;
    const book = store.currentBook();
    if (!book) return;
    const data = {
      format: "plot-blueprint-book",
      version: 194,
      name: book.name,
      status: book.status,
      pinnedEmojis: book.pinnedEmojis || [],
      nextNum: book.nextNum,
      root: book.root,
    };
    const json = JSON.stringify(data, null, 1);
    const name = sanitizeFileName(book.name) + ".json";
    // В десктопе браузерный `<a download>` молча игнорируется — сохраняем через
    // нативный диалог; в браузере оставляем Blob-скачивание.
    if (vault.isDesktopVault()) {
      try {
        const path = await vault.saveTextFile(name, json, "json");
        if (path) toast(t("io.exportSection", { name: path }), 2400);
      } catch (err) {
        toast(t("io.error", { message: (err as Error).message }), 2200);
      }
      return;
    }
    const blob = new Blob([json], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast(t("io.exportSection", { name: book.name }));
  }

  importBookFromFile(file: File): void {
    const store = this.ctx.store;
    if (store.isSandbox) {
      toast(t("tutorial.blocked"));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => {
      toast(
        t("io.readError", { message: reader.error?.message || t("io.couldNotOpen") }),
        4000,
      );
    };
    reader.onload = () => {
      try {
        const result = applyBookImport(
          store.library,
          String(reader.result),
          file.name.replace(/\.json$/i, ""),
        );
        store.path = [];
        store.view = viewOrDefault(store.currentBook()?.root.view);
        this.ctx.panels.setEmojiFilter(null);
        this.ctx.viewport.applyView();
        this.ctx.canvas.render();
        store.resetHistory();
        store.scheduleSave();
        this.ctx.panels.updatePinnedUI();
        if (result.kind === "section") toast(t("io.importedSection"));
        else if (result.kind === "sections") {
          toast(t("io.importedSections", { count: result.count }));
        } else toast(t("io.imported"));
      } catch (err) {
        toast(t("io.importError", { message: (err as Error).message || String(err) }), 4000);
      }
    };
    reader.readAsText(file);
  }

  // ===== Vault и бэкапы (desktop only) =====

  openVaultPanel(): void {
    let backupsOpen = false;
    const openDays = new Set<string>();
    let daysSeeded = false;
    let keepLast = 5;
    const render = async (): Promise<void> => {
      let path = "";
      let backups: vault.BackupInfo[] = [];
      try {
        path = await vault.getVaultPath();
        backups = await vault.listBackups();
      } catch (err) {
        toast(t("vault.error", { message: (err as Error).message }), 2200);
      }
      let mobile = false;
      try {
        mobile = await vault.isMobilePlatform();
      } catch {
        mobile = false;
      }
      const note = this.ctx.page.getLastOpenedNote();
      const groups = groupBackupsByDay(backups);
      if (!daysSeeded && groups.length > 0) {
        openDays.add(groups[0].day);
        daysSeeded = true;
      }

      let html =
        '<div class="modal-header"><h2>' +
        escapeHtml(t("vault.title")) +
        '</h2><button class="modal-close" data-act="close">×</button></div>';
      html += '<div class="vault-section-title">' + escapeHtml(t("vault.storageFolder")) + "</div>";
      html += '<div class="vault-path">' + escapeHtml(path) + "</div>";
      if (mobile) {
        html += '<div class="vault-hint">' + escapeHtml(t("vault.mobileHint")) + "</div>";
      } else {
        html +=
          '<div class="book-actions"><button class="tool" data-act="choose-vault" style="font-size:13px;padding:7px 12px">' +
          escapeHtml(t("vault.chooseFolder")) +
          "</button></div>";
      }

      html +=
        '<div class="book-actions"><button class="tool" data-act="backup-now" style="font-size:13px;padding:7px 12px">' +
        escapeHtml(t("vault.createBackup")) +
        "</button></div>";
      html +=
        '<details class="vault-backups"' +
        (backupsOpen ? " open" : "") +
        '><summary class="vault-summary">' +
        escapeHtml(t("vault.backupsCount", { count: backups.length })) +
        "</summary>";
      if (backups.length === 0) {
        html += '<div class="search-empty">' + escapeHtml(t("vault.noBackups")) + "</div>";
      } else {
        html +=
          '<div class="vault-prune-row"><label class="vault-keep-label" for="vaultKeepSelect">' +
          escapeHtml(t("vault.keepLast")) +
          '</label><select id="vaultKeepSelect" class="vault-keep-select">';
        for (const n of [3, 5, 10]) {
          html +=
            '<option value="' +
            n +
            '"' +
            (n === keepLast ? " selected" : "") +
            ">" +
            n +
            "</option>";
        }
        html +=
          "</select>" +
          '<button class="tool vault-prune-btn" data-act="prune-backups"' +
          (backups.length <= keepLast ? " disabled" : "") +
          ">" +
          escapeHtml(t("vault.prune")) +
          "</button></div>";
        for (const group of groups) {
          html +=
            '<details class="vault-day" data-day="' +
            escapeHtml(group.day) +
            '"' +
            (openDays.has(group.day) ? " open" : "") +
            '><summary class="vault-day-summary">' +
            escapeHtml(group.day) +
            " · " +
            group.items.length +
            "</summary>";
          for (const b of group.items) {
            html +=
              '<div class="archive-item">' +
              '<div class="ai-title">' +
              escapeHtml(b.name) +
              "</div>" +
              '<div class="ai-preview">' +
              escapeHtml(formatBytes(b.size)) +
              " · " +
              formatTime(b.createdMs) +
              "</div>" +
              '<div class="ai-actions">' +
              '<button class="restore" data-act="restore-backup" data-path="' +
              escapeHtml(b.path) +
              '">' +
              escapeHtml(t("vault.restore")) +
              "</button>" +
              '<button class="delete" data-act="delete-backup" data-name="' +
              escapeHtml(b.name) +
              '">' +
              escapeHtml(t("vault.deleteBackup")) +
              "</button>" +
              "</div></div>";
          }
          html += "</details>";
        }
      }
      html += "</details>";

      html += '<div class="vault-section-title">' + escapeHtml(t("vault.library")) + "</div>";
      html +=
        '<div class="book-actions">' +
        '<button class="tool" data-act="export-riz" style="font-size:13px;padding:7px 12px">' +
        escapeHtml(t("vault.exportRiz")) +
        "</button>" +
        '<button class="tool" data-act="import-riz" style="font-size:13px;padding:7px 12px">' +
        escapeHtml(t("vault.importRiz")) +
        "</button>" +
        "</div>";

      html += '<div class="vault-section-title">' + escapeHtml(t("vault.exportSection")) + "</div>";
      html +=
        '<div class="book-actions vault-export-section">' +
        '<button class="tool" data-act="export-section-txt" style="font-size:13px;padding:7px 12px">' +
        escapeHtml(t("vault.toTxt")) +
        "</button>" +
        '<button class="tool" data-act="export-section-md" style="font-size:13px;padding:7px 12px">' +
        escapeHtml(t("vault.toMd")) +
        "</button>" +
        "</div>";

      if (note) {
        html += '<div class="vault-section-title">' + escapeHtml(t("vault.exportNote")) + "</div>";
        html +=
          '<div class="book-actions vault-export-section">' +
          '<button class="tool" data-act="export-note-txt" style="font-size:13px;padding:7px 12px">' +
          escapeHtml(t("vault.toTxt")) +
          "</button>" +
          '<button class="tool" data-act="export-note-md" style="font-size:13px;padding:7px 12px">' +
          escapeHtml(t("vault.toMd")) +
          "</button>" +
          "</div>";
      }

      this.openModal(html);
      this.refreshHandler = () => this.openVaultPanel();
      this.modalContent.classList.add("vault-panel");
      this.modalContent.onchange = (e) => {
        const sel = e.target as HTMLElement;
        if (sel instanceof HTMLSelectElement && sel.classList.contains("vault-keep-select")) {
          keepLast = parseInt(sel.value, 10) || keepLast;
          const btn = sel.parentElement?.querySelector('[data-act="prune-backups"]') as HTMLButtonElement | null;
          if (btn) btn.disabled = backups.length <= keepLast;
        }
      };
      this.modalContent.onclick = (e) => {
        const tgt = e.target as HTMLElement;
        const summary = tgt.closest("summary") as HTMLElement | null;
        if (summary) {
          const details = summary.parentElement;
          if (details && details.tagName === "DETAILS") {
            e.preventDefault();
            const d = details as HTMLDetailsElement;
            d.open = !d.open;
            if (d.classList.contains("vault-backups")) {
              backupsOpen = d.open;
            } else if (d.classList.contains("vault-day")) {
              const day = d.dataset.day ?? "";
              if (d.open) openDays.add(day);
              else openDays.delete(day);
            }
            return;
          }
        }
        void this.handleVaultAction(e, render).catch((err: unknown) => {
          toast(t("io.error", { message: (err as Error).message || String(err) }), 3000);
        });
      };
    };
    void render().catch((err: unknown) => {
      toast(t("vault.error", { message: (err as Error).message || String(err) }), 3000);
    });
  }

  private async handleVaultAction(e: MouseEvent, render: () => Promise<void>): Promise<void> {
    const el = (e.target as HTMLElement).closest("[data-act]") as HTMLElement | null;
    if (!el) return;
    const act = el.dataset.act;

    if (act === "close") {
      this.closeModal();
      return;
    }
    if (
      this.ctx.store.isSandbox &&
      (act === "choose-vault" ||
        act === "restore-backup" ||
        act === "import-riz" ||
        act === "delete-backup" ||
        act === "prune-backups")
    ) {
      toast(t("tutorial.blocked"));
      return;
    }
    if (act === "choose-vault") {
      try {
        const path = await vault.chooseVaultFolder();
        if (path) {
          await this.ctx.store.reloadFromDisk();
          this.refreshCanvasAfterReload();
          toast(t("vault.folderChanged", { path }), 2200);
        }
      } catch (err) {
        toast(t("io.error", { message: (err as Error).message }), 2200);
      }
      await render();
      return;
    }
    if (act === "backup-now") {
      try {
        await vault.backupVault();
        toast(t("vault.backupCreated"));
      } catch (err) {
        toast(t("io.error", { message: (err as Error).message }), 2200);
      }
      await render();
      return;
    }
    if (act === "restore-backup") {
      const path = el.dataset.path;
      if (!path) return;
      if (!(await confirmDialog(t("vault.confirmRestore")))) return;
      try {
        await vault.restoreBackup(path);
        await this.ctx.store.reloadFromDisk();
        this.refreshCanvasAfterReload();
        this.closeModal();
        toast(t("vault.restored"));
      } catch (err) {
        toast(t("io.error", { message: (err as Error).message }), 2200);
      }
      return;
    }
    if (act === "delete-backup") {
      const name = el.dataset.name;
      if (!name) return;
      if (!(await confirmDialog(t("vault.confirmDeleteBackup", { name })))) return;
      try {
        await vault.deleteBackup(name);
        toast(t("vault.backupDeleted"));
      } catch (err) {
        toast(t("io.error", { message: (err as Error).message }), 2200);
      }
      await render();
      return;
    }
    if (act === "prune-backups") {
      const sel = this.modalContent.querySelector<HTMLSelectElement>(".vault-keep-select");
      const keep = sel ? parseInt(sel.value, 10) : 0;
      if (!keep || keep <= 0) return;
      if (!(await confirmDialog(t("vault.confirmPrune", { count: keep })))) return;
      try {
        const removed = await vault.pruneBackups(keep);
        toast(t("vault.pruned", { count: removed }));
      } catch (err) {
        toast(t("io.error", { message: (err as Error).message }), 2200);
      }
      await render();
      return;
    }
    if (act === "export-riz") {
      try {
        const path = await vault.exportFullLibrary();
        if (path) toast(t("vault.exported", { path }), 2400);
      } catch (err) {
        toast(t("io.error", { message: (err as Error).message }), 2200);
      }
      return;
    }
    if (act === "import-riz") {
      try {
        const summary = await vault.importFullLibrary();
        if (summary) {
          await this.ctx.store.reloadFromDisk();
          this.refreshCanvasAfterReload();
          this.closeModal();
          toast("📥 " + summary, 2200);
        }
      } catch (err) {
        toast(t("io.error", { message: (err as Error).message }), 2200);
      }
      return;
    }
    if (act === "export-section-txt" || act === "export-section-md") {
      await this.exportSectionAs(act === "export-section-md" ? "md" : "txt");
      return;
    }
    if (act === "export-note-txt" || act === "export-note-md") {
      await this.exportNoteAs(act === "export-note-md" ? "md" : "txt");
    }
  }

  private async exportSectionAs(format: "txt" | "md"): Promise<void> {
    const book = this.ctx.store.currentBook();
    if (!book) return;
    const content = format === "md" ? buildBookMarkdown(book) : buildBookText(book);
    const name = sanitizeFileName(book.name) + (format === "md" ? ".md" : ".txt");
    try {
      const path = await vault.saveTextFile(name, content, format);
      if (path) toast(t("vault.saved", { path }), 2400);
    } catch (err) {
      toast(t("io.error", { message: (err as Error).message }), 2200);
    }
  }

  private async exportNoteAs(format: "txt" | "md"): Promise<void> {
    const node = this.ctx.page.getLastOpenedNote();
    if (!node) return;
    const content = format === "md" ? buildNoteMarkdown(node) : buildNoteText(node);
    const title = node.pageTitle || t("vault.noteFallback");
    const name = sanitizeFileName(title) + (format === "md" ? ".md" : ".txt");
    try {
      const path = await vault.saveTextFile(name, content, format);
      if (path) toast(t("vault.saved", { path }), 2400);
    } catch (err) {
      toast(t("io.error", { message: (err as Error).message }), 2200);
    }
  }

  private refreshCanvasAfterReload(): void {
    this.ctx.panels.setEmojiFilter(null);
    this.ctx.viewport.applyView();
    this.ctx.canvas.render();
    this.ctx.panels.updatePinnedUI();
  }

  wire(): void {
    this.modalOverlay.addEventListener("click", (e) => {
      if (e.target === this.modalOverlay) this.closeModal();
    });
    const btnSnippets = getEl("btnSnippets");
    if (btnSnippets) btnSnippets.addEventListener("click", () => this.openSnippetPanel());
    const btnSnippetsFab = getEl("btnSnippetsFab");
    if (btnSnippetsFab) btnSnippetsFab.addEventListener("click", () => this.openSnippetPanel());
    $("fileInput").addEventListener("change", (e) => {
      const input = e.target as HTMLInputElement;
      const f = input.files && input.files[0];
      if (!f) return;
      input.value = "";
      if (this.ctx.store.isSandbox) {
        toast(t("tutorial.blocked"));
        return;
      }
      this.importBookFromFile(f);
    });
  }
}

function sanitizePathForMenu(book: Book, path: string[] | null | undefined): string[] {
  if (!book || !Array.isArray(path)) return [];
  let g: Graph = book.root;
  const out: string[] = [];
  for (const id of path) {
    if (g && g.nodes && g.nodes[id] && g.nodes[id].child) {
      out.push(id);
      g = g.nodes[id].child as Graph;
    } else break;
  }
  return out;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return t("units.bytes", { value: bytes });
  if (bytes < 1024 * 1024) return t("units.kb", { value: (bytes / 1024).toFixed(1) });
  return t("units.mb", { value: (bytes / 1024 / 1024).toFixed(1) });
}

function formatTime(ms: number): string {
  if (!ms) return "";
  const d = new Date(ms);
  const pad = (n: number): string => String(n).padStart(2, "0");
  return (
    d.getFullYear() +
    "-" +
    pad(d.getMonth() + 1) +
    "-" +
    pad(d.getDate()) +
    " " +
    pad(d.getHours()) +
    ":" +
    pad(d.getMinutes())
  );
}
