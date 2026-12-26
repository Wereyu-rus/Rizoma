import { START_TEMPLATES } from "../domain/templates";
import type { StartTemplateId } from "../domain/templates";
import { isOnboardingDone, resetOnboarding, setOnboardingDone, setTemplateChosen } from "../storage/uiPrefs";
import type { UiContext } from "./context";
import { detectDeviceMode } from "./device";
import { $, el, escapeHtml, toast } from "./dom";

export interface TourStep {
  id: string;
  title: string;
  text: string;
  /** CSS-селектор подсвечиваемого элемента или null для центрированного шага. */
  target: string | null;
}

export const MOBILE_TOUR_STEPS: TourStep[] = [
  {
    id: "welcome",
    title: "Добро пожаловать в Rizoma!",
    text: "Здесь удобно собирать мысли, сюжеты и заметки в наглядные карточки и папки.",
    target: null,
  },
  {
    id: "fab",
    title: "Создание первой мысли",
    text: "Нажмите сюда, чтобы создать первую карточку с мыслью.",
    target: '[data-tour="fab"]',
  },
  {
    id: "nesting",
    title: "Вложенность (матрёшка)",
    text: "Нажмите ↳ на карточке, чтобы открыть папку внутри неё — как матрёшку. Внутри можно строить дерево любой глубины.",
    target: '[data-tour="badge-child"]',
  },
  {
    id: "crumbs",
    title: "Возврат назад",
    text: "Нажмите сюда, чтобы вернуться на уровень выше, когда вы находитесь внутри карточки.",
    target: '[data-tour="crumbs"]',
  },
  {
    id: "terms",
    title: "Метки-термины °",
    text: "Поставьте значок ° перед важным словом, например °Идея или °Герой, чтобы связать похожие мысли и мгновенно переходить к ним.",
    target: null,
  },
];

/** Чистое состояние пошагового тура (без DOM) — используется UI и тестами. */
export class TourController {
  readonly steps: TourStep[];
  index = 0;
  active = true;

  constructor(steps: TourStep[] = MOBILE_TOUR_STEPS) {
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

/**
 * Адаптивный онбординг:
 * 1) на смартфонах — пошаговый spotlight-тур поверх UI;
 * 2) на ПК — ненавязчивая плашка в правом нижнем углу.
 * Стартовые шаблоны открываются по запросу из тура/плашки/справки.
 */
export class OnboardingView {
  private readonly ctx: UiContext;
  private tour: TourController | null = null;

  private readonly handleTourViewportChange = (): void => {
    this.positionTour();
  };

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
      this.hideDesktopBanner();
      void setOnboardingDone(true);
      if (act === "guide") this.ctx.modals.openHelp();
      else if (act === "templates") this.openTemplateChooser();
    });

