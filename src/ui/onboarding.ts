import { t } from "../i18n";
import { NODE_W, resolveIcon } from "../domain/constants";
import { findNodeInBook } from "../domain/graph";
import { START_TEMPLATES } from "../domain/templates";
import type { StartTemplateId } from "../domain/templates";
import type { Book, Edge } from "../domain/types";
import type { AppEvent } from "../state/events";
import { confirmDialog } from "../storage/dialog";
import { isOnboardingDone, resetOnboarding, setOnboardingDone, setTemplateChosen } from "../storage/uiPrefs";
import type { UiContext } from "./context";
import { detectDeviceMode } from "./device";
import { $, el, escapeHtml, toast } from "./dom";
import { langSwitchHtml } from "./staticI18n";
import {
  AUTO_ADVANCE_MS,
  SELECTION_LOCKED_IDS,
  TUTORIAL_STEP_IDS,
  completionFor,
  phaseFor,
} from "./tutorialScene";
import type { QuestRefs, QuestSnapshot, TutorialPhase, TutorialStepId } from "./tutorialScene";
import { freeRect, placePanel, resolvePanel, unionRects } from "./tutorialLayout";
import type { Dock, LayoutInput, ScreenRect, WorldRect } from "./tutorialLayout";

const CAMERA_PHASES: ReadonlySet<TutorialPhase> = new Set<TutorialPhase>([
  "type",
  "enter",
  "inner-mark",
  "link",
  "select-nodes",
  "convert-page",
  "open-page",
]);

export interface TourStep {
  id: TutorialStepId;
}

/** Шаги интерактивного обучения: тексты берутся через t() при рендере. */
export function getTutorialSteps(): TourStep[] {
  return TUTORIAL_STEP_IDS.map((id) => ({ id }));
}

/** Чистое состояние пошагового тура (без DOM) — используется UI и тестами. */
export class TourController {
  readonly steps: TourStep[];
  index = 0;
  active = true;

  constructor(steps: TourStep[] = getTutorialSteps()) {
    this.steps = steps;
  }

  get current(): TourStep {
    return this.steps[this.index];
  }

  get stepNumber(): number {
    return this.index + 1;
  }

  get total(): number {
    return this.steps.length;
  }

  get isFirst(): boolean {
    return this.index === 0;
  }

  get isLast(): boolean {
    return this.index >= this.steps.length - 1;
  }

  next(): boolean {
    if (!this.active || this.isLast) return false;
    this.index += 1;
    return true;
  }

  prev(): boolean {
    if (!this.active || this.isFirst) return false;
    this.index -= 1;
    return true;
  }

  goTo(index: number): void {
    if (!this.active) return;
    this.index = Math.max(0, Math.min(this.steps.length - 1, index));
  }

  skip(): void {
    this.active = false;
  }

  finish(): void {
    this.active = false;
  }
}

function isBookEmpty(book: Book): boolean {
  return !book.root || !book.root.nodes || Object.keys(book.root.nodes).length === 0;
}

function expandScreenRect(r: ScreenRect, px: number): ScreenRect {
  return {
    left: r.left - px,
    top: r.top - px,
    width: r.width + px * 2,
    height: r.height + px * 2,
  };
}

function intersectScreenRect(a: ScreenRect, b: ScreenRect): ScreenRect | null {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const right = Math.min(a.left + a.width, b.left + b.width);
  const bottom = Math.min(a.top + a.height, b.top + b.height);
  if (right <= left || bottom <= top) return null;
  return { left, top, width: right - left, height: bottom - top };
}

function rectFromDom(r: DOMRect | ScreenRect): ScreenRect {
  return { left: r.left, top: r.top, width: r.width, height: r.height };
}

/**
 * Адаптивный онбординг:
 * 1) интерактивный квест из 8 шагов в песочнице;
 * 2) на ПК — стартовая плашка «Пройти обучение / Справка / Пропустить»;
 * 3) на смартфоне — сразу шаг 1.
 */
export class OnboardingView {
  private readonly ctx: UiContext;
  private tour: TourController | null = null;
  private pendingEmptySectionId: string | null = null;

  private refs: QuestRefs = {
    nodeId: null,
    secondId: null,
    pageId: null,
    innerId: null,
    edge: null,
  };
  private phase: TutorialPhase | null = null;
  private done = false;
  private seeding = false;
  private syncQueued = false;
  private termSelected = false;
  private advanceTimer: number | null = null;
  private edgeMenuTimer: number | null = null;
  private disposers: Array<() => void> = [];
  private resizeObserver: ResizeObserver | null = null;
  private observedElement: Element | null = null;
  private pulseEl: HTMLElement | null = null;
  private positionQueued = false;
  private positionRaf: number | null = null;
  private positionTimer: number | null = null;
  private pendingCameraMove = false;
  private lastFree: ScreenRect | null = null;

  constructor(ctx: UiContext) {
    this.ctx = ctx;

    $("templateClose").addEventListener("click", () => this.closeTemplateChooser());
    $("templateOverlay").addEventListener("click", (e) => {
      if (e.target === $("templateOverlay")) this.closeTemplateChooser();
    });

    $("desktopOnboardingBanner").addEventListener("click", (e) => {
      const target = e.target as HTMLElement;
      const btn = target.closest("[data-act]") as HTMLElement | null;
      if (!btn) return;
      const act = btn.dataset.act;
      if (act === "tutorial") {
        void this.startTutorial();
        return;
      }
      this.hideDesktopBanner();
      void setOnboardingDone(true);
      if (act === "guide") {
        this.ctx.modals.openHelp();
      } else if (act === "skip") {
        this.captureEmptyStarter();
        this.ctx.modals.openNewBookPresetModal();
      }
    });

    $("tourTooltip").addEventListener("click", (e) => {
      const target = e.target as HTMLElement;
      const btn = target.closest("[data-tour-act]") as HTMLElement | null;
      if (!btn || !this.tour || !this.tour.active) return;
      const act = btn.dataset.tourAct;
      if (act === "next") {
        if (this.tour.current.id !== "welcome" && !this.done) return;
        this.advance(this.tour.index);
      } else if (act === "skip-step") {
        this.advance(this.tour.index);
      } else if (act === "finish") {
        this.finishTutorial();
      }
    });
    const preventBlur = (e: Event): void => {
      const target = e.target as HTMLElement;
      if (target.closest("button")) e.preventDefault();
    };
    $("tourTooltip").addEventListener("pointerdown", preventBlur);
    $("tourTooltip").addEventListener("mousedown", preventBlur);
  }

  /** Показать онбординг после инициализации библиотеки, если это нужно. */
  async maybeShow(): Promise<void> {
    if (await isOnboardingDone()) return;
    const mode = await detectDeviceMode();
    if (mode === "mobile") await this.startTutorial();
    else this.showDesktopBanner();
  }

  /** Сбросить флаг и заново запустить адаптивное обучение. */
  async restartTour(): Promise<void> {
    await resetOnboarding();
    this.hideDesktopBanner();
    this.closeTour(false);
    const mode = await detectDeviceMode();
    if (mode === "mobile") await this.startTutorial();
    else this.showDesktopBanner();
  }

  // ===== Обучение в песочнице =====

  isTutorialActive(): boolean {
    return !!this.tour && this.tour.active;
  }

