import { t } from "../i18n";
import { ICONS, ICON_KEYS, NODE_COLORS, resolveIcon } from "../domain/constants";
import type { Edge, Node, NodeColor } from "../domain/types";
import { applyEdgeStyle } from "./canvas";
import type { UiContext } from "./context";
import { $, countWords, el, toast } from "./dom";
import { menuExtensionsFor } from "./extensions";
import type { MenuExtension } from "./extensions";
import { getPageTitleText, stylePreviewSvg } from "./richtext";

/**
 * Панели: тулбар выделенного блока (#blockTools), мультивыделение (#multiTools),
 * пикер эмодзи (#iconPicker), попап настройки линии (#edgePopup), закреплённые
 * эмодзи (#pinnedPopup) и пилюля эмодзи-фильтра (#emojiFilterPill).
 */
export class PanelsView {
  private readonly ctx: UiContext;
  private cardExtButtons: Array<{ ext: MenuExtension; btn: HTMLButtonElement }> = [];

  constructor(ctx: UiContext) {
    this.ctx = ctx;
  }

  // ===== Тулбар блока =====

  showBlockTools(): void {
    $("blockTools").classList.add("visible");
    document.body.classList.add("tools-visible");
    this.updateToolsHeight();
  }

  hideBlockTools(): void {
    $("blockTools").classList.remove("visible");
    if (!$("multiTools").classList.contains("visible")) document.body.classList.remove("tools-visible");
    $("iconPicker").classList.remove("visible");
    this.updateToolsHeight();
  }

  /** Измерить высоту нижней панели, чтобы FAB/пикер не перекрывались на узких экранах. */
  private updateToolsHeight(): void {
    const bt = $("blockTools");
    const mt = $("multiTools");
    const h = Math.max(
      bt.classList.contains("visible") ? bt.offsetHeight : 0,
      mt.classList.contains("visible") ? mt.offsetHeight : 0,
    );
    document.documentElement.style.setProperty("--tools-h", h + "px");
  }

  updateToolsBar(): void {
    const store = this.ctx.store;
    const g = store.currentGraph();
    const n = g.nodes[store.selected ?? ""];
    if (!n) return;
    const dots = $("blockTools").querySelectorAll(".color-dot");
    for (const dot of Array.from(dots)) {
      (dot as HTMLElement).classList.toggle("active", (dot as HTMLElement).dataset.color === n.color);
    }
    const ic = resolveIcon(n.icon);
    $("btnIcon").textContent = ic || "🎨";
    $("btnLock").classList.toggle("active", n.locked === true);
    $("btnLock").setAttribute("aria-pressed", n.locked ? "true" : "false");
    $("btnPageToggle").classList.toggle("active", n.type === "page");
    $("btnPageOpen").style.display = n.type === "page" ? "flex" : "none";
    const text = n.text || "";
    const sz = n.customSize && n.type !== "page" ? " · " + Math.round(n.w) + "×" + Math.round(n.h) : "";
    const stats = $("blockStats");
    if (n.type === "page") {
      const marksCount = n.termMarks && n.termMarks.length ? " · 🏷" + n.termMarks.length : "";
      stats.textContent = t("panels.pageStats", {
        title: getPageTitleText(n),
        num: n.num || "?",
        chars: text.length,
        words: countWords(text),
        marks: marksCount,
      });
    } else {
      stats.textContent = t("panels.blockStats", {
        num: n.num || "?",
        chars: text.length,
        words: countWords(text),
        size: sz,
      });
    }
    this.updateToolsHeight();
  }

  // ===== Мультивыделение =====