    $("tourTooltip").addEventListener("click", (e) => {
      const target = e.target as HTMLElement;
      const btn = target.closest("[data-tour-act]") as HTMLElement | null;
      if (!btn || !this.tour) return;
      const act = btn.dataset.tourAct;
      if (act === "next") {
        if (this.tour.next()) this.renderTourStep();
      } else if (act === "prev") {
        if (this.tour.prev()) this.renderTourStep();
      } else if (act === "skip") {
        this.skipTour();
      } else if (act === "finish") {
        this.finishTour();
      } else if (act === "templates") {
        this.closeTour(true);
        this.openTemplateChooser();
      }
    });
  }

  /** Показать онбординг после инициализации библиотеки, если это нужно. */
  async maybeShow(): Promise<void> {
    if (await isOnboardingDone()) return;
    const mode = await detectDeviceMode();
    if (mode === "mobile") this.startTour();
    else this.showDesktopBanner();
  }

  /** Сбросить флаг и заново запустить адаптивное обучение. */
  async restartTour(): Promise<void> {
    await resetOnboarding();
    this.hideDesktopBanner();
    this.closeTour(false);
    const mode = await detectDeviceMode();
    if (mode === "mobile") this.startTour();
    else this.showDesktopBanner();
  }

  // ===== Мобильный spotlight-тур =====

  startTour(): void {
    this.closeTour(false);
    this.tour = new TourController();
    const overlay = $("tourOverlay");
    overlay.classList.add("visible");
    overlay.setAttribute("aria-hidden", "false");
    window.addEventListener("resize", this.handleTourViewportChange);
    window.addEventListener("scroll", this.handleTourViewportChange, true);
    window.addEventListener("orientationchange", this.handleTourViewportChange);
    this.renderTourStep();
  }

  private closeTour(markDone: boolean): void {
    const overlay = $("tourOverlay");
    overlay.classList.remove("visible");
    overlay.setAttribute("aria-hidden", "true");
    $("tourSpotlight").classList.remove("visible");
    const tooltip = $("tourTooltip");
    tooltip.innerHTML = "";
    tooltip.classList.remove("centered");
    tooltip.style.left = "";
    tooltip.style.top = "";
    window.removeEventListener("resize", this.handleTourViewportChange);
    window.removeEventListener("scroll", this.handleTourViewportChange, true);
    window.removeEventListener("orientationchange", this.handleTourViewportChange);
    if (this.tour) this.tour.skip();
    this.tour = null;
    if (markDone) void setOnboardingDone(true);
  }

  private skipTour(): void {
    this.closeTour(true);
  }

  private finishTour(): void {
    if (this.tour) this.tour.finish();
    this.closeTour(true);
  }

  private renderTourStep(): void {
    const tour = this.tour;
    if (!tour || !tour.active) return;
    const step = tour.current;
    const tooltip = $("tourTooltip");
    let html =
      '<div class="tour-step-indicator">Шаг ' +
      tour.stepNumber +
      " из " +
      tour.total +
      "</div>" +
      '<h3 id="tourTooltipTitle">' +
      escapeHtml(step.title) +
      "</h3>" +
      '<p class="tour-text">' +
      escapeHtml(step.text) +
      "</p>";

    if (step.id === "nesting") {
      html +=
        '<div class="tour-demo-card"><span class="tour-demo-title">Карточка</span>' +
        '<span class="tour-demo-badge">↳</span></div>';
    } else if (step.id === "terms") {
      html += '<div class="tour-demo-term">°Идея → <span>переход к связанной мысли</span></div>';
    }

    html += '<div class="tour-actions">';
    if (step.id === "welcome") {
      html +=
        '<button class="tour-btn primary" data-tour-act="next">Пройти показ (30 сек)</button>' +
        '<button class="tour-btn" data-tour-act="templates">Выбрать шаблон</button>' +
        '<button class="tour-link" data-tour-act="skip">Закрыть / Пропустить</button>';
    } else if (step.id === "terms") {
      html +=
        '<button class="tour-btn primary" data-tour-act="finish">Завершить обучение</button>' +
        '<button class="tour-btn" data-tour-act="templates">Выбрать шаблон</button>' +
        '<button class="tour-btn" data-tour-act="prev">‹ Назад</button>';
    } else {
      html +=
        '<button class="tour-btn primary" data-tour-act="next">Далее ›</button>' +
        '<button class="tour-btn" data-tour-act="prev">‹ Назад</button>' +
        '<button class="tour-link" data-tour-act="skip">Пропустить</button>';
    }
    html += "</div>";

    tooltip.innerHTML = html;
    this.positionTour();
  }

  private positionTour(): void {
    const tour = this.tour;
    if (!tour || !tour.active) return;
    const overlay = $("tourOverlay");
    if (!overlay.classList.contains("visible")) return;

    const step = tour.current;
    const spotlight = $("tourSpotlight");
    const tooltip = $("tourTooltip");
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 12;

    let rect: DOMRect | null = null;
    const targetEl = step.target ? document.querySelector(step.target) : null;
    if (targetEl) {
      const r = targetEl.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) rect = r;
    }

    if (!rect) {
      spotlight.classList.remove("visible");
      spotlight.style.left = "";
      spotlight.style.top = "";
      spotlight.style.width = "";
      spotlight.style.height = "";
      tooltip.classList.add("centered");
      tooltip.style.left = "";
      tooltip.style.top = "";
      return;
    }

    const pad = 6;
    const left = Math.max(4, rect.left - pad);
    const top = Math.max(4, rect.top - pad);
    const width = Math.min(vw - 8, rect.width + pad * 2);
    const height = Math.min(vh - 8, rect.height + pad * 2);

    spotlight.classList.add("visible");
    spotlight.style.left = left + "px";
    spotlight.style.top = top + "px";
    spotlight.style.width = width + "px";
    spotlight.style.height = height + "px";

    const tw = tooltip.offsetWidth || Math.min(340, vw - margin * 2);
    const th = tooltip.offsetHeight || 190;
    let tx = left + width / 2 - tw / 2;
    tx = Math.max(margin, Math.min(vw - tw - margin, tx));

    const gap = 14;
    let ty: number;
    if (top + height + gap + th <= vh - margin) ty = top + height + gap;
    else if (top - gap - th >= margin) ty = top - gap - th;
    else ty = Math.max(margin, Math.min(vh - th - margin, vh / 2 - th / 2));

    tooltip.classList.remove("centered");
    tooltip.style.left = tx + "px";
    tooltip.style.top = ty + "px";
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
      card.addEventListener("click", () => this.applyTemplate(t.id));
      grid.appendChild(card);
    }
  }

  private applyTemplate(id: StartTemplateId): void {
    const book = this.ctx.store.applyTemplate(id);
    this.ctx.viewport.applyView();
    this.ctx.canvas.render();
    this.ctx.canvas.updateEmptyHint();
    this.ctx.panels.updatePinnedUI();
    this.closeTemplateChooser();
    this.closeTour(false);
    this.hideDesktopBanner();
    void setTemplateChosen(true);
    void setOnboardingDone(true);
    if (id === "writer_book") toast("Создан проект «Книга / Сценарий»: 4 раздела");
    else if (id !== "empty") toast("Создан раздел «" + book.name + "»");
  }
}
