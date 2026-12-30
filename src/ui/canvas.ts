import { t } from "../i18n";
import {
  BOOK_STATUSES,
  DASH_STYLES,
  NODE_W,
  PAGE_NODE_H,
  PAGE_NODE_W,
  resolveEdgeColor,
  resolveIcon,
  statusOf,
} from "../domain/constants";
import {
  computeEdgePath,
  getPortPoint,
  sanitizePath,
  viewOrDefault,
} from "../domain/graph";
import { WRITER_PRESETS } from "../domain/templates";
import type { WriterPresetId } from "../domain/templates";
import type { Edge, Graph, Node } from "../domain/types";
import type { UiContext } from "./context";
import { $, el, escapeHtml, svgEl, toast } from "./dom";
import {
  NODE_MIN_WIDTH,
  clampNodeSize,
  minNodeHeight,
  textAreaHeightForNode,
} from "./nodeLayout";
import { getPageTitleText } from "./richtext";

function isCoarsePointer(pointerType?: string): boolean {
  if (pointerType === "touch") return true;
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    try {
      return window.matchMedia("(pointer: coarse)").matches;
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Рендер графа: DOM-узлы (.node), SVG-рёбра, перетаскивание, ресайз, линковка,
 * выделение, хлебные крошки и классы эмодзи-фильтра.
 */
interface ActiveGesture {
  pointerId: number;
  cleanup: () => void;
}

export class CanvasView {
  elMap: Record<string, HTMLElement> = {};
  edgeEls: Map<Edge, { hit: SVGPathElement; vis: SVGPathElement }> = new Map();

  private readonly ctx: UiContext;
  private readonly worldEl: HTMLElement;
  private readonly crumbs: HTMLElement;
  private activeGesture: ActiveGesture | null = null;

  constructor(ctx: UiContext) {
    this.ctx = ctx;
    this.worldEl = $("world");
    this.crumbs = $("crumbs");
  }

  // ===== Полный рендер =====

  render(): void {
    const store = this.ctx.store;
    store.flushHistory();
    this.worldEl.innerHTML = "";
    while (this.ctx.viewport.gEdges.firstChild) {
      this.ctx.viewport.gEdges.removeChild(this.ctx.viewport.gEdges.firstChild);
    }
    this.elMap = {};
    this.edgeEls = new Map();
    store.selected = null;
    store.selectedEdge = null;
    store.selectedNodes.clear();
    this.ctx.panels.hideBlockTools();
    this.ctx.panels.hideEdgePopup();
    this.ctx.panels.updateMultiTools();
    this.syncSelectModeUi();
    const g = store.currentGraph();
    for (const id of Object.keys(g.nodes)) this.addNodeEl(g.nodes[id]);
    for (const e of g.edges) this.addEdgeEl(e);
    if (store.activeEmojiFilter) {
      this.applyEmojiFilterClasses();
      this.ctx.panels.updateEmojiFilterPill();
    }
    this.updateCrumbs();
    this.updateEmptyHint();
  }

  updateEmptyHint(): void {
    const g = this.ctx.store.currentGraph();
    const empty = !g.nodes || Object.keys(g.nodes).length === 0;
    document.body.classList.toggle("empty-graph", empty);
    const hint = $("emptyHint");
    if (this.ctx.store.path.length === 0) {
      hint.classList.remove("empty-hint-nested");
      hint.innerHTML = t("emptyHint.root");
      return;
    }
    hint.classList.add("empty-hint-nested");
    let html =
      '<div class="empty-hint-text">' +
      escapeHtml(t("emptyHint.nested")) +
      "</div>" +
      '<div class="empty-preset-buttons">';
    const shortLabels: Record<WriterPresetId, string> = {
      character: t("canvas.preset.character"),
      location: t("canvas.preset.location"),
      scene: t("canvas.preset.scene"),
      "plot-arc": t("canvas.preset.plotArc"),
    };
    for (const preset of WRITER_PRESETS) {
      html +=
        '<button type="button" class="empty-preset-btn" data-preset="' +
        preset.id +
        '">' +
        escapeHtml(shortLabels[preset.id]) +
        "</button>";
    }
    html += "</div>";
    hint.innerHTML = html;
    const buttons = hint.querySelectorAll<HTMLButtonElement>(".empty-preset-btn");
    for (const btn of Array.from(buttons)) {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const presetId = btn.dataset.preset as WriterPresetId | undefined;
        if (presetId) this.applyPresetFromHint(presetId);
      });
    }
  }

  private applyPresetFromHint(presetId: WriterPresetId): void {
    const store = this.ctx.store;
    store.applyPresetToCurrentGraph(presetId);
    this.ctx.viewport.applyView();
    this.render();
    this.ctx.panels.updatePinnedUI();
    const preset = WRITER_PRESETS.find((p) => p.id === presetId);
    toast(t("canvas.presetApplied", { name: preset ? preset.name : presetId }));
  }

  updateCrumbs(): void {
    const store = this.ctx.store;
    this.crumbs.innerHTML = "";
    const book = store.currentBook();
    if (!book) return;
    const st = BOOK_STATUSES[statusOf(book)];
    const bookBtn = el<HTMLButtonElement>("button");
    bookBtn.textContent = st.icon + " " + book.name;
    bookBtn.style.maxWidth = "150px";
    bookBtn.title = book.name + " (" + st.label + ")";
    bookBtn.onclick = () => this.navigateTo([]);
    if (store.path.length === 1) bookBtn.dataset.tour = "crumb-parent";
    this.crumbs.appendChild(bookBtn);
    let g: Graph = book.root;
    for (let i = 0; i < store.path.length; i++) {
      const id = store.path[i];
      const n = g.nodes[id];
      if (!n) break;
      const sep = el<HTMLSpanElement>("span", "sep", "›");
      this.crumbs.appendChild(sep);
      const t = (n.pageTitle || n.text || "").trim().replace(/\s+/g, " ");
      const b = el<HTMLButtonElement>("button");
      b.textContent = t ? (t.length > 16 ? t.slice(0, 16) + "…" : t) : "§" + (n.num || "?");
      if (i === store.path.length - 1) b.style.color = "var(--text)";
      const idx = i;
      b.onclick = () => this.navigateTo(store.path.slice(0, idx + 1));
      if (store.path.length >= 2 && i === store.path.length - 2) {
        b.dataset.tour = "crumb-parent";
      }
      this.crumbs.appendChild(b);
      g = n.child ?? { nodes: {}, edges: [] };
    }
    this.crumbs.scrollLeft = this.crumbs.scrollWidth;
  }

  // ===== Узлы =====

  createNodeAt(x: number, y: number, type?: "page"): Node {
    const node = this.ctx.store.createNode(x, y, type);
    this.addNodeEl(node);
    this.selectNode(node.id);
    if (type !== "page") {
      const elNode = this.elMap[node.id];
      const ta = elNode?.querySelector("textarea");
      if (ta) ta.focus();
    }
    this.updateEmptyHint();
    return node;
  }

  private addNodeEl(n: Node): void {
    const store = this.ctx.store;
    const elNode = el<HTMLDivElement>("div", "node" + (n.type === "page" ? " type-page" : ""));
    elNode.dataset.id = n.id;
    elNode.style.left = n.x + "px";
    elNode.style.top = n.y + "px";
    if (n.type !== "page") {
      const size = clampNodeSize(n.w, n.customSize ? n.h : undefined, isCoarsePointer());
      if (n.w) elNode.style.width = size.w + "px";
      if (n.customSize) elNode.style.height = size.h + "px";
    }
    if (n.color) elNode.dataset.color = n.color;
    if (n.locked) elNode.classList.add("locked");
    if (store.selectedNodes.has(n.id)) elNode.classList.add("multi-sel");

    elNode.addEventListener(
      "pointerdown",
      (e) => {
        const selectGesture = store.isSelectMode || e.shiftKey || e.ctrlKey || e.metaKey;
        if (!selectGesture) return;
        this.startSelectGesture(n, elNode, e);
      },
      { capture: true },
    );

    const grip = el<HTMLDivElement>("div", "grip");
    if (n.type === "page") {
      const pl = el<HTMLSpanElement>("span", "page-label", t("canvas.pageLabel"));
      grip.appendChild(pl);
    }
    grip.addEventListener("pointerdown", (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      this.startDrag(n, elNode, e);
    });
    elNode.appendChild(grip);

    const ta = el<HTMLTextAreaElement>("textarea");
    ta.value = n.text || "";
    ta.addEventListener("input", () => {
      n.text = ta.value;
      if (n.type === "page") this.updatePagePreview(n, elNode);
      else this.sizeNode(n, elNode, ta);
      this.updateNodeStats(n, elNode);
      store.recordEdit(n, "text");
      if (store.selected === n.id) this.ctx.panels.updateToolsBar();
    });
    ta.addEventListener("focusout", () => store.flushHistory());
    ta.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
      this.selectNode(n.id);
    });
    elNode.appendChild(ta);

    if (n.type === "page") {
      const prev = el<HTMLDivElement>("div", "page-preview");
      prev.addEventListener("click", (e) => {
        e.stopPropagation();
        if (store.isSelectMode) return;
        this.selectNode(n.id);
        this.ctx.page.openPageMode(n);
      });
      elNode.appendChild(prev);
    }

    const num = el<HTMLDivElement>("div", "num-badge", "#" + (n.num || "?"));
    elNode.appendChild(num);

    const cc = el<HTMLDivElement>("div", "char-count", String((n.text || "").length));
    elNode.appendChild(cc);

    const badge = el<HTMLDivElement>("div", "badge", n.type === "page" ? "⤢" : "↳");
    badge.title = n.type === "page" ? t("canvas.badgeOpen") : t("canvas.badgeEnter");
    if (n.type !== "page") badge.dataset.tour = "badge-child";
    badge.addEventListener("pointerdown", (e) => e.stopPropagation());
    badge.addEventListener("click", (e) => {
      e.stopPropagation();
      if (store.isSelectMode) return;
      if (n.type === "page") this.ctx.page.openPageMode(n);
      else this.enterNode(n.id);
    });
    elNode.appendChild(badge);

    const port = el<HTMLDivElement>("div", "port");
    port.title = t("canvas.portTitle");
    port.addEventListener("pointerdown", (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      if (store.isSelectMode) return;
      this.startLink(n, e);
    });
    elNode.appendChild(port);

    const icChar = resolveIcon(n.icon);
    if (icChar) {
      elNode.appendChild(el<HTMLDivElement>("div", "icon-badge", icChar));
    }

    if (n.locked) {
      const lockBadge = el<HTMLDivElement>("div", "lock-badge");
      lockBadge.setAttribute("aria-label", t("canvas.lockedBadge"));
      lockBadge.innerHTML =
        '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" focusable="false">' +
        '<path fill="currentColor" d="M12 2a5 5 0 0 0-5 5v3H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2h-1V7a5 5 0 0 0-5-5zm0 2a3 3 0 0 1 3 3v3H9V7a3 3 0 0 1 3-3zm0 10a2 2 0 0 1 1 3.73V20h-2v-2.27A2 2 0 0 1 12 14z"/>' +
        "</svg>";
      elNode.appendChild(lockBadge);
    }

    const resizeHandle = el<HTMLDivElement>("div", "resize-handle");
    resizeHandle.title = t("canvas.resizeTitle");
    resizeHandle.addEventListener("pointerdown", (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      if (store.isSelectMode) return;
      this.startResize(n, elNode, ta, e);
    });
    elNode.appendChild(resizeHandle);

    this.worldEl.appendChild(elNode);
    this.elMap[n.id] = elNode;
    if (n.child && Object.keys(n.child.nodes).length) elNode.classList.add("has-child");
    if (n.type === "page") this.updatePagePreview(n, elNode);
    else this.sizeNode(n, elNode, ta);
  }

  private updatePagePreview(n: Node, elNode: HTMLElement): void {
    const prev = elNode.querySelector(".page-preview");
    if (!prev) return;
    const title = getPageTitleText(n);
    let snippet = (n.text || "").replace(/\s+/g, " ").trim();
    if (!snippet) snippet = t("canvas.pageSnippetEmpty");
    if (snippet.length > 52) snippet = snippet.slice(0, 52) + "…";
    const marksCount = n.termMarks && n.termMarks.length ? " · 🏷" + n.termMarks.length : "";
    const meta = t("canvas.pageMeta", {
      num: n.num || "?",
      chars: (n.text || "").length,
      marks: marksCount,
    });
    prev.innerHTML =
      '<div class="page-title">📄 ' +
      escapeHtml(title) +
      "</div>" +
      '<div class="page-snippet">' +
      escapeHtml(snippet) +
      "</div>" +
      '<div class="page-meta">' +
      meta +
      "</div>";
    n.w = PAGE_NODE_W;
    n.h = PAGE_NODE_H;
    elNode.style.width = "252px";
    elNode.style.height = "84px";
    this.updateEdges();
  }

  private sizeNode(n: Node, elNode: HTMLElement, ta: HTMLTextAreaElement): void {
    const touch = isCoarsePointer();
    if (n.customSize) {
      const size = clampNodeSize(n.w ?? NODE_W, n.h, touch);
      n.w = size.w;
      n.h = size.h;
      elNode.style.width = size.w + "px";
      elNode.style.height = size.h + "px";
      ta.style.height = textAreaHeightForNode(size.h, touch) + "px";
      ta.style.overflowY = "auto";
    } else {
      ta.style.height = "auto";
      ta.style.overflowY = "hidden";
      ta.style.height = ta.scrollHeight + "px";
      n.w = elNode.offsetWidth;
      n.h = elNode.offsetHeight;
    }
    this.updateEdges();
  }

  private updateNodeStats(n: Node, elNode: HTMLElement): void {
    const cc = elNode.querySelector(".char-count");
    if (cc) cc.textContent = String((n.text || "").length);
  }

  // ===== Рёбра =====

  private addEdgeEl(edge: Edge): void {
    const store = this.ctx.store;
    const g = store.currentGraph();
    const a = g.nodes[edge.from];
    const b = g.nodes[edge.to];
    if (!a || !b) return;
    const d = computeEdgePath(a, b);

    const hit = svgEl("path", {
      class: "edge-hit",
      d,
      fill: "none",
      stroke: "transparent",
      "stroke-width": "28",
      "pointer-events": "stroke",
    }) as SVGPathElement;
    hit.addEventListener("click", (e) => {
      e.stopPropagation();
      if (store.isSelectMode) return;
      this.selectEdge(edge, e.clientX, e.clientY);
    });
    this.ctx.viewport.gEdges.appendChild(hit);

    const vis = svgEl("path", { class: "edge", d }) as SVGPathElement;
    applyEdgeStyle(vis, edge.style);
    this.ctx.viewport.gEdges.appendChild(vis);
    this.edgeEls.set(edge, { hit, vis });
  }

  updateEdges(): void {
    const g = this.ctx.store.currentGraph();
    for (const edge of g.edges) {
      const els = this.edgeEls.get(edge);
      if (!els) continue;
      const a = g.nodes[edge.from];
      const b = g.nodes[edge.to];
      if (!a || !b) continue;
      const d = computeEdgePath(a, b);
      els.hit.setAttribute("d", d);
      els.vis.setAttribute("d", d);
    }
  }

  // ===== Жесты над узлами =====

  private beginGesture(pointerId: number, cleanup: () => void): void {
    if (this.activeGesture) this.cancelActiveGesture();
    this.activeGesture = { pointerId, cleanup };
  }

  private endGesture(pointerId: number): void {
    if (this.activeGesture && this.activeGesture.pointerId === pointerId) this.activeGesture = null;
  }

  /** Отменить активный жест узла (например, при начале pinch двумя пальцами). */
  cancelActiveGesture(): void {
    const g = this.activeGesture;
    if (!g) return;
    this.activeGesture = null;
    g.cleanup();
  }

  private canStartGesture(e: PointerEvent): boolean {
    if (e.pointerType === "touch" && !e.isPrimary) return false;
    if (this.activeGesture) return false;
    return true;
  }

  private startDrag(n: Node, elNode: HTMLElement, e: PointerEvent): void {
    if (n.locked) return;
    if (!this.canStartGesture(e)) return;
    e.preventDefault();
    e.stopPropagation();
    const store = this.ctx.store;
    store.flushHistory();
    this.selectNode(n.id);
    const grip = e.currentTarget as HTMLElement;
    try {
      grip.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const s = { x: e.clientX, y: e.clientY, nx: n.x, ny: n.y };
    let changed = false;
    const move = (ev: PointerEvent): void => {
      if (ev.pointerId !== e.pointerId) return;
      const nx = s.nx + (ev.clientX - s.x) / store.view.z;
      const ny = s.ny + (ev.clientY - s.y) / store.view.z;
      if (nx === n.x && ny === n.y) return;
      changed = true;
      n.x = nx;
      n.y = ny;
      elNode.style.left = n.x + "px";
      elNode.style.top = n.y + "px";
      this.updateEdges();
    };
    const cleanup = (): void => {
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
      grip.removeEventListener("pointercancel", up);
      if (changed) store.recordHistory();
      store.scheduleSave();
      this.endGesture(e.pointerId);
    };
    const up = (ev: PointerEvent): void => {
      if (ev.pointerId !== e.pointerId) return;
      cleanup();
    };
    this.beginGesture(e.pointerId, cleanup);
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
    grip.addEventListener("pointercancel", up);
  }

  private startResize(n: Node, elNode: HTMLElement, ta: HTMLTextAreaElement, e: PointerEvent): void {
    if (n.type === "page") return;
    if (n.locked) return;
    if (!this.canStartGesture(e)) return;
    e.preventDefault();
    e.stopPropagation();
    const store = this.ctx.store;
    store.flushHistory();
    this.selectNode(n.id);
    const handle = e.currentTarget as HTMLElement;
    try {
      handle.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const startX = e.clientX;
    const startY = e.clientY;
    const startW = n.w || elNode.offsetWidth;
    const startH = n.h || elNode.offsetHeight;
    const touch = isCoarsePointer(e.pointerType);
    const minH = minNodeHeight(touch);
    let changed = false;
    const move = (ev: PointerEvent): void => {
      if (ev.pointerId !== e.pointerId) return;
      const dx = (ev.clientX - startX) / store.view.z;
      const dy = (ev.clientY - startY) / store.view.z;
      const newW = Math.max(NODE_MIN_WIDTH, startW + dx);
      const newH = Math.max(minH, startH + dy);
      if (newW !== n.w || newH !== n.h || !n.customSize) changed = true;
      n.w = newW;
      n.h = newH;
      n.customSize = true;
      elNode.style.width = newW + "px";
      elNode.style.height = newH + "px";
      ta.style.height = textAreaHeightForNode(newH, touch) + "px";
      ta.style.overflowY = "auto";
      this.updateEdges();
    };
    const cleanup = (): void => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      if (changed) store.recordHistory();
      store.scheduleSave();
      this.endGesture(e.pointerId);
    };
    const up = (ev: PointerEvent): void => {
      if (ev.pointerId !== e.pointerId) return;
      cleanup();
    };
    this.beginGesture(e.pointerId, cleanup);
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  }

  private startLink(from: Node, e: PointerEvent): void {
    if (!this.canStartGesture(e)) return;
    e.preventDefault();
    e.stopPropagation();
    const store = this.ctx.store;
    store.flushHistory();
    const tmp = svgEl("path", { class: "edge tmp" });
    this.ctx.viewport.gEdges.appendChild(tmp);
    const start = getPortPoint(from, "right");
    const sourceEl = e.currentTarget as HTMLElement;
    try {
      sourceEl.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const move = (ev: PointerEvent): void => {
      if (ev.pointerId !== e.pointerId) return;
      const m = this.ctx.viewport.toWorld(ev.clientX, ev.clientY);
      const d =
        "M" +
        start.x +
        "," +
        start.y +
        " C" +
        (start.x + 60) +
        "," +
        start.y +
        " " +
        (m.x - 60) +
        "," +
        m.y +
        " " +
        m.x +
        "," +
        m.y;
      tmp.setAttribute("d", d);
    };
    const cleanup = (): void => {
      sourceEl.removeEventListener("pointermove", move);
      sourceEl.removeEventListener("pointerup", up);
      sourceEl.removeEventListener("pointercancel", up);
      tmp.remove();
      this.endGesture(e.pointerId);
    };
    const up = (ev: PointerEvent): void => {
      if (ev.pointerId !== e.pointerId) return;
      cleanup();
      const hit = document.elementFromPoint(ev.clientX, ev.clientY);
      const target = hit && hit.closest ? (hit.closest(".node") as HTMLElement | null) : null;
      if (!target) return;
      const id = target.dataset.id;
      if (!id || id === from.id) return;
      const edge = store.addEdge(from.id, id);
      if (edge) this.addEdgeEl(edge);
    };
    this.beginGesture(e.pointerId, cleanup);
    sourceEl.addEventListener("pointermove", move);
    sourceEl.addEventListener("pointerup", up);
    sourceEl.addEventListener("pointercancel", up);
  }

  // ===== Выделение =====

  private startSelectGesture(n: Node, elNode: HTMLElement, e: PointerEvent): void {
    if (e.button !== undefined && e.button !== 0) return;
    if (!this.canStartGesture(e)) return;
    const store = this.ctx.store;
    e.preventDefault();
    e.stopPropagation();
    store.flushHistory();
    const modifier = e.shiftKey || e.ctrlKey || e.metaKey;
    if (!store.isSelectMode && modifier) {
      const prev = store.selected;
      this.setSelectMode(true);
      if (prev && prev !== n.id && store.currentGraph().nodes[prev]) {
        store.selectedNodes.add(prev);
        this.applyMultiSelectionClasses();
        this.ctx.panels.updateMultiTools();
      }
    }
    try {
      elNode.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const g = store.currentGraph();
    const origins = new Map<string, { x: number; y: number }>();
    if (store.selectedNodes.has(n.id)) {
      for (const id of store.selectedNodes) {
        const node = g.nodes[id];
        if (node) origins.set(id, { x: node.x, y: node.y });
      }
    } else {
      origins.set(n.id, { x: n.x, y: n.y });
    }
    const startX = e.clientX;
    const startY = e.clientY;
    let moved = false;
    const move = (ev: PointerEvent): void => {
      if (ev.pointerId !== e.pointerId) return;
      const sx = ev.clientX - startX;
      const sy = ev.clientY - startY;
      if (!moved && Math.hypot(sx, sy) <= 4) return;
      moved = true;
      store.moveNodes(origins, sx / store.view.z, sy / store.view.z);
      for (const id of origins.keys()) {
        const node = g.nodes[id];
        const nodeEl = this.elMap[id];
        if (node && nodeEl) {
          nodeEl.style.left = node.x + "px";
          nodeEl.style.top = node.y + "px";
        }
      }
      this.updateEdges();
    };
    const cleanup = (): void => {
      elNode.removeEventListener("pointermove", move);
      elNode.removeEventListener("pointerup", up);
      elNode.removeEventListener("pointercancel", cancel);
      if (moved) {
        store.recordHistory();
        store.scheduleSave();
      }
      this.endGesture(e.pointerId);
    };
    const up = (ev: PointerEvent): void => {
      if (ev.pointerId !== e.pointerId) return;
      if (!moved) this.toggleNodeSelection(n.id);
      cleanup();
    };
    const cancel = (ev: PointerEvent): void => {
      if (ev.pointerId !== e.pointerId) return;
      cleanup();
    };
    this.beginGesture(e.pointerId, cleanup);
    elNode.addEventListener("pointermove", move);
    elNode.addEventListener("pointerup", up);
    elNode.addEventListener("pointercancel", cancel);
  }

  selectNode(id: string | null): void {
    const store = this.ctx.store;
    if (store.isSelectMode) return;
    store.selected = id;
    if (id) this.deselectEdge();
    for (const k of Object.keys(this.elMap)) this.elMap[k].classList.toggle("sel", k === id);
    if (id) {
      this.ctx.panels.showBlockTools();
      this.ctx.panels.updateToolsBar();
    } else {
      this.ctx.panels.hideBlockTools();
    }
    store.events.emit({ type: "nodeSelectionChanged", nodeId: id });
  }

  deselectEdge(): void {
    const store = this.ctx.store;
    if (!store.selectedEdge) return;
    store.selectedEdge = null;
    for (const els of this.edgeEls.values()) els.vis.classList.remove("sel");
    this.ctx.panels.hideEdgePopup();
    store.events.emit({ type: "edgeSelectionChanged", open: false });
  }

  selectEdge(edge: Edge, clientX: number, clientY: number): void {
    const store = this.ctx.store;
    if (store.selected) {
      store.selected = null;
      for (const k of Object.keys(this.elMap)) this.elMap[k].classList.remove("sel");
      this.ctx.panels.hideBlockTools();
    }
    store.selectedEdge = edge;
    for (const [e2, els] of this.edgeEls.entries()) {
      if (e2 === edge) els.vis.classList.add("sel");
      else els.vis.classList.remove("sel");
    }
    this.ctx.panels.showEdgePopup(edge, clientX, clientY);
    store.events.emit({ type: "edgeSelectionChanged", open: true });
  }

  // ===== Мультивыделение =====

  setSelectMode(on: boolean): void {
    const store = this.ctx.store;
    if (store.isSelectMode === on) {
      this.syncSelectModeUi();
      return;
    }
    store.isSelectMode = on;
    if (on) {
      store.selected = null;
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      for (const k of Object.keys(this.elMap)) this.elMap[k].classList.remove("sel");
      this.ctx.panels.hideBlockTools();
      this.deselectEdge();
      toast(t("canvas.selectModeToast"));
    } else {
      store.selectedNodes.clear();
      this.applyMultiSelectionClasses();
      this.ctx.panels.updateMultiTools();
    }
    this.syncSelectModeUi();
    store.events.emit({ type: "selectModeChanged", on: store.isSelectMode });
  }

  syncSelectModeUi(): void {
    const on = this.ctx.store.isSelectMode;
    document.body.classList.toggle("select-mode", on);
    $("btnSelectMode").classList.toggle("active", on);
  }

  toggleSelectMode(): void {
    this.setSelectMode(!this.ctx.store.isSelectMode);
  }

  clearMultiSelection(): void {
    const store = this.ctx.store;
    store.selectedNodes.clear();
    this.applyMultiSelectionClasses();
    this.ctx.panels.updateMultiTools();
  }

  toggleNodeSelection(id: string): void {
    const store = this.ctx.store;
    if (store.selectedNodes.has(id)) store.selectedNodes.delete(id);
    else store.selectedNodes.add(id);
    this.applyMultiSelectionClasses();
    this.ctx.panels.updateMultiTools();
  }

  applyMultiSelectionClasses(): void {
    const store = this.ctx.store;
    for (const id of Object.keys(this.elMap)) {
      this.elMap[id].classList.toggle("multi-sel", store.selectedNodes.has(id));
    }
  }

  // ===== Эмодзи-фильтр =====

  applyEmojiFilterClasses(): void {
    const emoji = this.ctx.store.activeEmojiFilter;
    if (!emoji) return;
    const g = this.ctx.store.currentGraph();
    for (const id of Object.keys(this.elMap)) {
      const elNode = this.elMap[id];
      const n = g.nodes[id];
      if (!n) continue;
      const ic = resolveIcon(n.icon);
      if (ic === emoji) {
        elNode.classList.add("emoji-match");
        elNode.classList.remove("emoji-dim");
      } else {
        elNode.classList.remove("emoji-match");
        elNode.classList.add("emoji-dim");
      }
    }
  }

  clearEmojiFilterClasses(): void {
    for (const id of Object.keys(this.elMap)) {
      this.elMap[id].classList.remove("emoji-match", "emoji-dim");
    }
  }

  // ===== Навигация =====

  navigateTo(path: string[]): void {
    this.ctx.store.navigateTo(path);
    this.ctx.viewport.applyView();
    this.render();
  }

  enterNode(id: string): void {
    this.ctx.store.enterNode(id);
    this.ctx.viewport.applyView();
    this.render();
  }

  switchBook(bookId: string): void {
    const store = this.ctx.store;
    store.switchBook(bookId);
    store.setEmojiFilter(null);
    this.ctx.viewport.applyView();
    this.render();
    this.ctx.panels.updatePinnedUI();
  }

  jumpToRef(ref: { bookId: string; path: string[]; nodeId: string }, focusField: boolean): void {
    const store = this.ctx.store;
    if (!ref || !ref.bookId || !store.library.books[ref.bookId]) {
      toast(t("canvas.blockNotFound"));
      return;
    }
    store.saveView();
    if (store.library.currentBookId !== ref.bookId) {
      store.library.currentBookId = ref.bookId;
      store.path = [];
    }
    const book = store.currentBook();
    store.path = sanitizePath(book, ref.path);
    const g = store.currentGraph();
    store.view = viewOrDefault(g.view);
    this.ctx.viewport.applyView();
    this.render();
    const target = g.nodes[ref.nodeId];
    if (target) {
      this.selectNode(ref.nodeId);
      this.ctx.viewport.centerOnNode(ref.nodeId);
      if (focusField && target.type !== "page") {
        window.setTimeout(() => {
          try {
            const elNode = this.elMap[ref.nodeId];
            if (elNode) {
              const ta = elNode.querySelector("textarea");
              if (ta) ta.focus();
            }
          } catch {
            // ignore
          }
        }, 50);
      }
    } else {
      toast(t("canvas.blockDeleted"));
    }
    store.scheduleSave();
  }
}

export function applyEdgeStyle(path: SVGPathElement, style: Edge["style"]): void {
  const s = style || {};
  const thickness = s.thickness || 1.5;
  path.setAttribute("stroke-width", String(thickness));
  path.style.stroke = resolveEdgeColor(s.color);
  const dashKey = s.dash || "solid";
  const dash = DASH_STYLES[dashKey];
  if (dash) path.setAttribute("stroke-dasharray", dash);
  else path.removeAttribute("stroke-dasharray");
  if (dashKey === "chain" || dashKey === "dotted") path.setAttribute("stroke-linecap", "round");
  else path.removeAttribute("stroke-linecap");
}
