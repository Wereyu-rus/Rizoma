import { START_TEMPLATES } from "../domain/templates";
import type { StartTemplateId } from "../domain/templates";
import { isOnboardingHidden, isTemplateChosen, setOnboardingHidden, setTemplateChosen } from "../storage/uiPrefs";
import type { UiContext } from "./context";
import { $, el, escapeHtml, toast } from "./dom";

/**
 * Онбординг новых пользователей:
 * 1) баннер выбора стартового шаблона при пустой библиотеке (первый запуск);
 * 2) ненавязчивая карточка быстрого старта из 3 шагов с кнопкой «Понятно, скрыть».
 */
export class OnboardingView {
  private readonly ctx: UiContext;

  constructor(ctx: UiContext) {
    this.ctx = ctx;
    $("quickStartHide").addEventListener("click", () => this.hideQuickStart());
  }

  /** Показать онбординг после инициализации библиотеки, если это нужно. */
  async maybeShow(): Promise<void> {
    if (this.ctx.store.isLibraryEmpty() && !(await isTemplateChosen())) {
      this.renderTemplateChooser();
      $("templateOverlay").classList.add("visible");
      return;
    }
    if (!(await isOnboardingHidden())) {
      $("quickStart").classList.add("visible");
    }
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
    $("templateOverlay").classList.remove("visible");
    void setTemplateChosen(true);
    if (id !== "empty") toast("Создан раздел «" + book.name + "»");
    void isOnboardingHidden().then((hidden) => {
      if (!hidden) $("quickStart").classList.add("visible");
    });
  }

  private hideQuickStart(): void {
    $("quickStart").classList.remove("visible");
    void setOnboardingHidden(true);
  }
}
