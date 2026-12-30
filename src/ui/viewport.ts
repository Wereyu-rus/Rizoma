import { nodesInRect } from "../domain/graph";
import type { Point } from "../domain/graph";
import type { UiContext } from "./context";
import { $, svgEl } from "./dom";
import { fitCamera } from "./tutorialLayout";
import type { ScreenRect, WorldRect } from "./tutorialLayout";

/**
 * Полотно: матрица трансформации translate(x,y) scale(z), панорамирование,
 * зум колесом и pinch-to-zoom, рамка мультивыделения (#selBox), двойной клик.
 */
export class Viewport {
  private readonly ctx: UiContext;
  private readonly viewportEl: HTMLElement;
  private readonly worldEl: HTMLElement;
  readonly gEdges: SVGGElement;
  private readonly selBox: HTMLElement;

  private canvasPointers: Record<string, { x: number; y: number }> = {};
  private panState: { x: number; y: number; ox: number; oy: number } | null = null;
  private pinchState: {
    dist: number;
    cx: number;
    cy: number;
    ox: number;
    oy: number;
    oz: number;
  } | null = null;
  private selBoxStart: { x: number; y: number; base: Set<string> } | null = null;
  private suppressPanAfterPinch = false;

  constructor(ctx: UiContext) {
    this.ctx = ctx;
    this.viewportEl = $("viewport");
    this.worldEl = $("world");
    this.selBox = $("selBox");
    this.gEdges = svgEl("g") as SVGGElement;
    const svgEdges = $("edges") as unknown as SVGSVGElement;
    svgEdges.appendChild(this.gEdges);
  }

  /** Применить текущий view (translate/scale) к миру и рёбрам, сохранить в граф. */
  applyView(): void {
    const v = this.ctx.store.view;
    this.worldEl.style.transform = "translate(" + v.x + "px," + v.y + "px) scale(" + v.z + ")";
    this.gEdges.setAttribute("transform", "translate(" + v.x + "," + v.y + ") scale(" + v.z + ")");
    const g = this.ctx.store.currentGraph();
    if (g) {
      g.view = { x: v.x, y: v.y, z: v.z };
      this.ctx.store.scheduleSave();
    }
    this.ctx.store.events.emit({ type: "viewChanged" });
  }

  /** Экранные координаты -> мировые. */
  toWorld(cx: number, cy: number): Point {
    const r = this.viewportEl.getBoundingClientRect();
    const v = this.ctx.store.view;
    return { x: (cx - r.left - v.x) / v.z, y: (cy - r.top - v.y) / v.z };
  }

  /** Мировой центр текущей видимой области. */
  worldCenter(): Point {
    const r = this.viewportEl.getBoundingClientRect();
    return this.toWorld(r.left + r.width / 2, r.top + r.height / 2);
  }

  centerOnNode(id: string): void {
    const g = this.ctx.store.currentGraph();
    const n = g.nodes[id];
    if (!n) return;
    const r = this.viewportEl.getBoundingClientRect();
    const barH = $("bar").offsetHeight;
    const visH = r.height - barH;
    const v = this.ctx.store.view;
    v.x = r.width / 2 - (n.x + n.w / 2) * v.z;
    v.y = barH + visH / 2 - (n.y + n.h / 2) * v.z;
    this.applyView();
  }

  /** Показать прямоугольник мира в свободной области экрана (для обучения). */
  focusRectIn(
    world: WorldRect,
    free: ScreenRect,
    opts?: { minZ?: number; maxZ?: number; pad?: number },
  ): void {
    const rect = this.viewportEl.getBoundingClientRect();
    const cam = fitCamera(world, free, { left: rect.left, top: rect.top }, opts);
    const v = this.ctx.store.view;
    v.x = cam.x;
    v.y = cam.y;
    v.z = cam.z;
    this.applyView();
  }

  private cancelSelBox(): void {
    const s = this.selBoxStart;
    this.selBox.style.display = "none";
    this.selBoxStart = null;
    if (!s) return;
    const store = this.ctx.store;
    store.selectedNodes.clear();
    for (const id of s.base) store.selectedNodes.add(id);
    this.ctx.canvas.applyMultiSelectionClasses();
    this.ctx.panels.updateMultiTools();
  }