  updateMultiTools(): void {
    const store = this.ctx.store;
    const count = store.selectedNodes.size;
    const multi = $("multiTools");
    const wasVisible = multi.classList.contains("visible");
    const visible = count > 0 && store.isSelectMode;
    $("multiLabel").textContent = t("multiTools.selected", { count });
    if (visible) {
      multi.classList.add("visible");
      document.body.classList.add("tools-visible");
    } else {
      multi.classList.remove("visible");
      if (!store.selected) document.body.classList.remove("tools-visible");
    }
    const g = store.currentGraph();
    const nodes = Array.from(store.selectedNodes)
      .map((id) => g.nodes[id])
      .filter((n): n is Node => !!n);
    const dots = multi.querySelectorAll(".color-dot");
    for (const dot of Array.from(dots)) {
      const c = (dot as HTMLElement).dataset.color;
      const all = nodes.length > 0 && nodes.every((n) => n.color === c);
      (dot as HTMLElement).classList.toggle("active", all);
    }
    const lockedAll = nodes.length > 0 && nodes.every((n) => n.locked === true);
    $("btnMultiLock").classList.toggle("active", lockedAll);
    $("btnMultiLock").setAttribute("aria-pressed", lockedAll ? "true" : "false");
    const firstIcon = nodes.length > 0 ? resolveIcon(nodes[0].icon) : null;
    const sameIcon =
      nodes.length > 0 && nodes.every((n) => resolveIcon(n.icon) === firstIcon);
    $("btnMultiIcon").textContent = sameIcon && firstIcon ? firstIcon : "🎨";
    if (wasVisible !== visible) this.updateToolsHeight();
    store.events.emit({ type: "selectionChanged", count });
  }

  // ===== Попап линии =====