  async startTutorial(): Promise<void> {
    this.closeTour(false);
    const ok = await this.ctx.store.beginSandbox();
    if (!ok) {
      toast(t("tutorial.saveBlocked"), 3200);
      return;
    }
    this.hideDesktopBanner();
    this.refs = {
      nodeId: null,
      secondId: null,
      pageId: null,
      innerId: null,
      edge: null,
    };
    this.phase = null;
    this.done = false;
    this.termSelected = false;
    this.seeding = false;
    this.syncQueued = false;
    this.tour = new TourController(getTutorialSteps());
    const overlay = $("tourOverlay");
    overlay.classList.add("visible");
    overlay.setAttribute("aria-hidden", "false");
    this.ensurePulse();
    document.getElementById("tutorialBanner")?.classList.add("visible");
    this.bindTourListeners();
    this.ctx.viewport.applyView();
    this.ctx.canvas.render();
    this.enterStep();
  }

  private bindTourListeners(): void {
    this.disposeTourListeners();
    this.disposers.push(this.ctx.store.events.subscribe((ev) => this.onEvent(ev)));

    const win = window;
    const positionOnly = (): void => this.schedulePosition();
    const cameraAware = (): void => {
      if (!this.tour || !this.tour.active) return;
      if (this.phase && CAMERA_PHASES.has(this.phase)) this.schedulePosition(true);
      else this.schedulePosition();
    };
    win.addEventListener("resize", positionOnly);
    win.addEventListener("orientationchange", cameraAware);
    win.addEventListener("scroll", positionOnly, true);
    win.addEventListener("pointermove", positionOnly, { capture: true, passive: true });
    win.addEventListener("transitionend", positionOnly, true);
    this.disposers.push(() => {
      win.removeEventListener("resize", positionOnly);
      win.removeEventListener("orientationchange", cameraAware);
      win.removeEventListener("scroll", positionOnly, true);
      win.removeEventListener("pointermove", positionOnly, true);
      win.removeEventListener("transitionend", positionOnly, true);
    });

    const vv = win.visualViewport;
    if (vv) {
      const onVvResize = (): void => cameraAware();
      const onVvScroll = (): void => positionOnly();
      vv.addEventListener("resize", onVvResize);
      vv.addEventListener("scroll", onVvScroll);
      this.disposers.push(() => {
        vv.removeEventListener("resize", onVvResize);
        vv.removeEventListener("scroll", onVvScroll);
      });
    }

    const onFocusOut = (ev: FocusEvent): void => this.handleFocusOut(ev);
    document.addEventListener("focusout", onFocusOut);
    this.disposers.push(() => document.removeEventListener("focusout", onFocusOut));

    const lockSelector = SELECTION_LOCKED_IDS.map((id) => "#" + id).join(",");
    const onLockedClick = (ev: MouseEvent): void => {
      if (this.tour?.current.id !== "templates" || !this.tour.active) return;
      if (!(ev.target instanceof Element) || !ev.target.closest(lockSelector)) return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
    };
    document.addEventListener("click", onLockedClick, true);
    this.disposers.push(() => document.removeEventListener("click", onLockedClick, true));

    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(() => this.schedulePosition());
      ro.observe($("tourTooltip"));
      this.resizeObserver = ro;
      this.observedElement = null;
      this.disposers.push(() => {
        ro.disconnect();
        if (this.resizeObserver === ro) this.resizeObserver = null;
      });
    }
  }

  private disposeTourListeners(): void {
    for (const dispose of this.disposers.splice(0)) {
      try {
        dispose();
      } catch {
        // ignore
      }
    }
    this.observedElement = null;
  }

  private ensurePulse(): HTMLElement {
    let pulse = document.getElementById("tourPulse");
    if (!pulse) {
      pulse = el<HTMLDivElement>("div");
      pulse.id = "tourPulse";
      $("tourOverlay").appendChild(pulse);
    }
    pulse.classList.remove("visible");
    this.pulseEl = pulse;
    return pulse;
  }

  private handleFocusOut(ev: FocusEvent): void {
    if (!this.tour || !this.tour.active || this.seeding) return;
    if (this.tour.current.id !== "create" || this.phase !== "type") return;
    if (document.visibilityState !== "visible") return;
    const target = ev.target;
    if (!(target instanceof HTMLTextAreaElement)) return;
    const nodeEl = target.closest(".node") as HTMLElement | null;
    if (!nodeEl || nodeEl.dataset.id !== this.refs.nodeId) return;
    if (!this.done) this.markDone("auto");
  }

  private onEvent(ev: AppEvent): void {
    const tour = this.tour;
    if (!tour || !tour.active || this.seeding) return;
    if (ev.type === "viewChanged") {
      this.schedulePosition();
      return;
    }
    if (ev.type === "termSelectionChanged") {
      this.termSelected = ev.text.length > 0;
    } else if (ev.type === "pageVisibilityChanged" && !ev.open) {
      this.termSelected = false;
    }

    if (ev.type === "nodeCreated" && tour.current.id === "create") {
      const g = this.ctx.store.currentGraph();
      if (!this.refs.nodeId || !g.nodes[this.refs.nodeId]) this.refs.nodeId = ev.nodeId;
    }
    if (
      ev.type === "nodeCreated" &&
      tour.current.id === "back" &&
      this.ctx.store.path.length > 0
    ) {
      const book = this.ctx.store.currentBook();
      if (
        !this.refs.innerId ||
        !findNodeInBook(book, this.refs.innerId)
      ) {
        this.refs.innerId = ev.nodeId;
      }
    }
    if (ev.type === "edgeCreated" && tour.current.id === "link") {
      this.refs.edge = { from: ev.edge.from, to: ev.edge.to };
      this.scheduleOpenEdgeMenu();
    }

    if (ev.type === "historyRestored" || ev.type === "nodesDeleted") {
      const reentered = this.recoverStructure();
      if (reentered) {
        this.scheduleSync();
        return;
      }
    }

    const completion = completionFor(tour.current.id, ev, this.refs);
    if (completion === "ready") this.markDone("ready");
    else if (completion === "auto") this.markDone("auto");
    this.scheduleSync();
  }

  private recoverStructure(): boolean {
    const tour = this.tour;
    if (!tour || !tour.active) return false;
    const step = tour.current.id;
    const g = this.ctx.store.currentGraph();

    if (step === "create") {
      if (this.refs.nodeId && !g.nodes[this.refs.nodeId]) {
        this.refs.nodeId = null;
        this.done = false;
        this.clearAdvanceTimer();
      }
      return false;
    }
    if (step === "link") {
      if (this.refs.edge && !this.findRefEdge(g)) {
        this.refs.edge = null;
        this.done = false;
        this.clearAdvanceTimer();
      }
      const missing =
        (!!this.refs.nodeId && !g.nodes[this.refs.nodeId]) ||
        (!!this.refs.secondId && !g.nodes[this.refs.secondId]);
      if (missing && !this.done) {
        this.enterStep();
        return true;
      }
      return false;
    }
    if (step === "back") {
      const book = this.ctx.store.currentBook();
      if (this.refs.innerId && !findNodeInBook(book, this.refs.innerId)) {
        this.refs.innerId = null;
        this.done = false;
        this.clearAdvanceTimer();
      }
      if (this.done) return false;
      const intact = !!this.refs.nodeId && !!findNodeInBook(book, this.refs.nodeId);
      if (!intact) {
        this.enterStep();
        return true;
      }
      return false;
    }
    if (this.done) return false;

    let intact = true;
    if (step === "nesting") {
      intact = !!this.refs.nodeId && !!g.nodes[this.refs.nodeId];
    } else if (step === "templates") {
      intact = !!this.refs.nodeId && !!g.nodes[this.refs.nodeId];
    } else if (step === "terms") {
      const nodeOk = !!this.refs.nodeId && !!g.nodes[this.refs.nodeId];
      const pageNode = this.refs.pageId ? g.nodes[this.refs.pageId] : null;
      const pageOk = !!pageNode;
      intact = nodeOk && pageOk;
    }
    if (!intact) {
      this.enterStep();
      return true;
    }
    return false;
  }

  private scheduleSync(): void {
    if (this.syncQueued) return;
    this.syncQueued = true;
    const run = (): void => {
      this.syncQueued = false;
      if (!this.tour || !this.tour.active) return;
      this.sync();
    };
    if (typeof queueMicrotask === "function") queueMicrotask(run);
    else void Promise.resolve().then(run);
  }

  private sync(force = false): void {
    const tour = this.tour;
    if (!tour || !tour.active) return;
    const stepId = tour.current.id;
    const s = this.snapshot();
    const nextPhase = this.done && this.phase ? this.phase : phaseFor(stepId, s);
    const changed = this.phase !== nextPhase;
    if (changed || force) {
      this.phase = nextPhase;
      this.renderPanel();
      this.positionNow(changed && CAMERA_PHASES.has(nextPhase));
    } else {
      this.schedulePosition();
    }
  }

  private snapshot(): QuestSnapshot {
    const store = this.ctx.store;
    const g = store.currentGraph();
    const nodeExists = !!this.refs.nodeId && !!g.nodes[this.refs.nodeId];
    const edgeExists = !!this.refs.edge && !!this.findRefEdge(g);
    const book = store.currentBook();
    const innerRef = this.refs.innerId ? findNodeInBook(book, this.refs.innerId) : null;
    const innerExists = !!innerRef;
    const innerReady =
      innerExists &&
      innerRef!.node.text.trim().length > 0 &&
      !!resolveIcon(innerRef!.node.icon);
    return {
      nodeExists,
      edgeExists,
      selectMode: store.isSelectMode,
      selectedCount: store.selectedNodes.size,
      pageReady: !!this.refs.pageId && g.nodes[this.refs.pageId]?.type === "page",
      pageOpen: this.ctx.page.isVisible(),
      termSelected: this.ctx.page.isVisible() && this.termSelected,
      modalOpen: this.ctx.modals.isOpen(),
      depth: store.path.length,
      innerExists,
      innerReady,
      searchOpen: !!document.getElementById("searchInput"),
    };
  }

  private markDone(mode: "ready" | "auto"): void {
    const tour = this.tour;
    if (!tour || !tour.active || !this.phase || this.done) return;
    this.done = true;
    const btn = document.querySelector('#tourTooltip [data-tour-act="next"]') as HTMLElement | null;
    if (btn) btn.hidden = false;
    if (mode === "auto") {
      const index = tour.index;
      const ms = AUTO_ADVANCE_MS[tour.current.id];
      this.clearAdvanceTimer();
      this.advanceTimer = window.setTimeout(() => {
        this.advanceTimer = null;
        this.advance(index);
      }, ms);
    }
  }

  private advance(fromIndex: number): void {
    const tour = this.tour;
    if (!tour || !tour.active || tour.index !== fromIndex) return;
    this.clearAdvanceTimer();
    if (tour.isLast) {
      this.finishTutorial();
      return;
    }
    this.leaveStep();
    tour.next();
    this.enterStep();
  }

  private enterStep(): void {
    const tour = this.tour;
    if (!tour || !tour.active) return;
    this.done = false;
    this.termSelected = false;
    this.clearAdvanceTimer();
    this.clearEdgeMenuTimer();
    this.phase = null;
    this.seeding = true;
    try {
      const step = tour.current.id;
      document.body.classList.toggle("tour-lock-tools", step === "templates");
      switch (step) {
        case "welcome":
          this.ensureRoot();
          this.ctx.canvas.render();
          break;
        case "create":
          this.ensureRoot();
          break;
        case "nesting":
          this.ensureRoot();
          this.ensureNode();
          break;
        case "back":
          if (this.ctx.store.path.length === 0) {
            const nodeId = this.ensureNode();
            this.ctx.canvas.enterNode(nodeId);
          }
          if (this.ctx.store.isSelectMode) this.ctx.canvas.setSelectMode(false);
          break;
        case "link":
          this.ensureRoot();
          this.ensureNode();
          this.ensureSecond();
          break;
        case "templates":
          this.ensureRoot();
          this.ensureNode();
          this.ctx.canvas.setSelectMode(false);
          break;
        case "terms":
          this.ensureRoot();
          this.ensureNode();
          this.ctx.canvas.setSelectMode(false);
          {
            const id = this.ensurePageCandidate();
            this.ctx.canvas.render();
            this.ctx.canvas.selectNode(id); // показывает #blockTools с 📄
          }
          break;
        case "compare":
          this.ensureRoot();
          this.ctx.canvas.render();
          break;
      }
    } finally {
      this.seeding = false;
    }
    this.sync(true);
  }

  private leaveStep(): void {
    const tour = this.tour;
    if (!tour) return;
    this.clearAdvanceTimer();
    this.clearEdgeMenuTimer();
    this.seeding = true;
    try {
      const step = tour.current.id;
      if (step === "create") {
        const elNode = this.refs.nodeId ? this.ctx.canvas.elMap[this.refs.nodeId] : null;
        const ta = elNode?.querySelector("textarea") as HTMLTextAreaElement | null;
        if (ta) ta.blur();
      } else if (step === "link") {
        this.ctx.canvas.deselectEdge();
      } else if (step === "back") {
        if (this.ctx.modals.isOpen()) this.ctx.modals.closeModal();
        $("iconPicker").classList.remove("visible");
      } else if (step === "templates") {
        if (this.ctx.modals.isOpen()) this.ctx.modals.closeModal();
        this.ctx.canvas.setSelectMode(false);
      } else if (step === "terms") {
        if (this.ctx.modals.isOpen()) this.ctx.modals.closeModal();
        this.ctx.page.closePageMode();
      }
    } finally {
      this.seeding = false;
    }
  }

  private ensureRoot(): void {
    if (this.ctx.modals.isOpen()) this.ctx.modals.closeModal();
    if (this.ctx.page.isVisible()) this.ctx.page.closePageMode();
    if (this.ctx.store.path.length > 0) this.ctx.canvas.navigateTo([]);
  }

  private ensureNode(): string {
    const store = this.ctx.store;
    const g = store.currentGraph();
    if (this.refs.nodeId) {
      const existing = g.nodes[this.refs.nodeId];
      if (existing && existing.type !== "page") return this.refs.nodeId;
    }
    const created = store.createNode(140, 160);
    created.text = t("tour.scene.first");
    this.refs.nodeId = created.id;
    this.ctx.canvas.render();
    return created.id;
  }

  private ensureSecond(): string {
    const store = this.ctx.store;
    this.ctx.canvas.setSelectMode(false);
    const g = store.currentGraph();
    const firstId = this.refs.nodeId ?? this.ensureNode();
    const first = g.nodes[firstId];
    if (this.refs.secondId) {
      const second = g.nodes[this.refs.secondId];
      const hasEdge =
        !!second &&
        !!first &&
        g.edges.some(
          (e) =>
            (e.from === firstId && e.to === second.id) ||
            (e.from === second.id && e.to === firstId),
        );
      if (second && second.type !== "page" && first && !hasEdge) {
        this.refs.edge = null;
        this.ctx.canvas.render();
        return second.id;
      }
    }
    const w = first?.w || NODE_W;
    const h = first?.h || 90;
    const free = this.freeRectForPrep();
    let x = 140;
    let y = 160;
    if (first) {
      if (free.width < free.height * 1.2) {
        x = first.x;
        y = first.y + h + 100;
      } else {
        x = first.x + w + 120;
        y = first.y;
      }
    }
    const created = store.createNode(x, y);
    created.text = t("tour.scene.second");
    this.refs.secondId = created.id;
    this.refs.edge = null;
    this.ctx.canvas.render();
    return created.id;
  }

  private ensurePageCandidate(): string {
    const store = this.ctx.store;
    const g = store.currentGraph();
    if (this.refs.pageId) {
      const existing = g.nodes[this.refs.pageId];
      if (existing) return existing.id;
    }
    let minX = Infinity;
    let maxBottom = -Infinity;
    for (const id of Object.keys(g.nodes)) {
      const n = g.nodes[id];
      if (n.x < minX) minX = n.x;
      const bottom = n.y + (n.h || 90);
      if (bottom > maxBottom) maxBottom = bottom;
    }
    const x = Number.isFinite(minX) ? minX : 140;
    const y = Number.isFinite(maxBottom) ? maxBottom + 60 : 160;
    const created = store.createNode(x, y);
    created.pageTitle = t("tour.scene.noteTitle");
    created.text = t("tour.scene.noteText");
    store.recordHistory();
    this.refs.pageId = created.id;
    this.ctx.canvas.render();
    return created.id;
  }

  private scheduleOpenEdgeMenu(): void {
    this.clearEdgeMenuTimer();
    this.edgeMenuTimer = window.setTimeout(() => {
      this.edgeMenuTimer = null;
      this.openEdgeMenu();
    }, 60);
  }

  private openEdgeMenu(): void {
    const tour = this.tour;
    if (!tour || !tour.active || this.seeding) return;
    if (tour.current.id !== "link") return;
    const edge = this.findRefEdge();
    if (!edge) return;
    const g = this.ctx.store.currentGraph();
    if (!g.nodes[edge.from] || !g.nodes[edge.to]) return;
    const free = this.lastFree ?? this.cameraFreeRect();
    const cx = free.left + free.width / 2;
    const cy = free.top + free.height;
    this.ctx.canvas.selectEdge(edge, cx, cy);
    const popup = $("edgePopup");
    if (popup.classList.contains("bottom-sheet")) {
      const input = this.measureInput(false, this.ctx.page.isVisible());
      const res = resolvePanel(null, input);
      this.focusCamera("link", freeRect(res.dock, res.panel, input));
    }
    this.schedulePosition();
  }

  private clearAdvanceTimer(): void {
    if (this.advanceTimer !== null) {
      window.clearTimeout(this.advanceTimer);
      this.advanceTimer = null;
    }
  }

  private clearEdgeMenuTimer(): void {
    if (this.edgeMenuTimer !== null) {
      window.clearTimeout(this.edgeMenuTimer);
      this.edgeMenuTimer = null;
    }
  }

  private closeTour(markDone: boolean): void {
    const wasActive = (!!this.tour && this.tour.active) || this.ctx.store.isSandbox;

    this.clearAdvanceTimer();
    this.clearEdgeMenuTimer();
    this.cancelPositionFrame();
    this.disposeTourListeners();
    if (this.tour) this.tour.skip();
    this.tour = null;
    this.phase = null;
    this.done = false;
    this.seeding = false;
    this.syncQueued = false;
    this.termSelected = false;
    this.pendingCameraMove = false;
    this.lastFree = null;

    const overlay = $("tourOverlay");
    overlay.classList.remove("visible", "dim");
    overlay.setAttribute("aria-hidden", "true");
    document.body.classList.remove("tour-lock-tools");
    const spotlight = $("tourSpotlight");
    spotlight.classList.remove("visible");
    spotlight.style.left = "";
    spotlight.style.top = "";
    spotlight.style.width = "";
    spotlight.style.height = "";
    const pulse = document.getElementById("tourPulse");
    if (pulse) {
      pulse.classList.remove("visible");
      pulse.style.left = "";
      pulse.style.top = "";
      pulse.style.width = "";
      pulse.style.height = "";
    }
    this.pulseEl = null;
    document.getElementById("tutorialBanner")?.classList.remove("visible");
    const tooltip = $("tourTooltip");
    tooltip.innerHTML = "";
    tooltip.classList.remove("centered", "compact", "compare");
    tooltip.style.left = "";
    tooltip.style.top = "";

    if (wasActive) {
      if (this.ctx.modals.isOpen()) this.ctx.modals.closeModal();
      this.ctx.page.closePageMode();
      this.ctx.page.resetTransient();
      this.ctx.canvas.setSelectMode(false);
      this.ctx.canvas.deselectEdge();
      document.body.classList.remove("tour-modal", "tour-page", "tour-typing");
      document.documentElement.style.removeProperty("--tour-dock-h");
      document.documentElement.style.removeProperty("--tour-page-reserve");
    }

    if (this.ctx.store.isSandbox) {
      this.ctx.store.endSandbox();
      this.ctx.viewport.applyView();
      this.ctx.canvas.render();
      this.ctx.panels.updatePinnedUI();
      this.ctx.panels.updatePasteBtn();
      this.ctx.panels.updateEmojiFilterPill();
    }
    if (markDone) void setOnboardingDone(true);
  }

  private cancelPositionFrame(): void {
    if (this.positionRaf !== null) {
      if (typeof window.cancelAnimationFrame === "function") {
        window.cancelAnimationFrame(this.positionRaf);
      }
      this.positionRaf = null;
    }
    if (this.positionTimer !== null) {
      window.clearTimeout(this.positionTimer);
      this.positionTimer = null;
    }
    this.positionQueued = false;
    this.pendingCameraMove = false;
  }

  private isCoarse(): boolean {
    try {
      return (
        typeof window.matchMedia === "function" &&
        window.matchMedia("(pointer: coarse)").matches
      );
    } catch {
      return false;
    }
  }

  private panelCopy(phase: TutorialPhase): { title: string; text: string } {
    const coarse = this.isCoarse();
    switch (phase) {
      case "welcome":
        return { title: t("tour.welcome.title"), text: t("tour.welcome.text") };
      case "create":
        return {
          title: t("tour.create.title"),
          text: coarse ? t("tour.create.textTouch") : t("tour.create.textMouse"),
        };
      case "type":
        return { title: t("tour.type.title"), text: t("tour.type.text") };
      case "enter":
        return { title: t("tour.enter.title"), text: t("tour.enter.text") };
      case "inner-create":
        return {
          title: t("tour.innerCreate.title"),
          text: coarse ? t("tour.innerCreate.textTouch") : t("tour.innerCreate.textMouse"),
        };
      case "inner-mark":
        return { title: t("tour.innerMark.title"), text: t("tour.innerMark.text") };
      case "back":
        return { title: t("tour.back.title"), text: t("tour.back.text") };
      case "search-open":
        return { title: t("tour.searchOpen.title"), text: t("tour.searchOpen.text") };
      case "search-find":
        return { title: t("tour.searchFind.title"), text: t("tour.searchFind.text") };
      case "link":
        return { title: t("tour.link.title"), text: t("tour.link.text") };
      case "color":
        return { title: t("tour.color.title"), text: t("tour.color.text") };
      case "select-mode":
        return {
          title: t("tour.selectMode.title"),
          text: coarse ? t("tour.selectMode.textTouch") : t("tour.selectMode.textMouse"),
        };
      case "select-nodes":
        return { title: t("tour.selectNodes.title"), text: t("tour.selectNodes.text") };
      case "save-template":
        return {
          title: t("tour.saveTemplate.title"),
          text: t("tour.saveTemplate.text"),
        };
      case "convert-page":
        return { title: t("tour.convertPage.title"), text: t("tour.convertPage.text") };
      case "open-page":
        return { title: t("tour.openPage.title"), text: t("tour.openPage.text") };
      case "select-word":
        return {
          title: t("tour.selectWord.title"),
          text: coarse ? t("tour.selectWord.textTouch") : t("tour.selectWord.textMouse"),
        };
      case "link-word":
        return { title: t("tour.linkWord.title"), text: t("tour.linkWord.text") };
      case "pick-target":
        return { title: t("tour.pickTarget.title"), text: t("tour.pickTarget.text") };
      case "compare":
        return { title: t("tour.compare.title"), text: t("tour.compare.text") };
    }
  }

  private renderPanel(): void {
    const tour = this.tour;
    if (!tour || !tour.active) return;
    const phase = this.phase;
    if (!phase) return;
    const tooltip = $("tourTooltip");
    const stepId = tour.current.id;
    const copy = this.panelCopy(phase);
    const isCompare = stepId === "compare";
    let indicator = t("tour.stepIndicator", { current: tour.stepNumber, total: tour.total });
    const subStep = this.subStepFor(stepId, phase);
    if (subStep !== null) {
      indicator += " · " + t("tour.subStep", { sub: subStep });
    }
    let html =
      '<div class="tour-head">' +
      '<div class="tour-step-indicator">' +
      escapeHtml(indicator) +
      "</div>" +
      (isCompare ? "" : langSwitchHtml(true, "tour-lang")) +
      "</div>" +
      '<h3 id="tourTooltipTitle">' +
      escapeHtml(copy.title) +
      "</h3>" +
      '<p class="tour-text" aria-live="polite">' +
      escapeHtml(copy.text) +
      "</p>";

    if (isCompare) {
      const freeKeys = [
        "tour.free.graphs",
        "tour.free.edges",
        "tour.free.editor",
        "tour.free.templates",
        "tour.free.search",
        "tour.free.history",
        "tour.free.local",
        "tour.free.json",
        "tour.free.backups",
      ] as const;
      html +=
        '<div class="tour-compare">' +
        '<section class="free"><h4>' +
        escapeHtml(t("tour.free.title")) +
        "</h4><ul>" +
        freeKeys.map((key) => "<li>" + escapeHtml(t(key)) + "</li>").join("") +
        "</ul></section>" +
        '<section class="pro"><h4>' +
        escapeHtml(t("tour.pro.title")) +
        "</h4><ul>" +
        "<li>" +
        escapeHtml(t("tour.pro.export")) +
        "</li>" +
        "<li>" +
        escapeHtml(t("tour.pro.themes")) +
        "</li>" +
        "<li>" +
        escapeHtml(t("tour.pro.tts")) +
        "</li>" +
        "<li>" +
        escapeHtml(t("tour.pro.stats")) +
        "</li>" +
        "<li>" +
        escapeHtml(t("tour.pro.wiki")) +
        "</li>" +
        "<li>" +
        escapeHtml(t("tour.pro.replace")) +
        "</li>" +
        "<li>" +
        escapeHtml(t("tour.pro.versions")) +
        "</li>" +
        "</ul></section>" +
        "</div>" +
        '<p class="tour-note">' +
        escapeHtml(t("tour.pro.note")) +
        "</p>";
    }

    html += '<div class="tour-actions">';
    if (stepId === "welcome") {
      html +=
        '<button type="button" class="tour-btn primary" data-tour-act="next">' +
        escapeHtml(t("tour.try")) +
        "</button>" +
        '<button type="button" class="tour-link" data-tour-act="finish">' +
        escapeHtml(t("tour.finish")) +
        "</button>";
    } else if (stepId === "compare") {
      html +=
        '<button type="button" class="tour-btn primary" data-tour-act="finish">' +
        escapeHtml(t("tour.startWork")) +
        "</button>";
    } else {
      html +=
        '<button type="button" class="tour-btn primary" data-tour-act="next"' +
        (this.done ? "" : " hidden") +
        ">" +
        escapeHtml(t("tour.done")) +
        "</button>" +
        '<button type="button" class="tour-btn" data-tour-act="skip-step">' +
        escapeHtml(t("tour.skipStep")) +
        "</button>" +
        '<button type="button" class="tour-link" data-tour-act="finish">' +
        escapeHtml(t("tour.finish")) +
        "</button>";
    }
    html += "</div>";
    tooltip.classList.toggle("compare", isCompare);
    tooltip.innerHTML = html;
  }

  private subStepFor(stepId: TutorialStepId, phase: TutorialPhase): string | null {
    if (stepId === "terms" && phase === "convert-page") {
      return String(this.tour ? this.tour.stepNumber : 7) + ".1";
    }
    if (stepId !== "back") return null;
    const base = this.tour ? this.tour.stepNumber : 4;
    if (phase === "inner-create" || phase === "enter") return base + ".1";
    if (phase === "inner-mark") return base + ".2";
    if (phase === "back") return base + ".3";
    if (phase === "search-open") return base + ".4";
    if (phase === "search-find") return base + ".5";
    return null;
  }

  private measureInput(modalOpen: boolean, pageOpen: boolean): LayoutInput {
    const viz = this.vizRect();
    const tooltip = $("tourTooltip");
    const isCompare = tooltip.classList.contains("compare");
    const rect = tooltip.getBoundingClientRect();
    let panelW = tooltip.offsetWidth || rect.width;
    let panelH = tooltip.offsetHeight || rect.height;
    if (!panelW) panelW = isCompare ? Math.min(720, viz.width - 24) : Math.min(340, viz.width - 24);
    if (!panelH) panelH = tooltip.classList.contains("compact") ? 96 : isCompare ? 360 : 170;
    return {
      viz,
      topInset: this.measureTopInset(pageOpen),
      bottomInset: this.measureBottomInset(viz, pageOpen, modalOpen),
      panelW: Math.max(1, panelW),
      panelH: Math.max(1, panelH),
    };
  }

  private vizRect(): ScreenRect {
    const vv = window.visualViewport;
    if (vv && vv.width > 0 && vv.height > 0) {
      return {
        left: vv.offsetLeft || 0,
        top: vv.offsetTop || 0,
        width: vv.width,
        height: vv.height,
      };
    }
    return { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
  }

  private measureTopInset(pageOpen: boolean): number {
    let top = 0;
    const elements: Array<Element | null> = [
      document.getElementById("tutorialBanner"),
      pageOpen ? document.getElementById("pageTop") : document.getElementById("bar"),
    ];
    for (const item of elements) {
      if (!item) continue;
      const r = item.getBoundingClientRect();
      if (r.height > 0 && r.bottom > top) top = r.bottom;
    }
    return top;
  }

  private measureBottomInset(viz: ScreenRect, pageOpen: boolean, modalOpen: boolean): number {
    const vizBottom = viz.top + viz.height;
    if (pageOpen || modalOpen) return vizBottom;
    let bottom = vizBottom;
    const ids = ["blockTools", "multiTools"];
    for (const id of ids) {
      const node = document.getElementById(id);
      if (!node || !node.classList.contains("visible")) continue;
      const r = node.getBoundingClientRect();
      if (r.height > 0 && r.top < bottom) bottom = r.top;
    }
    const popup = document.getElementById("edgePopup");
    if (popup && popup.classList.contains("visible") && popup.classList.contains("bottom-sheet")) {
      const r = popup.getBoundingClientRect();
      if (r.height > 0 && r.top < bottom) bottom = r.top;
    }
    return bottom;
  }

  private positionNow(moveCamera = false): void {
    const tour = this.tour;
    if (!tour || !tour.active) return;
    const phase = this.phase;
    if (!phase) return;
    const overlay = $("tourOverlay");
    if (!overlay.classList.contains("visible")) return;

    const tooltip = $("tourTooltip");
    const modalOpen = this.ctx.modals.isOpen();
    const pageOpen = this.ctx.page.isVisible();
    const cameraPhase = CAMERA_PHASES.has(phase);

    document.body.classList.toggle("tour-modal", modalOpen);
    document.body.classList.toggle("tour-page", pageOpen);
    document.body.classList.toggle("tour-typing", phase === "type" && this.isCoarse());

    const forcedCompact = modalOpen || pageOpen;
    tooltip.classList.toggle("compact", forcedCompact);

    let input = this.measureInput(modalOpen, pageOpen);
    let result: { dock: Dock; panel: ScreenRect; overlaps: boolean } = {
      dock: "top",
      panel: placePanel("top", input),
      overlaps: false,
    };

    const computeInitial = (): void => {
      if (modalOpen) {
        result = { dock: "bottom", panel: placePanel("bottom", input), overlaps: false };
        return;
      }
      if (pageOpen) {
        result = { dock: "top", panel: placePanel("top", input), overlaps: false };
        return;
      }
      if (phase === "create") {
        const provisional = resolvePanel(null, input);
        const provisionalFree = freeRect(provisional.dock, provisional.panel, input);
        const createdHole = this.targetsFor(phase, provisionalFree).hole;
        result = resolvePanel(createdHole, input);
        return;
      }
      if (cameraPhase) {
        result = resolvePanel(null, input);
        return;
      }
      const hole = this.targetsFor(phase, null).hole;
      result = resolvePanel(hole, input);
    };

    computeInitial();
    let free = freeRect(result.dock, result.panel, input);
    if (!forcedCompact && (result.overlaps || free.height < 120)) {
      tooltip.classList.add("compact");
      input = this.measureInput(modalOpen, pageOpen);
      computeInitial();
      free = freeRect(result.dock, result.panel, input);
    }
    this.lastFree = free;

    tooltip.classList.remove("centered");
    tooltip.style.left = Math.round(result.panel.left) + "px";
    tooltip.style.top = Math.round(result.panel.top) + "px";

    if (modalOpen) {
      document.documentElement.style.setProperty(
        "--tour-dock-h",
        Math.round(result.panel.height + 16) + "px",
      );
    } else {
      document.documentElement.style.removeProperty("--tour-dock-h");
    }
    if (pageOpen && !modalOpen) {
      const pageTop = document.getElementById("pageTop");
      const topRect = pageTop ? pageTop.getBoundingClientRect() : null;
      const pageTopBottom = topRect && topRect.height > 0 ? topRect.bottom : 0;
      const reserve = Math.max(0, result.panel.top + result.panel.height - pageTopBottom + 8);
      document.documentElement.style.setProperty("--tour-page-reserve", Math.round(reserve) + "px");
    } else {
      document.documentElement.style.removeProperty("--tour-page-reserve");
    }

    if (cameraPhase && !modalOpen && !pageOpen && moveCamera) {
      this.focusCamera(phase, free);
    }

    const targets = modalOpen ? { hole: null, pulse: null } : this.targetsFor(phase, free);
    this.applySpotlight(targets.hole, targets.pulse, phase, modalOpen);
    this.observeTarget(this.targetElementFor(phase));
  }

  private applySpotlight(
    hole: ScreenRect | null,
    pulse: ScreenRect | null,
    phase: TutorialPhase,
    modalOpen: boolean,
  ): void {
    const overlay = $("tourOverlay");
    const spotlight = $("tourSpotlight");
    const pulseEl = this.pulseEl;
    if (modalOpen) {
      spotlight.classList.remove("visible");
      spotlight.style.left = "";
      spotlight.style.top = "";
      spotlight.style.width = "";
      spotlight.style.height = "";
      if (pulseEl) {
        pulseEl.classList.remove("visible");
        pulseEl.style.left = "";
        pulseEl.style.top = "";
        pulseEl.style.width = "";
        pulseEl.style.height = "";
      }
      overlay.classList.remove("dim");
      return;
    }
    if (hole && hole.width > 0 && hole.height > 0) {
      overlay.classList.remove("dim");
      spotlight.classList.add("visible");
      spotlight.style.left = Math.round(hole.left) + "px";
      spotlight.style.top = Math.round(hole.top) + "px";
      spotlight.style.width = Math.round(hole.width) + "px";
      spotlight.style.height = Math.round(hole.height) + "px";
    } else {
      spotlight.classList.remove("visible");
      spotlight.style.left = "";
      spotlight.style.top = "";
      spotlight.style.width = "";
      spotlight.style.height = "";
      overlay.classList.toggle("dim", phase === "welcome" || phase === "compare");
    }
    if (pulseEl && pulse && pulse.width > 0 && pulse.height > 0) {
      pulseEl.classList.add("visible");
      pulseEl.style.left = Math.round(pulse.left) + "px";
      pulseEl.style.top = Math.round(pulse.top) + "px";
      pulseEl.style.width = Math.round(pulse.width) + "px";
      pulseEl.style.height = Math.round(pulse.height) + "px";
    } else if (pulseEl) {
      pulseEl.classList.remove("visible");
      pulseEl.style.left = "";
      pulseEl.style.top = "";
      pulseEl.style.width = "";
      pulseEl.style.height = "";
    }
  }

  private focusCamera(phase: TutorialPhase, free?: ScreenRect): void {
    const world = this.cameraWorldFor(phase);
    if (!world) return;
    const targetFree = free ?? this.cameraFreeRect();
    this.ctx.viewport.focusRectIn(world, targetFree);
  }

  private cameraFreeRect(): ScreenRect {
    const modalOpen = this.ctx.modals.isOpen();
    const pageOpen = this.ctx.page.isVisible();
    const input = this.measureInput(modalOpen, pageOpen);
    const res = resolvePanel(null, input);
    return freeRect(res.dock, res.panel, input);
  }

  private cameraWorldFor(phase: TutorialPhase): WorldRect | null {
    const g = this.ctx.store.currentGraph();
    const nodeRect = (id: string | null): ScreenRect | null => {
      if (!id) return null;
      const n = g.nodes[id];
      if (!n) return null;
      const w = n.w || NODE_W;
      const h = n.h || 90;
      return { left: n.x - 20, top: n.y - 20, width: w + 40, height: h + 40 };
    };
    let rects: ScreenRect[] = [];
    if (phase === "type" || phase === "enter") {
      const r = nodeRect(this.refs.nodeId);
      if (r) rects = [r];
    } else if (phase === "inner-mark") {
      const r = nodeRect(this.refs.innerId);
      if (r) rects = [r];
    } else if (phase === "link" || phase === "select-nodes") {
      const a = nodeRect(this.refs.nodeId);
      const b = nodeRect(this.refs.secondId);
      if (a) rects.push(a);
      if (b) rects.push(b);
    } else if (phase === "open-page" || phase === "convert-page") {
      const r = nodeRect(this.refs.pageId);
      if (r) rects = [r];
    }
    const union = unionRects(rects);
    if (!union) return null;
    return { x: union.left, y: union.top, w: union.width, h: union.height };
  }

  private freeRectForPrep(): ScreenRect {
    const modalOpen = this.ctx.modals.isOpen();
    const pageOpen = this.ctx.page.isVisible();
    const input = this.measureInput(modalOpen, pageOpen);
    const res = resolvePanel(null, input);
    return freeRect(res.dock, res.panel, input);
  }

  private targetsFor(
    phase: TutorialPhase,
    free?: ScreenRect | null,
  ): { hole: ScreenRect | null; pulse: ScreenRect | null } {
    const freeZone = free ?? this.lastFree ?? this.cameraFreeRect();
    switch (phase) {
      case "welcome":
      case "compare":
        return { hole: null, pulse: null };
      case "create":
      case "inner-create": {
        const fab = this.rectOf(document.getElementById("fab"), 6);
        if (this.isCoarse()) {
          return { hole: fab ?? this.virtualCreateRect(freeZone), pulse: fab };
        }
        return { hole: this.virtualCreateRect(freeZone), pulse: fab };
      }
      case "type":
        return { hole: this.nodeScreenRect(this.refs.nodeId, 20), pulse: null };
      case "enter": {
        const hole =
          this.nodeChildRect(this.refs.nodeId, ".badge", 6) ??
          this.nodeScreenRect(this.refs.nodeId, 20);
        return { hole, pulse: null };
      }
      case "inner-mark": {
        const picker = document.getElementById("iconPicker");
        const pulse = this.rectOf(document.getElementById("btnIcon"), 6);
        if (picker && picker.classList.contains("visible")) {
          return { hole: this.rectOf(picker, 6), pulse };
        }
        return { hole: this.nodeScreenRect(this.refs.innerId, 20), pulse };
      }
      case "back": {
        const crumbs = document.getElementById("crumbs");
        const parent = document.querySelector('[data-tour="crumb-parent"]') as HTMLElement | null;
        if (crumbs && parent) {
          try {
            crumbs.scrollLeft = Math.max(0, parent.offsetLeft - 8);
          } catch {
            // ignore
          }
        }
        const parentRect = this.rectOf(parent, 6);
        const crumbsRect = this.rectOf(crumbs, 0);
        if (parentRect && crumbsRect) {
          const clipped = intersectScreenRect(parentRect, crumbsRect);
          if (clipped) return { hole: clipped, pulse: null };
        }
        return { hole: parentRect ?? crumbsRect, pulse: null };
      }
      case "search-open":
        return { hole: this.rectOf(document.getElementById("btnSearch"), 6), pulse: null };
      case "search-find":
        return { hole: null, pulse: null };
      case "link": {
        const rects: ScreenRect[] = [];
        const a = this.nodeScreenRect(this.refs.nodeId, 20);
        const b = this.nodeScreenRect(this.refs.secondId, 20);
        if (a) rects.push(a);
        if (b) rects.push(b);
        const hole = unionRects(rects);
        const pulse = this.nodeChildRect(this.refs.nodeId, ".port", 6);
        return { hole, pulse };
      }
      case "color": {
        const popup = document.getElementById("edgePopup");
        if (popup && popup.classList.contains("visible")) {
          return { hole: this.rectOf(popup, 6), pulse: null };
        }
        const edge = this.findRefEdge();
        const hit = edge ? this.ctx.canvas.edgeEls.get(edge)?.hit ?? null : null;
        let hole = this.rectOf(hit, 10);
        if (!hole) {
          const rects: ScreenRect[] = [];
          const a = this.nodeScreenRect(this.refs.nodeId, 0);
          const b = this.nodeScreenRect(this.refs.secondId, 0);
          if (a) rects.push(a);
          if (b) rects.push(b);
          hole = unionRects(rects);
        }
        return { hole, pulse: null };
      }
      case "select-mode":
        return { hole: this.rectOf(document.getElementById("btnSelectMode"), 6), pulse: null };
      case "select-nodes": {
        const rects: ScreenRect[] = [];
        const a = this.nodeScreenRect(this.refs.nodeId, 20);
        const b = this.nodeScreenRect(this.refs.secondId, 20);
        if (a) rects.push(a);
        if (b) rects.push(b);
        return { hole: unionRects(rects), pulse: null };
      }
      case "save-template": {
        const hole = this.rectOf(document.getElementById("btnMultiTemplate"), 6);
        const snippets = document.getElementById("btnSnippets");
        let pulse = this.rectOf(snippets, 6);
        if (!pulse) pulse = null;
        return { hole, pulse };
      }
      case "convert-page": {
        const btn = this.rectOf(document.getElementById("btnPageToggle"), 6);
        // Панель скрыта (снято выделение) → подсветить сам блок.
        return btn
          ? { hole: btn, pulse: btn }
          : { hole: this.nodeScreenRect(this.refs.pageId, 20), pulse: null };
      }
      case "open-page":
        return {
          hole: this.nodeScreenRect(this.refs.pageId, 20),
          pulse: this.nodeChildRect(this.refs.pageId, ".badge", 6),
        };
      case "select-word": {
        const editor = this.rectOf(document.getElementById("pageEditor"), 0);
        const wrap = this.rectOf(document.getElementById("pageScrollWrap"), 0);
        if (editor && wrap) {
          const clipped = intersectScreenRect(editor, wrap);
          return { hole: clipped ? expandScreenRect(clipped, 4) : null, pulse: null };
        }
        return { hole: editor ? expandScreenRect(editor, 4) : null, pulse: null };
      }
      case "link-word":
        return {
          hole: this.rectOf(document.getElementById("pageLinkSelectionBtn"), 6),
          pulse: null,
        };
      case "pick-target":
        return { hole: null, pulse: null };
    }
  }

  private targetElementFor(phase: TutorialPhase): Element | null {
    const nodeEl = (id: string | null): Element | null => {
      if (!id) return null;
      return (
        this.ctx.canvas.elMap[id] ??
        (document.querySelector('.node[data-id="' + id + '"]') as HTMLElement | null)
      );
    };
    switch (phase) {
      case "create":
      case "inner-create":
        return document.getElementById("fab");
      case "type":
        return nodeEl(this.refs.nodeId);
      case "enter": {
        const base = nodeEl(this.refs.nodeId);
        return base?.querySelector(".badge") ?? base;
      }
      case "inner-mark": {
        const picker = document.getElementById("iconPicker");
        if (picker && picker.classList.contains("visible")) return picker;
        return nodeEl(this.refs.innerId);
      }
      case "back":
        return document.querySelector('[data-tour="crumb-parent"]');
      case "search-open":
        return document.getElementById("btnSearch");
      case "search-find":
        return document.getElementById("searchInput");
      case "link":
        return nodeEl(this.refs.nodeId);
      case "color": {
        const popup = document.getElementById("edgePopup");
        if (popup && popup.classList.contains("visible")) return popup;
        const edge = this.findRefEdge();
        return edge ? this.ctx.canvas.edgeEls.get(edge)?.hit ?? null : null;
      }
      case "select-mode":
        return document.getElementById("btnSelectMode");
      case "select-nodes":
        return nodeEl(this.refs.nodeId) ?? nodeEl(this.refs.secondId);
      case "save-template":
        return (
          document.getElementById("btnMultiTemplate") ??
          document.getElementById("btnSnippets")
        );
      case "convert-page":
        return document.getElementById("btnPageToggle");
      case "open-page":
        return nodeEl(this.refs.pageId);
      case "select-word":
        return document.getElementById("pageEditor");
      case "link-word":
        return document.getElementById("pageLinkSelectionBtn");
      case "welcome":
      case "compare":
      case "pick-target":
        return null;
    }
  }

  private observeTarget(el: Element | null): void {
    const ro = this.resizeObserver;
    if (!ro) return;
    if (this.observedElement === el) return;
    if (this.observedElement) {
      try {
        ro.unobserve(this.observedElement);
      } catch {
        // ignore
      }
    }
    this.observedElement = el;
    if (el) {
      try {
        ro.observe(el);
      } catch {
        // ignore
      }
    }
  }

  private rectOf(el: Element | null | undefined, expandPx: number): ScreenRect | null {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (!(r.width > 0) || !(r.height > 0)) return null;
    const rect = rectFromDom(r);
    return expandPx ? expandScreenRect(rect, expandPx) : rect;
  }

  private nodeEl(id: string | null): HTMLElement | null {
    if (!id) return null;
    return (
      this.ctx.canvas.elMap[id] ??
      (document.querySelector('.node[data-id="' + id + '"]') as HTMLElement | null)
    );
  }

  private nodeScreenRect(id: string | null, expandPx: number): ScreenRect | null {
    if (!id) return null;
    const n = this.ctx.store.currentGraph().nodes[id];
    if (!n) return null;
    const elNode = this.nodeEl(id);
    if (elNode) {
      const r = elNode.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        return expandScreenRect(rectFromDom(r), expandPx);
      }
    }
    const vp = $("viewport").getBoundingClientRect();
    const v = this.ctx.store.view;
    const w = n.w || NODE_W;
    const h = n.h || 90;
    const left = vp.left + v.x + n.x * v.z;
    const top = vp.top + v.y + n.y * v.z;
    return expandScreenRect(
      { left, top, width: Math.max(1, w * v.z), height: Math.max(1, h * v.z) },
      expandPx,
    );
  }

  private nodeChildRect(
    id: string | null,
    selector: string,
    expandPx: number,
  ): ScreenRect | null {
    const elNode = this.nodeEl(id);
    const child = elNode?.querySelector(selector) ?? null;
    const childRect = this.rectOf(child, expandPx);
    if (childRect) return childRect;
    const base = this.nodeScreenRect(id, 0);
    if (!base) return null;
    if (selector === ".badge") {
      return expandScreenRect(
        { left: base.left + base.width - 32, top: base.top - 8, width: 32, height: 32 },
        expandPx,
      );
    }
    if (selector === ".port") {
      return expandScreenRect(
        {
          left: base.left + base.width - 13,
          top: base.top + base.height / 2 - 13,
          width: 26,
          height: 26,
        },
        expandPx,
      );
    }
    return null;
  }

  private virtualCreateRect(free: ScreenRect): ScreenRect {
    const width = Math.min(280, Math.max(1, free.width - 8));
    const height = Math.min(120, Math.max(1, free.height - 8));
    return {
      left: free.left + (free.width - width) / 2,
      top: free.top + (free.height - height) / 2,
      width,
      height,
    };
  }

  private findRefEdge(g = this.ctx.store.currentGraph()): Edge | null {
    const ref = this.refs.edge;
    if (!ref) return null;
    return g.edges.find((e) => e.from === ref.from && e.to === ref.to) ?? null;
  }

  private schedulePosition(moveCamera = false): void {
    if (!this.tour || !this.tour.active) return;
    if (moveCamera) this.pendingCameraMove = true;
    if (this.positionQueued) return;
    this.positionQueued = true;
    const finish = (): void => {
      this.positionRaf = null;
      this.positionTimer = null;
      this.positionQueued = false;
      const move = this.pendingCameraMove;
      this.pendingCameraMove = false;
      if (!this.tour || !this.tour.active) return;
      this.positionNow(move);
    };
    if (typeof window.requestAnimationFrame === "function") {
      this.positionRaf = window.requestAnimationFrame(finish);
    } else {
      this.positionTimer = window.setTimeout(finish, 16);
    }
  }

  // ===== ПК-плашка =====

  showDesktopBanner(): void {
    $("desktopOnboardingBanner").classList.add("visible");
  }

  hideDesktopBanner(): void {
    $("desktopOnboardingBanner").classList.remove("visible");
  }

  // ===== Выбор стартового шаблона =====

  openTemplateChooser(): void {
    this.renderTemplateChooser();
    $("templateOverlay").classList.add("visible");
  }

  private closeTemplateChooser(): void {
    $("templateOverlay").classList.remove("visible");
  }

  private renderTemplateChooser(): void {
    const grid = $("templateGrid");
    grid.innerHTML = "";
    for (const t of START_TEMPLATES) {
      const card = el<HTMLButtonElement>("button", "tm-card");
      card.type = "button";
      card.dataset.template = t.id;
      card.innerHTML =
        '<span class="tm-icon">' +
        escapeHtml(t.icon) +
        "</span>" +
        '<span class="tm-name">' +
        escapeHtml(t.name) +
        "</span>" +
        '<span class="tm-desc">' +
        escapeHtml(t.description) +
        "</span>";
      card.addEventListener("click", () => void this.applyTemplate(t.id));
      grid.appendChild(card);
    }
  }

  private async applyTemplate(id: StartTemplateId): Promise<void> {
    const store = this.ctx.store;
    if (!store.isLibraryEmpty()) {
      const confirmed = await confirmDialog(t("template.confirmReplace"));
      if (!confirmed) return;
    }
    const book = store.applyTemplate(id);
    this.ctx.viewport.applyView();
    this.ctx.canvas.render();
    this.ctx.canvas.updateEmptyHint();
    this.ctx.panels.updatePinnedUI();
    this.closeTemplateChooser();
    this.closeTour(false);
    this.hideDesktopBanner();
    void setTemplateChosen(true);
    void setOnboardingDone(true);
    if (id === "writer_book") toast(t("onboarding.projectCreated"));
    else if (id !== "empty") toast(t("onboarding.sectionCreated", { name: book.name }));
  }

  private finishTutorial(): void {
    this.closeTour(false);
    void setOnboardingDone(true);
    this.captureEmptyStarter();
    this.ctx.modals.openNewBookPresetModal();
  }

  /** Запомнить пустой стартовый раздел, чтобы удалить его после создания нового. */
  private captureEmptyStarter(): void {
    const store = this.ctx.store;
    const ids = Object.keys(store.library.books);
    this.pendingEmptySectionId = null;
    if (ids.length !== 1) return;
    const book = store.library.books[ids[0]];
    if (book && isBookEmpty(book)) this.pendingEmptySectionId = ids[0];
  }

  /** Удалить пустой стартовый раздел после создания нового (вызывает модалка разделов). */
  pruneEmptyStarterSection(): void {
    const id = this.pendingEmptySectionId;
    if (!id) return;
    const store = this.ctx.store;
    const book = store.library.books[id];
    if (!book) {
      this.pendingEmptySectionId = null;
      return;
    }
    if (Object.keys(store.library.books).length <= 1) return;
    if (store.library.currentBookId === id) return;
    if (!isBookEmpty(book)) {
      this.pendingEmptySectionId = null;
      return;
    }
    store.deleteBook(id);
    this.pendingEmptySectionId = null;
  }

  /** Мгновенно перерисовать онбординг/шаблоны при смене языка, сохранив шаг. */
  refreshLocale(): void {
    if ($("templateOverlay").classList.contains("visible")) this.renderTemplateChooser();
    if (this.tour && this.tour.active) this.sync(true);
  }
}
