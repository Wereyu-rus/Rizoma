import { t } from "../i18n";
import {
  findNodeInBook,
  resolveGraphByPath,
  sanitizePath,
  traverseGraph,
  viewOrDefault,
} from "../domain/graph";
import type { Node as DomainNode, PageAlign, PageTheme, TermMark } from "../domain/types";
import type { UiContext } from "./context";
import { $, countWords, escapeHtml, getEl, toast } from "./dom";
import { menuExtensionsFor, uiDefaults } from "./extensions";
import { buildRichHtml, extractPlainText } from "./richtext";

interface PageBlock {
  node: DomainNode;
  path: string[];
}

interface PageReturnCtx {
  bookId: string;
  path: string[];
  nodeId: string;
  scrollTop: number;
}

export interface PageHistoryFocus {
  kind: string;
  start: number;
  end: number;
  nodeId?: string;
}

/**
 * Полноэкранный редактор заметки (#pageMode): рич-текст с метками-терминами,
 * шторка инструментов, режим страниц, листание между заметками и возврат ↩.
 */
export class PageEditorView {
  private readonly ctx: UiContext;

  private readonly pageMode: HTMLElement;
  private readonly pageTitleBox: HTMLElement;
  private readonly pageCounter: HTMLElement;
  private readonly pageScrollWrap: HTMLElement;
  private readonly pageEditor: HTMLElement;
  private readonly pageMarkedView: HTMLElement;
  private readonly pageMenuBtn: HTMLElement;
  private readonly pageSheet: HTMLElement;
  private readonly pageSheetGrid: HTMLElement;
  private readonly pageSelectionBar: HTMLElement;
  private readonly pageSelectionText: HTMLElement;

  private node: DomainNode | null = null;
  private bookId: string | null = null;
  private path: string[] = [];
  private counterMode: "chars" | "words" = "chars";
  private theme: PageTheme = "dark";
  private fontSize = uiDefaults.noteFontSize;
  private align: PageAlign = "left";
  private pagesMode = false;
  private screenPage = 0;
  private screenPages: string[] = [];
  private returnCtx: PageReturnCtx | null = null;
  private lastSelectedTerm = "";
  /** Последняя открытая заметка — для экспорта из Vault, когда PageMode уже закрыт. */
  private lastNote: { bookId: string; nodeId: string } | null = null;

  constructor(ctx: UiContext) {
    this.ctx = ctx;
    this.pageMode = $("pageMode");
    this.pageTitleBox = $("pageTitleBox");
    this.pageCounter = $("pageCounter");
    this.pageScrollWrap = $("pageScrollWrap");
    this.pageEditor = $("pageEditor");
    this.pageMarkedView = $("pageMarkedView");
    this.pageMenuBtn = $("pageMenuBtn");
    this.pageSheet = $("pageSheet");
    this.pageSheetGrid = $("pageSheetGrid");
    this.pageSelectionBar = $("pageSelectionBar");
    this.pageSelectionText = $("pageSelectionText");
  }

  get currentNode(): DomainNode | null {
    return this.node;
  }

  get currentBookId(): string | null {
    return this.bookId;
  }

  /** Разрешить последнюю открытую заметку как узел библиотеки (или null). */
  getLastOpenedNote(): DomainNode | null {
    if (!this.lastNote) return null;
    const book = this.ctx.store.library.books[this.lastNote.bookId];
    if (!book) return null;
    const found = findNodeInBook(book, this.lastNote.nodeId);
    return found ? found.node : null;
  }

  isVisible(): boolean {
    return this.pageMode.classList.contains("visible");
  }

  /** Сбросить транзиентный контекст редактора после обучения. */
  resetTransient(): void {
    this.returnCtx = null;
    this.lastNote = null;
    this.lastSelectedTerm = "";
    const btn = getEl("btnReturnPage");
    if (btn) btn.style.display = "none";
  }