  showEdgePopup(edge: Edge, clientX: number, clientY: number): void {
    const store = this.ctx.store;
    const style = edge.style || {};
    const thickness = style.thickness || 1.5;
    const dash = style.dash || "solid";
    const tr = $("thicknessRow");
    tr.innerHTML = "";
    [1, 2, 3, 4].forEach((t) => {
      const b = el<HTMLButtonElement>("button", "", String(t));
      if (Math.abs(t - thickness) < 0.3) b.classList.add("active");
      b.addEventListener("click", () => {
        store.setEdgeStyle(edge, { thickness: t });
        const els = this.ctx.canvas.edgeEls.get(edge);
        if (els) applyEdgeStyle(els.vis, edge.style);
        this.showEdgePopup(edge, clientX, clientY);
      });
      tr.appendChild(b);
    });
    const sr = $("styleRow");
    sr.innerHTML = "";
    const styles = [
      { k: "solid", title: t("panels.lineSolid") },
      { k: "dashed", title: t("panels.lineDashed") },
      { k: "dotted", title: t("panels.lineDotted") },
      { k: "dashdot", title: t("panels.lineDashdot") },
      { k: "chain", title: t("panels.lineChain") },
    ];
    styles.forEach((s) => {
      const b = el<HTMLButtonElement>("button", "style-btn");
      b.title = s.title;
      b.innerHTML = stylePreviewSvg(s.k);
      if (dash === s.k) b.classList.add("active");
      b.addEventListener("click", () => {
        store.setEdgeStyle(edge, { dash: s.k });
        const els = this.ctx.canvas.edgeEls.get(edge);
        if (els) applyEdgeStyle(els.vis, edge.style);
        this.showEdgePopup(edge, clientX, clientY);
      });
      sr.appendChild(b);
    });
    const cr = $("edgeColorRow");
    cr.innerHTML = "";
    const currentColor = style.color;
    const colorKnown = !!currentColor && NODE_COLORS.some((c) => c.key === currentColor);
    NODE_COLORS.forEach((c) => {
      const b = el<HTMLButtonElement>("button", "color-dot");
      b.dataset.color = c.key;
      b.title = c.key;
      if (currentColor === c.key) b.classList.add("active");
      b.addEventListener("click", () => {
        store.setEdgeStyle(edge, { color: c.key });
        const els = this.ctx.canvas.edgeEls.get(edge);
        if (els) applyEdgeStyle(els.vis, edge.style);
        this.showEdgePopup(edge, clientX, clientY);
      });
      cr.appendChild(b);
    });
    const resetBtn = el<HTMLButtonElement>("button", "edge-color-reset", t("edgePopup.colorReset"));
    resetBtn.title = t("edgePopup.colorReset");
    if (!colorKnown) resetBtn.classList.add("active");
    resetBtn.addEventListener("click", () => {
      store.setEdgeStyle(edge, { color: undefined });
      const els = this.ctx.canvas.edgeEls.get(edge);
      if (els) applyEdgeStyle(els.vis, edge.style);
      this.showEdgePopup(edge, clientX, clientY);
    });
    cr.appendChild(resetBtn);
    $("btnDeleteEdge").onclick = () => {
      store.deleteEdge(edge);
      const els = this.ctx.canvas.edgeEls.get(edge);
      if (els) {
        els.hit.remove();
        els.vis.remove();
      }
      this.ctx.canvas.edgeEls.delete(edge);
      this.ctx.canvas.deselectEdge();
      toast(t("panels.lineDeleted"));
    };
    const edgePopup = $("edgePopup");
    edgePopup.classList.add("visible");
    const narrowOrTouch =
      window.innerWidth <= 480 ||
      !!(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
    if (narrowOrTouch) {
      edgePopup.classList.add("bottom-sheet");
      edgePopup.style.left = "";
      edgePopup.style.top = "";
      return;
    }
    edgePopup.classList.remove("bottom-sheet");
    const w = edgePopup.offsetWidth;
    const h = edgePopup.offsetHeight;
    let x = clientX - w / 2;
    let y = clientY - h - 20;
    if (y < 60) y = clientY + 30;
    x = Math.max(10, Math.min(window.innerWidth - w - 10, x));
    y = Math.max(60, Math.min(window.innerHeight - h - 10, y));
    edgePopup.style.left = x + "px";
    edgePopup.style.top = y + "px";
  }

  hideEdgePopup(): void {
    $("edgePopup").classList.remove("visible");
  }

  // ===== Закреплённые эмодзи =====

  updatePinnedUI(): void {
    const store = this.ctx.store;
    const pinned = store.getBookPinned();
    if (pinned.length > 0) {
      $("btnPinned").style.display = "flex";
      $("btnPinned").textContent = "🏷" + pinned.length;
    } else {
      $("btnPinned").style.display = "none";
      $("pinnedPopup").classList.remove("visible");
    }
    const chipsBox = $("pinnedPopupChips");
    chipsBox.innerHTML = "";
    pinned.forEach((em) => {
      const b = el<HTMLButtonElement>("button", "pp-chip" + (store.activeEmojiFilter === em ? " active" : ""), em);
      b.onclick = (e) => {
        e.stopPropagation();
        if (store.activeEmojiFilter === em) this.setEmojiFilter(null);
        else this.setEmojiFilter(em);
        this.updatePinnedUI();
        $("pinnedPopup").classList.remove("visible");
      };
      chipsBox.appendChild(b);
    });
  }

  // ===== Эмодзи-фильтр =====

  setEmojiFilter(emoji: string | null): void {
    const store = this.ctx.store;
    store.setEmojiFilter(emoji);
    if (!store.activeEmojiFilter) this.ctx.canvas.clearEmojiFilterClasses();
    else this.ctx.canvas.applyEmojiFilterClasses();
    this.updateEmojiFilterPill();
    this.updatePinnedUI();
  }

  updateEmojiFilterPill(): void {
    const store = this.ctx.store;
    const emoji = store.activeEmojiFilter;
    if (emoji) {
      $("emojiFilterPillText").textContent = t("panels.filterPill", { emoji });
      const matches = store.findHiddenEmojiMatches(emoji);
      const count = matches.length;
      if (count > 0) {
        $("emojiFilterNestedBtn").style.display = "inline-block";
        $("emojiFilterNestedBtn").textContent = t("panels.filterNested", { count });
        let visibleMatchCount = 0;
        const g = store.currentGraph();
        for (const id of Object.keys(g.nodes)) {
          if (resolveIcon(g.nodes[id].icon) === emoji) visibleMatchCount++;
        }
        $("emojiFilterNestedBtn").classList.toggle("pulse", visibleMatchCount === 0);
      } else {
        $("emojiFilterNestedBtn").style.display = "none";
        $("emojiFilterNestedBtn").textContent = t("panels.filterNested", { count: 0 });
        $("emojiFilterNestedBtn").classList.remove("pulse");
      }
      $("emojiFilterPill").classList.add("visible");
    } else {
      $("emojiFilterNestedBtn").style.display = "none";
      $("emojiFilterNestedBtn").textContent = t("panels.filterNested", { count: 0 });
      $("emojiFilterNestedBtn").classList.remove("pulse");
      $("emojiFilterPill").classList.remove("visible");
    }
  }

  updatePasteBtn(): void {
    const store = this.ctx.store;
    $("btnPaste").style.display = store.clipboard && store.clipboard.nodes ? "flex" : "none";
  }

  /** Полный рендер с сохранением выделения (render() сбрасывает selected). */
  private rerenderKeepSelection(): void {
    const store = this.ctx.store;
    const id = store.selected;
    const selectedNodes = Array.from(store.selectedNodes);
    this.ctx.canvas.render();
    if (selectedNodes.length > 0) {
      const g = store.currentGraph();
      for (const nid of selectedNodes) {
        if (g.nodes[nid]) store.selectedNodes.add(nid);
      }
      this.ctx.canvas.applyMultiSelectionClasses();
      this.updateMultiTools();
    }
    if (id) this.ctx.canvas.selectNode(id);
  }

  private targetIds(): string[] {
    const store = this.ctx.store;
    if (store.isSelectMode) return Array.from(store.selectedNodes);
    return store.selected ? [store.selected] : [];
  }

  private targetNodes(): Node[] {
    const g = this.ctx.store.currentGraph();
    return this.targetIds()
      .map((id) => g.nodes[id])
      .filter((n): n is Node => !!n);
  }

  private applyTargetColor(color: NodeColor | null): void {
    const store = this.ctx.store;
    const ids = this.targetIds();
    if (this.targetNodes().length === 0) return;
    store.setNodesColor(ids, color);
    this.syncColorDom(ids);
    if (store.isSelectMode) this.updateMultiTools();
    else this.updateToolsBar();
  }

  private syncColorDom(ids: readonly string[]): void {
    const g = this.ctx.store.currentGraph();
    for (const id of ids) {
      const n = g.nodes[id];
      const elNode = this.ctx.canvas.elMap[id];
      if (!n || !elNode) continue;
      if (n.color) elNode.dataset.color = n.color;
      else delete elNode.dataset.color;
    }
  }

  private toggleLock(): void {
    const store = this.ctx.store;
    const ids = this.targetIds();
    const nodes = this.targetNodes();
    if (nodes.length === 0) return;
    const all = nodes.every((n) => n.locked === true);
    store.setNodesLocked(ids, !all);
    this.rerenderKeepSelection();
  }

  // ===== Локальная разводка панелей =====

  buildIconPicker(): void {
    const grid = $("iconGrid");
    grid.innerHTML = "";
    for (const key of ICON_KEYS) {
      const b = el<HTMLButtonElement>("button", "icon-opt", ICONS[key]);
      b.dataset.icon = key;
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        const store = this.ctx.store;
        const ids = this.targetIds();
        const nodes = this.targetNodes();
        if (nodes.length === 0) return;
        const k = b.dataset.icon ?? "";
        const all = nodes.every((n) => n.icon === k);
        store.setNodesIcon(ids, all ? null : k);
        this.rerenderKeepSelection();
        $("iconPicker").classList.remove("visible");
      });
      grid.appendChild(b);
    }
  }

  buildCardExtensions(): void {
    const tools = $("blockTools");
    for (const item of this.cardExtButtons) item.btn.remove();
    this.cardExtButtons = [];
    for (const ext of menuExtensionsFor("card")) {
      const label = ext.label();
      const b = el<HTMLButtonElement>("button", "tool card-ext-btn", ext.icon);
      b.title = label;
      b.setAttribute("aria-label", label);
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        ext.open();
      });
      tools.appendChild(b);
      this.cardExtButtons.push({ ext, btn: b });
    }
  }

  refreshCardExtensions(): void {
    for (const { ext, btn } of this.cardExtButtons) {
      const label = ext.label();
      btn.title = label;
      btn.setAttribute("aria-label", label);
    }
  }

  wire(): void {
    const store = this.ctx.store;

    this.buildIconPicker();
    this.buildCardExtensions();

    const wireColorDots = (panelId: string): void => {
      const dots = $(panelId).querySelectorAll(".color-dot");
      for (const dot of Array.from(dots)) {
        (dot as HTMLElement).addEventListener("click", () => {
          const nodes = this.targetNodes();
          if (nodes.length === 0) return;
          const c = (dot as HTMLElement).dataset.color as NodeColor;
          const all = nodes.every((n) => n.color === c);
          this.applyTargetColor(all ? null : c);
        });
      }
    };
    wireColorDots("blockTools");
    wireColorDots("multiTools");

    const toggleIconPicker = (e: Event): void => {
      e.stopPropagation();
      const iconPicker = $("iconPicker");
      const willOpen = !iconPicker.classList.contains("visible");
      iconPicker.classList.toggle("visible");
      store.events.emit({ type: "viewChanged" });
      if (willOpen) {
        ($("customEmojiInput") as HTMLInputElement).value = "";
        const nodes = this.targetNodes();
        const first = nodes.length > 0 ? resolveIcon(nodes[0].icon) : null;
        const same = nodes.length > 0 && nodes.every((n) => resolveIcon(n.icon) === first);
        const cur = same ? first : null;
        const opts = iconPicker.querySelectorAll(".icon-opt");
        for (const opt of Array.from(opts)) {
          const o = opt as HTMLElement;
          (o as HTMLElement).classList.toggle("active", !!cur && ICONS[o.dataset.icon ?? ""] === cur);
        }
      }
    };
    $("btnIcon").addEventListener("click", toggleIconPicker);
    $("btnMultiIcon").addEventListener("click", toggleIconPicker);

    $("customEmojiApply").addEventListener("click", (e) => {
      e.stopPropagation();
      const ids = this.targetIds();
      const nodes = this.targetNodes();
      if (nodes.length === 0) return;
      const raw = ($("customEmojiInput") as HTMLInputElement).value.trim();
      if (!raw) return;
      const arr = Array.from ? Array.from(raw) : raw.split("");
      const emoji = arr[0] || raw;
      const all = nodes.every((n) => resolveIcon(n.icon) === emoji);
      store.setNodesIcon(ids, all ? null : emoji);
      this.rerenderKeepSelection();
      $("iconPicker").classList.remove("visible");
    });

    $("customEmojiInput").addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") {
        e.preventDefault();
        $("customEmojiApply").click();
      }
    });

    $("iconClearBtn").addEventListener("click", (e) => {
      e.stopPropagation();
      const ids = this.targetIds();
      if (this.targetNodes().length === 0) return;
      store.setNodesIcon(ids, null);
      this.rerenderKeepSelection();
      $("iconPicker").classList.remove("visible");
    });

    $("btnLock").addEventListener("click", (e) => {
      e.stopPropagation();
      this.toggleLock();
    });
    $("btnMultiLock").addEventListener("click", (e) => {
      e.stopPropagation();
      this.toggleLock();
    });

    $("btnPageToggle").addEventListener("click", () => {
      if (!store.selected) return;
      const isPage = store.togglePageType(store.selected);
      this.rerenderKeepSelection();
      toast(isPage ? t("panels.pageModeOn") : t("panels.defaultBlock"));
    });

    $("btnPageOpen").addEventListener("click", () => {
      if (!store.selected) return;
      const n = store.currentGraph().nodes[store.selected];
      if (n && n.type === "page") this.ctx.page.openPageMode(n);
    });

    $("edgePopupClose").addEventListener("click", () => this.ctx.canvas.deselectEdge());

    document.addEventListener("click", (e) => {
      if (e.target instanceof Element) {
        if (
          !e.target.closest("#iconPicker") &&
          !e.target.closest("#btnIcon") &&
          !e.target.closest("#btnMultiIcon")
        ) {
          $("iconPicker").classList.remove("visible");
        }
        if (!e.target.closest("#pinnedPopup") && !e.target.closest("#btnPinned")) {
          $("pinnedPopup").classList.remove("visible");
        }
        if (!e.target.closest("#edgePopup") && !e.target.closest(".edge-hit")) {
          if (store.selectedEdge) this.ctx.canvas.deselectEdge();
        }
      }
    });

    const onViewportChange = (): void => {
      const popup = $("edgePopup");
      if (popup.classList.contains("visible")) popup.classList.remove("visible");
      this.updateToolsHeight();
    };
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("orientationchange", onViewportChange);
    if (window.visualViewport) {
      window.visualViewport.addEventListener("resize", () => this.updateToolsHeight());
    }
  }
}