  private computePinch(k1: string, k2: string): {
    dist: number;
    cx: number;
    cy: number;
    ox: number;
    oy: number;
    oz: number;
  } {
    const p1 = this.canvasPointers[k1];
    const p2 = this.canvasPointers[k2];
    return {
      dist: Math.hypot(p2.x - p1.x, p2.y - p1.y),
      cx: (p1.x + p2.x) / 2,
      cy: (p1.y + p2.y) / 2,
      ox: this.ctx.store.view.x,
      oy: this.ctx.store.view.y,
      oz: this.ctx.store.view.z,
    };
  }

  wireGestures(): void {
    const store = this.ctx.store;

    // Все активные touch-указатели (capture-фаза, видит и узлы): нужны для pinch,
    // даже если один палец начал на узле и не попадает в canvas-жесты.
    this.viewportEl.addEventListener(
      "pointerdown",
      (e) => {
        if (e.pointerType !== "touch") return;
        this.canvasPointers[e.pointerId] = { x: e.clientX, y: e.clientY };
        const keys = Object.keys(this.canvasPointers);
        if (keys.length >= 2) {
          this.suppressPanAfterPinch = true;
          this.ctx.canvas.cancelActiveGesture();
          if (keys.length === 2) this.pinchState = this.computePinch(keys[0], keys[1]);
          this.panState = null;
          this.cancelSelBox();
          e.preventDefault();
          e.stopPropagation();
        }
      },
      { capture: true },
    );

    this.viewportEl.addEventListener("pointerdown", (e) => {
      const target = e.target instanceof Element ? e.target : null;
      const lockedGrip = target
        ? (target.closest(".node.locked .grip") as HTMLElement | null)
        : null;
      const lockedNode = lockedGrip
        ? (lockedGrip.closest(".node") as HTMLElement | null)
        : null;
      if (
        !lockedGrip &&
        target &&
        (target.closest(".node") || target.closest(".edge-hit"))
      ) {
        return;
      }
      if (e.button !== undefined && e.button !== 0) return;
      try {
        this.viewportEl.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      this.canvasPointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      const keys = Object.keys(this.canvasPointers);
      if (keys.length === 1) {
        if (e.pointerType === "touch") e.preventDefault();
        if (store.isSelectMode || e.shiftKey) {
          if (!store.isSelectMode) {
            const prev = store.selected;
            this.ctx.canvas.setSelectMode(true);
            if (prev && store.currentGraph().nodes[prev]) {
              store.selectedNodes.add(prev);
              this.ctx.canvas.applyMultiSelectionClasses();
              this.ctx.panels.updateMultiTools();
            }
          }
          this.selBoxStart = {
            x: e.clientX,
            y: e.clientY,
            base: new Set(store.selectedNodes),
          };
          this.selBox.style.display = "block";
          this.selBox.style.left = e.clientX + "px";
          this.selBox.style.top = e.clientY + "px";
          this.selBox.style.width = "0px";
          this.selBox.style.height = "0px";
          this.panState = null;
        } else {
          this.panState = { x: e.clientX, y: e.clientY, ox: store.view.x, oy: store.view.y };
          if (lockedNode) {
            this.ctx.canvas.selectNode(lockedNode.dataset.id ?? null);
          } else {
            this.ctx.canvas.selectNode(null);
          }
          this.ctx.canvas.deselectEdge();
        }
        this.pinchState = null;
      } else if (keys.length === 2) {
        this.pinchState = this.computePinch(keys[0], keys[1]);
        this.panState = null;
        this.cancelSelBox();
      }
    });

    this.viewportEl.addEventListener("pointermove", (e) => {
      if (!this.canvasPointers[e.pointerId]) return;
      this.canvasPointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      const keys = Object.keys(this.canvasPointers);
      const v = store.view;
      if (keys.length === 1 && this.panState) {
        v.x = this.panState.ox + e.clientX - this.panState.x;
        v.y = this.panState.oy + e.clientY - this.panState.y;
        this.applyView();
      } else if (keys.length === 1 && this.selBoxStart) {
        const x1 = Math.min(this.selBoxStart.x, e.clientX);
        const y1 = Math.min(this.selBoxStart.y, e.clientY);
        const w = Math.abs(e.clientX - this.selBoxStart.x);
        const h = Math.abs(e.clientY - this.selBoxStart.y);
        this.selBox.style.left = x1 + "px";
        this.selBox.style.top = y1 + "px";
        this.selBox.style.width = w + "px";
        this.selBox.style.height = h + "px";
        const g = store.currentGraph();
        const p1 = this.toWorld(x1, y1);
        const p2 = this.toWorld(x1 + w, y1 + h);
        const next = new Set(this.selBoxStart.base);
        for (const id of nodesInRect(g, p1, p2)) next.add(id);
        store.selectedNodes.clear();
        for (const id of next) store.selectedNodes.add(id);
        this.ctx.canvas.applyMultiSelectionClasses();
        this.ctx.panels.updateMultiTools();
      } else if (keys.length === 2 && this.pinchState) {
        const p1 = this.canvasPointers[keys[0]];
        const p2 = this.canvasPointers[keys[1]];
        const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        const cx = (p1.x + p2.x) / 2;
        const cy = (p1.y + p2.y) / 2;
        const k = this.pinchState.dist > 0 ? dist / this.pinchState.dist : 1;
        const nz = Math.min(3, Math.max(0.25, this.pinchState.oz * k));
        const r = this.viewportEl.getBoundingClientRect();
        const sx = this.pinchState.cx - r.left;
        const sy = this.pinchState.cy - r.top;
        const wx = (sx - this.pinchState.ox) / this.pinchState.oz;
        const wy = (sy - this.pinchState.oy) / this.pinchState.oz;
        const mx = cx - r.left;
        const my = cy - r.top;
        v.z = nz;
        v.x = mx - wx * nz;
        v.y = my - wy * nz;
        this.applyView();
      }
    });

    const endCanvasPointer = (e: PointerEvent): void => {
      if (!this.canvasPointers[e.pointerId]) return;
      delete this.canvasPointers[e.pointerId];
      const keys = Object.keys(this.canvasPointers);
      if (keys.length === 0) {
        this.panState = null;
        this.pinchState = null;
        this.suppressPanAfterPinch = false;
        if (this.selBoxStart) {
          this.selBox.style.display = "none";
          this.selBoxStart = null;
        }
      } else if (keys.length === 1) {
        this.pinchState = null;
        if (this.suppressPanAfterPinch) {
          // После pinch оставшийся палец не должен внезапно начинать pan/drag.
          this.panState = null;
        } else {
          const p = this.canvasPointers[keys[0]];
          this.panState = { x: p.x, y: p.y, ox: store.view.x, oy: store.view.y };
        }
      }
    };
    this.viewportEl.addEventListener("pointerup", endCanvasPointer);
    this.viewportEl.addEventListener("pointercancel", endCanvasPointer);

    // iOS Safari/WKWebView: не даём системному pinch перехватывать зум канваса.
    const preventSystemGesture = (e: Event): void => {
      const target = e.target;
      if (
        target instanceof Element &&
        target.closest("textarea, input, [contenteditable]")
      ) {
        return;
      }
      e.preventDefault();
    };
    this.viewportEl.addEventListener("gesturestart", preventSystemGesture, { passive: false });
    this.viewportEl.addEventListener("gesturechange", preventSystemGesture, { passive: false });

    if (!(window.matchMedia && window.matchMedia("(pointer: coarse)").matches)) {
      this.viewportEl.addEventListener("dblclick", (e) => {
        if (store.isSelectMode) return;
        if (e.target instanceof Element && (e.target.closest(".node") || e.target.closest(".edge-hit"))) return;
        const p = this.toWorld(e.clientX, e.clientY);
        this.ctx.canvas.createNodeAt(p.x - 110, p.y - 28);
      });
    }

    this.viewportEl.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const r = this.viewportEl.getBoundingClientRect();
        const mx = e.clientX - r.left;
        const my = e.clientY - r.top;
        const k = e.deltaY < 0 ? 1.1 : 1 / 1.1;
        const v = store.view;
        const nz = Math.min(3, Math.max(0.25, v.z * k));
        const f = nz / v.z;
        v.x = mx - (mx - v.x) * f;
        v.y = my - (my - v.y) * f;
        v.z = nz;
        this.applyView();
      },
      { passive: false },
    );

    this.viewportEl.addEventListener("contextmenu", (e) => {
      if (e.target instanceof Element && e.target.closest("textarea")) return;
      e.preventDefault();
    });
  }
}
