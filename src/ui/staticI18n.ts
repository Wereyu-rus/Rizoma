import { getLocale, setLocale, t } from "../i18n";
import type { TranslationKey } from "../i18n";
import { escapeHtml } from "./dom";

function attrKey(el: HTMLElement, name: string): TranslationKey | null {
  const key = el.getAttribute(name);
  return key ? (key as TranslationKey) : null;
}

/** Применить переводы к статической разметке `index.html` (data-i18n*). */
export function applyStaticI18n(root: ParentNode = document): void {
  try {
    document.documentElement.lang = getLocale();
    document.title = t("html.title");
  } catch {
    // ignore
  }
  for (const el of Array.from(root.querySelectorAll<HTMLElement>("[data-i18n]"))) {
    const key = attrKey(el, "data-i18n");
    if (key) el.textContent = t(key);
  }
  for (const el of Array.from(root.querySelectorAll<HTMLElement>("[data-i18n-html]"))) {
    const key = attrKey(el, "data-i18n-html");
    if (key) el.innerHTML = t(key);
  }
  for (const el of Array.from(root.querySelectorAll<HTMLElement>("[data-i18n-title]"))) {
    const key = attrKey(el, "data-i18n-title");
    if (key) el.title = t(key);
  }
  for (const el of Array.from(root.querySelectorAll<HTMLElement>("[data-i18n-placeholder]"))) {
    const key = attrKey(el, "data-i18n-placeholder");
    if (key) el.setAttribute("placeholder", t(key));
  }
  for (const el of Array.from(root.querySelectorAll<HTMLElement>("[data-i18n-aria-label]"))) {
    const key = attrKey(el, "data-i18n-aria-label");
    if (key) el.setAttribute("aria-label", t(key));
  }
  syncLanguageSwitchers(root);
}

/** Подсветить активный язык во всех переключателях. */
export function syncLanguageSwitchers(root: ParentNode = document): void {
  const locale = getLocale();
  for (const box of Array.from(root.querySelectorAll<HTMLElement>("[data-lang-switch]"))) {
    box.setAttribute("aria-label", t("lang.switchCompact"));
  }
  for (const btn of Array.from(root.querySelectorAll<HTMLElement>("[data-lang]"))) {
    const active = btn.dataset.lang === locale;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", active ? "true" : "false");
  }
}

/** Разметка переключателя языка: полный (`Русский`/`English`) или компактный (`RU | EN`). */
export function langSwitchHtml(compact: boolean, extraClass?: string): string {
  const locale = getLocale();
  const cls = (compact ? "lang-compact" : "lang-switch") + (extraClass ? " " + extraClass : "");
  const ruLabel = compact ? "RU" : t("lang.ru");
  const enLabel = compact ? "EN" : t("lang.en");
  const ru = `<button type="button" class="lang-btn${locale === "ru" ? " active" : ""}" data-lang="ru" aria-pressed="${
    locale === "ru" ? "true" : "false"
  }">${escapeHtml(ruLabel)}</button>`;
  const en = `<button type="button" class="lang-btn${locale === "en" ? " active" : ""}" data-lang="en" aria-pressed="${
    locale === "en" ? "true" : "false"
  }">${escapeHtml(enLabel)}</button>`;
  const sep = compact ? '<span class="lang-sep" aria-hidden="true">|</span>' : "";
  return `<div class="${cls}" data-lang-switch role="group" aria-label="${escapeHtml(
    t("lang.switchCompact"),
  )}">${ru}${sep}${en}</div>`;
}

/** Делегированный обработчик кликов по любому `[data-lang]` (в т.ч. в динамических окнах). */
export function wireLanguageSwitcher(): void {
  if (typeof document === "undefined") return;
  document.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const btn = target.closest("[data-lang]") as HTMLElement | null;
    if (!btn) return;
    const lang = btn.dataset.lang;
    if (lang === "ru" || lang === "en") {
      event.preventDefault();
      event.stopPropagation();
      setLocale(lang);
    }
  });
}