  private usesCoarsePointer(): boolean {
    return !!(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
  }

  /** Применить размер шрифта; на touch-экранах не меньше 16px (iOS не зумит при фокусе). */
  private applyFontSize(): void {
    const effective = this.usesCoarsePointer() ? Math.max(16, this.fontSize) : this.fontSize;
    this.pageEditor.style.fontSize = effective + "px";
    this.pageMarkedView.style.fontSize = effective + "px";
  }

  private blurActiveElement(): void {
    const active = document.activeElement;
    if (active instanceof HTMLElement) active.blur();
  }

  // ===== Открытие / закрытие =====

  openPageMode(n: DomainNode): void {
    if (!n) return;
    if (this.node && this.node !== n) this.syncEditorToNode();
    this.ctx.store.flushHistory();
    const book = this.ctx.store.currentBook();
    if (!book) return;
    this.node = n;
    this.bookId = book.id;
    this.path = this.ctx.store.path.slice();
    this.lastNote = { bookId: book.id, nodeId: n.id };
    this.pagesMode = false;
    this.screenPage = 0;
    this.theme = n.pageTheme || "dark";
    this.fontSize = n.pageFontSize || uiDefaults.noteFontSize;
    this.align = n.pageAlign || "left";

    this.pageMode.className = "visible theme-" + this.theme;
    this.setTitleInput(n.pageTitle || "");
    this.applyFontSize();
    this.pageEditor.style.textAlign = this.align;
    this.pageMarkedView.style.textAlign = this.align;
    this.pageScrollWrap.classList.remove("pages-mode");
    this.pageSheet.classList.remove("visible");
    this.hideSelectionBar();
    this.renderEditorContent();
    this.buildPageSheet();
    this.pageScrollWrap.scrollTop = 0;
    this.ctx.store.events.emit({ type: "pageVisibilityChanged", open: true });
  }

  closePageMode(): void {
    if (!this.node) return;
    this.blurActiveElement();
    this.syncEditorToNode();
    this.ctx.store.flushHistory();
    this.ctx.store.scheduleSave();
    this.pageMode.classList.remove("visible");
    this.pageSheet.classList.remove("visible");
    this.hideSelectionBar();
    this.node = null;
    this.bookId = null;
    this.path = [];
    this.ctx.canvas.render();
    this.ctx.store.events.emit({ type: "pageVisibilityChanged", open: false });
  }

  syncEditorToNode(): void {
    if (this.node && this.pageMode.classList.contains("visible") && !this.pagesMode) {
      this.node.text = extractPlainText(this.pageEditor);
      const titleInp = getEl<HTMLInputElement>("pageTitleInput");
      if (titleInp) this.node.pageTitle = titleInp.value;
    }
  }

  /** Перепривязать открытую заметку к восстановленному из истории узлу. */
  refreshAfterHistory(focus?: PageHistoryFocus | null): void {
    if (!this.pageMode.classList.contains("visible") || !this.node) return;
    const bookId = this.bookId;
    const nodeId = this.node.id;
    let found: DomainNode | null = null;
    let foundPath: string[] = [];
    if (bookId) {
      const book = this.ctx.store.library.books[bookId];
      if (book) {
        const safePath = sanitizePath(book, this.path);
        const g = resolveGraphByPath(book, safePath);
        if (g.nodes[nodeId]) {
          found = g.nodes[nodeId];
          foundPath = safePath;
        } else {
          const ref = findNodeInBook(book, nodeId);
          if (ref) {
            found = ref.node;
            foundPath = ref.path;
          }
        }
      }
    }
    if (!found) {
      this.hidePageModeAfterHistory();
      return;
    }
    this.node = found;
    this.path = foundPath;
    this.bookId = bookId;
    this.lastNote = { bookId: bookId ?? "", nodeId: found.id };
    this.theme = found.pageTheme || "dark";
    this.fontSize = found.pageFontSize || uiDefaults.noteFontSize;
    this.align = found.pageAlign || "left";
    this.pageMode.className = "visible theme-" + this.theme;
    this.applyFontSize();
    this.pageEditor.style.textAlign = this.align;
    this.pageMarkedView.style.textAlign = this.align;
    this.setTitleInput(found.pageTitle || "");
    this.renderEditorContent();
    this.buildPageSheet();
    if (focus?.kind === "page-title") {
      const inp = getEl<HTMLInputElement>("pageTitleInput");
      if (inp) {
        inp.focus();
        clampInputSelection(inp, focus.start, focus.end);
      }
    } else if (focus?.kind === "page-editor" && !this.pagesMode) {
      this.pageEditor.focus();
      setEditableCaret(this.pageEditor, focus.start, focus.end);
    }
  }

  private hidePageModeAfterHistory(): void {
    this.blurActiveElement();
    this.pageMode.classList.remove("visible");
    this.pageSheet.classList.remove("visible");
    this.hideSelectionBar();
    this.node = null;
    this.bookId = null;
    this.path = [];
    this.lastNote = null;
    this.returnCtx = null;
    const btn = getEl("btnReturnPage");
    if (btn) btn.style.display = "none";
    this.ctx.store.events.emit({ type: "pageVisibilityChanged", open: false });
  }

  // ===== Контент =====

  getPagePlainText(): string {
    if (this.pageMode.classList.contains("visible") && !this.pagesMode && this.node) {
      return extractPlainText(this.pageEditor);
    }
    return (this.node && this.node.text) || "";
  }

  renderEditorContent(): void {
    if (!this.node) return;
    const n = this.node;
    const scrollTop = this.pageScrollWrap.scrollTop;
    const html = buildRichHtml(n.text || "", n);
    this.pageEditor.innerHTML = html;
    if (this.pagesMode) this.buildScreenPages();
    else this.updatePageCounter();
    this.pageScrollWrap.scrollTop = scrollTop;
    this.hideSelectionBar();
  }

  updatePageCounter(): void {
    const text = this.getPagePlainText();
    this.pageCounter.textContent =
      this.counterMode === "words"
        ? t("page.counterWords", { count: countWords(text) })
        : t("page.counterChars", { count: text.length });
  }

  /** Обновить подписи редактора при смене языка, сохранив открытую заметку. */
  refreshLocale(): void {
    const titleInp = getEl<HTMLInputElement>("pageTitleInput");
    if (titleInp) titleInp.setAttribute("placeholder", t("page.titlePlaceholder"));
    this.updatePageCounter();
    this.buildPageSheet();
    if (!this.pageSelectionBar.classList.contains("visible")) {
      this.pageSelectionText.textContent = t("page.selectionPlaceholder");
    }
    const sheetClose = getEl("pageSheetClose");
    if (sheetClose) sheetClose.textContent = t("page.sheetClose");
    if (!titleInp) this.pageTitleBox.textContent = t("page.title");
  }

  // ===== Метки-термины =====

  applyTermMark(
    term: string,
    targetBookId: string,
    targetPath: string[],
    targetNodeId: string,
    existingIdx?: number | null,
  ): void {
    const n = this.node;
    if (!n) return;
    this.ctx.store.applyTermMark(n, term, targetBookId, targetPath, targetNodeId, existingIdx);
    this.renderEditorContent();
    const tb = this.ctx.store.library.books[targetBookId];
    const tFound = findNodeInBook(tb, targetNodeId);
    const targetNum = tFound ? tFound.node.num || "?" : "?";
    toast(t("page.markAdded", { term, num: targetNum }));
  }

  removeTermMark(idx: number): void {
    const n = this.node;
    if (!n || !n.termMarks || !n.termMarks[idx]) return;
    this.ctx.store.removeTermMark(n, idx);
    this.renderEditorContent();
    toast(t("page.markRemoved"));
  }

  goToMarkTarget(mark: TermMark): void {
    const store = this.ctx.store;
    const tb = store.library.books[mark.targetBookId];
    if (!tb) {
      toast(t("page.sectionNotFound"));
      return;
    }
    const found = findNodeInBook(tb, mark.targetNodeId);
    if (!found) {
      toast(t("page.targetNotFound"));
      return;
    }
    this.syncEditorToNode();
    this.ctx.store.flushHistory();
    if (this.node) {
      this.returnCtx = {
        bookId: this.bookId ?? "",
        path: this.path.slice(),
        nodeId: this.node.id,
        scrollTop: this.pageScrollWrap.scrollTop,
      };
      $("btnReturnPage").style.display = "flex";
    }
    this.blurActiveElement();
    this.pageMode.classList.remove("visible");
    this.pageSheet.classList.remove("visible");
    this.hideSelectionBar();
    this.node = null;
    this.bookId = null;
    this.path = [];
    this.lastNote = null;
    store.events.emit({ type: "pageVisibilityChanged", open: false });
    store.saveView();
    store.library.currentBookId = mark.targetBookId;
    store.path = sanitizePath(tb, found.path);
    const g = store.currentGraph();
    store.view = viewOrDefault(g.view);
    this.ctx.viewport.applyView();
    this.ctx.canvas.render();
    const target = g.nodes[mark.targetNodeId];
    if (target) {
      if (target.type === "page") {
        this.openPageMode(target);
      } else {
        this.ctx.canvas.selectNode(target.id);
        this.ctx.viewport.centerOnNode(target.id);
      }
    }
    store.scheduleSave();
    toast(t("page.wentTo", { num: found.node.num || "?" }));
  }

  returnToPage(): void {
    if (!this.returnCtx) return;
    const store = this.ctx.store;
    const tb = store.library.books[this.returnCtx.bookId];
    if (!tb) {
      toast(t("page.sectionNotFound"));
      return;
    }
    const found = findNodeInBook(tb, this.returnCtx.nodeId);
    if (!found) {
      toast(t("page.sourceNotFound"));
      this.returnCtx = null;
      $("btnReturnPage").style.display = "none";
      return;
    }
    store.saveView();
    store.library.currentBookId = this.returnCtx.bookId;
    store.path = sanitizePath(tb, this.returnCtx.path);
    const g = store.currentGraph();
    store.view = viewOrDefault(g.view);
    this.ctx.viewport.applyView();
    this.ctx.canvas.render();
    const scroll = this.returnCtx.scrollTop;
    this.returnCtx = null;
    $("btnReturnPage").style.display = "none";
    this.openPageMode(found.node);
    window.setTimeout(() => {
      this.pageScrollWrap.scrollTop = scroll;
    }, 30);
  }

  // ===== Выделение и линковка =====

  getEditorSelectionText(): string {
    if (!this.pageMode.classList.contains("visible")) return "";
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return "";
    const range = sel.getRangeAt(0);
    const node = range.commonAncestorContainer;
    if (!this.pageEditor.contains(node) && !this.pageMarkedView.contains(node)) return "";
    return sel.toString().trim();
  }

  hideSelectionBar(): void {
    this.pageSelectionBar.classList.remove("visible");
  }

  updateSelectionBar(): void {
    if (!this.pageMode.classList.contains("visible") || this.pagesMode) {
      this.hideSelectionBar();
      this.ctx.store.events.emit({ type: "termSelectionChanged", text: "" });
      return;
    }
    const txt = this.getEditorSelectionText();
    let selected = "";
    if (txt && txt.length <= 80) {
      selected = txt;
      this.lastSelectedTerm = txt;
      this.pageSelectionText.textContent = "«" + (txt.length > 24 ? txt.slice(0, 24) + "…" : txt) + "»";
      this.pageSelectionBar.classList.add("visible");
    } else {
      this.hideSelectionBar();
    }
    this.ctx.store.events.emit({ type: "termSelectionChanged", text: selected });
  }

  openLinkTermFromSelection(): void {
    const txt = this.getEditorSelectionText() || this.lastSelectedTerm;
    if (!txt || !txt.trim()) {
      toast(t("page.selectFirst"));
      return;
    }
    this.syncEditorToNode();
    this.ctx.modals.openLinkTargetModal(txt.trim(), null);
  }

  // ===== Шторка и страницы =====

  buildPageSheet(): void {
    this.pageSheetGrid.innerHTML = "";
    const items = [
      { icon: "Aa", label: t("page.sheet.fontUp"), act: "fontUp" },
      { icon: "Aa", label: t("page.sheet.fontDown"), act: "fontDown" },
      { icon: "✏️", label: t("page.sheet.rename"), act: "rename" },
      { icon: "≡", label: t("page.sheet.align"), act: "align" },
      { icon: "◐", label: t("page.sheet.theme"), act: "theme" },
      { icon: this.counterMode === "words" ? "123" : "🔤", label: t("page.sheet.counter"), act: "counter" },
      { icon: "⤒", label: t("page.sheet.up"), act: "up" },
      { icon: "⤓", label: t("page.sheet.down"), act: "down" },
      { icon: "🔗", label: t("page.sheet.linkTerm"), act: "linkTerm" },
      { icon: "🏷", label: t("page.sheet.marksList"), act: "marksList" },
      { icon: "📄", label: t("page.sheet.pages"), act: "pages" },
      { icon: "‹", label: t("page.sheet.prevPage"), act: "prevPage" },
      { icon: "›", label: t("page.sheet.nextPage"), act: "nextPage" },
      { icon: "📊", label: t("page.sheet.stats"), act: "stats" },
    ];
    items.forEach((it) => {
      const b = document.createElement("button");
      b.className = "page-sheet-btn" + (it.act === "pages" && this.pagesMode ? " active" : "");
      b.innerHTML = '<span class="ps-icon">' + it.icon + "</span><span>" + it.label + "</span>";
      b.onclick = () => this.handlePageSheetAction(it.act);
      this.pageSheetGrid.appendChild(b);
    });
    menuExtensionsFor("page").forEach((ext) => {
      const b = document.createElement("button");
      b.className = "page-sheet-btn";
      b.innerHTML =
        '<span class="ps-icon">' +
        escapeHtml(ext.icon) +
        "</span><span>" +
        escapeHtml(ext.label()) +
        "</span>";
      b.onclick = () => {
        this.pageSheet.classList.remove("visible");
        ext.open();
      };
      this.pageSheetGrid.appendChild(b);
    });
  }

  private handlePageSheetAction(act: string): void {
    if (act === "fontUp") {
      this.fontSize = Math.min(28, this.fontSize + 2);
      this.applyFontSize();
      if (this.node) this.ctx.store.setPageFontSize(this.node, this.fontSize);
    } else if (act === "fontDown") {
      this.fontSize = Math.max(13, this.fontSize - 2);
      this.applyFontSize();
      if (this.node) this.ctx.store.setPageFontSize(this.node, this.fontSize);
    } else if (act === "rename") {
      this.pageSheet.classList.remove("visible");
      const ti = getEl<HTMLInputElement>("pageTitleInput");
      if (ti) {
        ti.focus();
        ti.select();
      }
    } else if (act === "align") {
      const order: PageAlign[] = ["left", "justify", "center"];
      const idx = order.indexOf(this.align);
      this.align = order[(idx + 1) % order.length];
      this.pageEditor.style.textAlign = this.align;
      this.pageMarkedView.style.textAlign = this.align;
      if (this.node) this.ctx.store.setPageAlign(this.node, this.align);
      toast(t("page.alignToast", { value: t(`page.align.${this.align}` as "page.align.left" | "page.align.justify" | "page.align.center") }));
    } else if (act === "theme") {
      const themes: PageTheme[] = ["dark", "sepia", "green", "night"];
      const ti = themes.indexOf(this.theme);
      this.theme = themes[(ti + 1) % themes.length];
      this.pageMode.className = "visible theme-" + this.theme;
      if (this.node) this.ctx.store.setPageTheme(this.node, this.theme);
    } else if (act === "counter") {
      this.counterMode = this.counterMode === "chars" ? "words" : "chars";
      this.updatePageCounter();
    } else if (act === "up") {
      this.pageScrollWrap.scrollTo({ top: 0, behavior: "smooth" });
    } else if (act === "down") {
      this.pageScrollWrap.scrollTo({ top: this.pageScrollWrap.scrollHeight, behavior: "smooth" });
    } else if (act === "linkTerm") {
      this.pageSheet.classList.remove("visible");
      this.openLinkTermFromSelection();
    } else if (act === "marksList") {
      this.pageSheet.classList.remove("visible");
      this.ctx.modals.openMarksListModal();
    } else if (act === "pages") {
      this.pagesMode = !this.pagesMode;
      this.pageScrollWrap.classList.toggle("pages-mode", this.pagesMode);
      if (this.pagesMode) {
        this.syncEditorToNode();
        this.buildScreenPages();
        this.hideSelectionBar();
      } else {
        this.renderEditorContent();
      }
    } else if (act === "prevPage") {
      this.navigatePageBlock(-1);
    } else if (act === "nextPage") {
      this.navigatePageBlock(1);
    } else if (act === "stats") {
      const text = this.getPagePlainText();
      this.ctx.modals.openStatsModal(text);
    }
    this.buildPageSheet();
  }

  private getPageList(): PageBlock[] {
    const book = this.ctx.store.library.books[this.bookId ?? ""];
    if (!book) return [];
    const list: PageBlock[] = [];
    traverseGraph(
      book.root,
      (node, path) => {
        if (node.type === "page") list.push({ node, path: path.slice() });
      },
      [],
    );
    return list;
  }

  navigatePageBlock(delta: number): void {
    const list = this.getPageList();
    if (list.length === 0 || !this.node) return;
    let idx = -1;
    for (let i = 0; i < list.length; i++) {
      if (list[i].node.id === this.node.id) {
        idx = i;
        break;
      }
    }
    if (idx === -1) return;
    this.syncEditorToNode();
    this.ctx.store.flushHistory();
    const nextIdx = (idx + delta + list.length) % list.length;
    const target = list[nextIdx];
    this.node = target.node;
    this.path = target.path;
    this.lastNote = { bookId: this.bookId ?? "", nodeId: target.node.id };
    this.theme = target.node.pageTheme || "dark";
    this.fontSize = target.node.pageFontSize || uiDefaults.noteFontSize;
    this.align = target.node.pageAlign || "left";
    this.pageMode.className = "visible theme-" + this.theme;
    this.applyFontSize();
    this.pageEditor.style.textAlign = this.align;
    this.pageMarkedView.style.textAlign = this.align;
    this.setTitleInput(target.node.pageTitle || "");
    this.renderEditorContent();
    this.pageScrollWrap.scrollTop = 0;
    toast(t("page.noteNum", { num: target.node.num || "?" }));
  }

  private buildScreenPages(): void {
    const text = this.getPagePlainText();
    let chunks = text.split(/\n---\n/);
    if (chunks.length <= 1) {
      chunks = [];
      const paras = text.split(/\n+/);
      let cur = "";
      for (const para of paras) {
        if ((cur + para).length > 1200 && cur) {
          chunks.push(cur);
          cur = para;
        } else cur += (cur ? "\n\n" : "") + para;
      }
      if (cur) chunks.push(cur);
    }
    this.screenPages = chunks.length ? chunks : [""];
    if (this.screenPage >= this.screenPages.length) this.screenPage = 0;
    this.showScreenPage();
  }

  private showScreenPage(): void {
    const txt = this.screenPages[this.screenPage] || "";
    this.pageMarkedView.innerHTML = buildRichHtml(txt, this.node);
    $("screenPageIndicator").textContent = this.screenPage + 1 + " / " + this.screenPages.length;
  }

  private setTitleInput(value: string): void {
    this.pageTitleBox.innerHTML =
      '<input id="pageTitleInput" type="text" placeholder="' +
      escapeHtml(t("page.titlePlaceholder")) +
      '" value="' +
      escapeHtml(value) +
      '">';
    const titleInp = getEl<HTMLInputElement>("pageTitleInput");
    if (titleInp) {
      titleInp.addEventListener("input", () => {
        if (this.node) {
          this.node.pageTitle = titleInp.value;
          this.ctx.store.recordEdit(this.node, "pageTitle");
        }
      });
      titleInp.addEventListener("focusout", () => this.ctx.store.flushHistory());
      titleInp.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") {
          ev.preventDefault();
          ev.stopPropagation();
          titleInp.blur();
        } else if (ev.key === "Escape") {
          ev.preventDefault();
          ev.stopPropagation();
          this.closePageMode();
        }
      });
    }
  }

  // ===== События редактора =====

  private insertTextAtCursor(text: string): void {
    if (document.queryCommandSupported && document.queryCommandSupported("insertText")) {
      document.execCommand("insertText", false, text);
    } else {
      const sel = window.getSelection();
      if (sel && sel.rangeCount) {
        const range = sel.getRangeAt(0);
        range.deleteContents();
        const tn = document.createTextNode(text);
        range.insertNode(tn);
        range.setStartAfter(tn);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
      }
    }
  }

  wire(): void {
    $("prevScreenPage").addEventListener("click", () => {
      if (this.screenPage > 0) {
        this.screenPage--;
        this.showScreenPage();
      }
    });
    $("nextScreenPage").addEventListener("click", () => {
      if (this.screenPage < this.screenPages.length - 1) {
        this.screenPage++;
        this.showScreenPage();
      }
    });
    $("pageScrollUp").addEventListener("click", () => {
      this.pageScrollWrap.scrollTo({ top: 0, behavior: "smooth" });
    });
    $("pageScrollDown").addEventListener("click", () => {
      this.pageScrollWrap.scrollTo({ top: this.pageScrollWrap.scrollHeight, behavior: "smooth" });
    });

    this.pageEditor.addEventListener("input", () => {
      if (this.node) {
        this.node.text = extractPlainText(this.pageEditor);
        this.ctx.store.recordEdit(this.node, "text");
      }
      this.updatePageCounter();
    });
    this.pageEditor.addEventListener("focusout", () => this.ctx.store.flushHistory());
    this.pageEditor.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        this.insertTextAtCursor("\n");
        this.syncEditorToNode();
        this.updatePageCounter();
        if (this.node) this.ctx.store.recordEdit(this.node, "text");
      }
    });
    this.pageEditor.addEventListener("paste", (e) => {
      e.preventDefault();
      const cd =
        e.clipboardData ||
        (window as unknown as { clipboardData?: DataTransfer | null }).clipboardData;
      if (!cd) return;
      const text = cd.getData("text/plain");
      this.insertTextAtCursor(text);
      this.syncEditorToNode();
      this.updatePageCounter();
      if (this.node) this.ctx.store.recordEdit(this.node, "text");
    });

    const onTermMarkClick = (e: MouseEvent): void => {
      if (!(e.target instanceof Element)) return;
      const markEl = e.target.closest(".term-mark");
      if (!markEl) return;
      e.preventDefault();
      e.stopPropagation();
      const idx = parseInt((markEl as HTMLElement).dataset.markIdx ?? "0", 10);
      this.ctx.modals.openMarkDetailsModal(idx);
    };
    this.pageEditor.addEventListener("click", onTermMarkClick);
    this.pageMarkedView.addEventListener("click", onTermMarkClick);

    this.pageCounter.addEventListener("click", () => {
      this.counterMode = this.counterMode === "chars" ? "words" : "chars";
      this.updatePageCounter();
    });
    $("pageBack").addEventListener("click", () => this.closePageMode());
    this.pageMenuBtn.addEventListener("pointerdown", (e) => e.preventDefault());
    this.pageSheet.addEventListener("pointerdown", (e) => {
      if (e.target instanceof Element && e.target.closest("button")) e.preventDefault();
    });
    this.pageMenuBtn.addEventListener("click", () => {
      this.pageSheet.classList.toggle("visible");
      this.buildPageSheet();
    });
    $("pageSheetClose").addEventListener("click", () => this.pageSheet.classList.remove("visible"));
    $("pageLinkSelectionBtn").addEventListener("pointerdown", (e) => e.preventDefault());
    $("pageLinkSelectionBtn").addEventListener("mousedown", (e) => e.preventDefault());
    $("pageLinkSelectionBtn").addEventListener("click", (e) => {
      e.preventDefault();
      this.openLinkTermFromSelection();
    });
    $("pageSaveTemplateBtn").addEventListener("pointerdown", (e) => e.preventDefault());
    $("pageSaveTemplateBtn").addEventListener("mousedown", (e) => e.preventDefault());
    $("pageSaveTemplateBtn").addEventListener("click", (e) => {
      e.preventDefault();
      const txt = this.getEditorSelectionText() || this.lastSelectedTerm;
      if (!txt || !txt.trim()) {
        toast(t("page.selectFirst"));
        return;
      }
      this.syncEditorToNode();
      this.ctx.modals.openSaveTemplateModal("text", txt.trim());
    });

    window.addEventListener("rizoma:appearance", () => {
      if (this.node && !this.node.pageFontSize) {
        this.fontSize = uiDefaults.noteFontSize;
        this.applyFontSize();
      }
    });
    document.addEventListener("selectionchange", () => {
      if (this.pageMode.classList.contains("visible") && !this.pagesMode) {
        this.updateSelectionBar();
      }
    });
    if (window.visualViewport) {
      window.visualViewport.addEventListener("resize", () => {
        if (this.pageMode.classList.contains("visible")) this.updateSelectionBar();
      });
    }
    this.pageEditor.addEventListener("mouseup", () => window.setTimeout(() => this.updateSelectionBar(), 10));
    this.pageEditor.addEventListener("touchend", () => window.setTimeout(() => this.updateSelectionBar(), 10));
    this.pageEditor.addEventListener("keyup", () => this.updateSelectionBar());
  }
}

/** Текущие смещения каретки/выделения в contenteditable относительно плоского текста. */
export function getEditorSelectionOffsets(root: HTMLElement): { start: number; end: number } {
  const total = extractPlainText(root).length;
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return { start: total, end: total };
  const range = sel.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) {
    return { start: total, end: total };
  }
  const measure = (container: Node, offset: number): number => {
    const r = document.createRange();
    r.selectNodeContents(root);
    try {
      r.setEnd(container, offset);
    } catch {
      return total;
    }
    const holder = document.createElement("div");
    holder.appendChild(r.cloneContents());
    return extractPlainText(holder).length;
  };
  return {
    start: measure(range.startContainer, range.startOffset),
    end: measure(range.endContainer, range.endOffset),
  };
}

function childIndex(parent: Node, child: Node): number {
  for (let i = 0; i < parent.childNodes.length; i++) {
    if (parent.childNodes[i] === child) return i;
  }
  return parent.childNodes.length;
}

/** Найти DOM-позицию каретки по смещению в плоском тексте (зеркалит extractPlainText). */
function locateCaret(root: HTMLElement, target: number): { node: Node; offset: number } {
  let count = 0;
  let endsWithNewline = false;
  let result: { node: Node; offset: number } | null = null;
  const boundaryBefore = (node: Node): { node: Node; offset: number } => {
    const parent = node.parentNode;
    if (!parent) return { node: root, offset: root.childNodes.length };
    return { node: parent, offset: childIndex(parent, node) };
  };
  const boundaryAfter = (node: Node): { node: Node; offset: number } => {
    const parent = node.parentNode;
    if (!parent) return { node: root, offset: root.childNodes.length };
    return { node: parent, offset: childIndex(parent, node) + 1 };
  };
  const walk = (node: Node): void => {
    if (result) return;
    if (node.nodeType === 3) {
      const value = node.nodeValue || "";
      const len = value.length;
      if (target <= count + len) {
        result = { node, offset: Math.max(0, target - count) };
        return;
      }
      if (len > 0) {
        count += len;
        endsWithNewline = value.endsWith("\n");
      }
      return;
    }
    if (node.nodeType !== 1) return;
    const elNode = node as HTMLElement;
    const tag = elNode.tagName;
    if (tag === "BR") {
      if (target <= count) {
        result = boundaryBefore(elNode);
        return;
      }
      count += 1;
      endsWithNewline = true;
      return;
    }
    const isBlock = tag === "DIV" || tag === "P";
    if (isBlock && count > 0 && !endsWithNewline) {
      if (target <= count) {
        result = boundaryBefore(elNode);
        return;
      }
      count += 1;
      endsWithNewline = true;
    }
    const children = elNode.childNodes;
    for (let i = 0; i < children.length; i++) {
      walk(children[i]);
      if (result) return;
    }
  };
  walk(root);
  if (result) return result;
  const last = root.lastChild;
  if (last) return boundaryAfter(last);
  return { node: root, offset: 0 };
}

/** Восстановить каретку/выделение в contenteditable с клампингом по длине текста. */
export function setEditableCaret(root: HTMLElement, start: number, end: number): void {
  const len = extractPlainText(root).length;
  const s = Math.max(0, Math.min(start, len));
  const e = Math.max(s, Math.min(end, len));
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  const a = locateCaret(root, s);
  const b = locateCaret(root, e);
  try {
    range.setStart(a.node, a.offset);
    range.setEnd(b.node, b.offset);
  } catch {
    return;
  }
  sel.removeAllRanges();
  sel.addRange(range);
}

/** Восстановить каретку/выделение в input/textarea с клампингом по длине значения. */
export function clampInputSelection(
  input: HTMLInputElement | HTMLTextAreaElement,
  start: number,
  end: number,
): void {
  const len = input.value.length;
  const s = Math.max(0, Math.min(start, len));
  const e = Math.max(s, Math.min(end, len));
  try {
    input.setSelectionRange(s, e);
  } catch {
    // ignore
  }
}
