import { en } from "./en";
import { ru } from "./ru";
import type {
  Locale,
  LocaleListener,
  TranslationDictionary,
  TranslationKey,
  TranslationParams,
} from "./types";

export type {
  Locale,
  LocaleListener,
  TranslationDictionary,
  TranslationKey,
  TranslationParams,
} from "./types";
export { ru, en };

export const LOCALE_STORAGE_KEY = "rizoma_locale";
export const SUPPORTED_LOCALES: readonly Locale[] = ["ru", "en"];

const DICTIONARIES: Record<Locale, TranslationDictionary> = { ru, en };

const listeners = new Set<LocaleListener>();

function isSupportedLocale(value: string | null | undefined): value is Locale {
  return value === "ru" || value === "en";
}

function readStoredLocale(): string | null {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      return window.localStorage.getItem(LOCALE_STORAGE_KEY);
    }
  } catch {
    // localStorage может быть недоступен (приватный режим/песочница)
  }
  return null;
}

function writeStoredLocale(locale: Locale): void {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    }
  } catch {
    // ignore
  }
}

function browserLanguages(): string[] {
  if (typeof navigator === "undefined") return [];
  const out: string[] = [];
  const nav = navigator as Navigator & { languages?: readonly string[] };
  if (Array.isArray(nav.languages)) {
    for (const lang of nav.languages) if (lang) out.push(String(lang));
  }
  if (typeof nav.language === "string" && nav.language) out.push(nav.language);
  return out;
}

/**
 * Определить локаль по сохранённому выбору и языкам браузера/ОС.
 * Без сохранённого выбора: русский (ru), белорусский (be), казахский (kk),
 * украинский (uk) → `ru`; все остальные языки → `en`.
 * Если языков нет вовсе (например, Node-тесты без navigator) — `ru`.
 */
export function resolveLocale(
  stored: string | null | undefined,
  languages: readonly string[] | string | null | undefined,
): Locale {
  if (isSupportedLocale(stored)) return stored;
  const list = typeof languages === "string" ? [languages] : Array.isArray(languages) ? languages : [];
  for (const raw of list) {
    const tag = String(raw || "").trim().toLowerCase();
    if (!tag) continue;
    const primary = tag.split(/[-_]/)[0];
    if (primary === "ru" || primary === "be" || primary === "kk" || primary === "uk") return "ru";
    return "en";
  }
  return "ru";
}

/** Автоопределение локали при первом запуске с учётом `rizoma_locale`. */
export function detectLocale(): Locale {
  return resolveLocale(readStoredLocale(), browserLanguages());
}

let currentLocale: Locale = detectLocale();

function applyDocumentLang(): void {
  try {
    if (typeof document !== "undefined" && document.documentElement) {
      document.documentElement.lang = currentLocale;
    }
  } catch {
    // ignore
  }
}

applyDocumentLang();

export function getLocale(): Locale {
  return currentLocale;
}

export function setLocale(locale: Locale, options: { persist?: boolean } = {}): void {
  if (!isSupportedLocale(locale)) return;
  const prev = currentLocale;
  currentLocale = locale;
  if (options.persist !== false) writeStoredLocale(locale);
  applyDocumentLang();
  if (prev === locale) return;
  for (const listener of Array.from(listeners)) {
    try {
      listener(locale);
    } catch (err) {
      console.error("[i18n] listener error:", err);
    }
  }
}

/** Подписка на смену языка. Возвращает функцию отписки. */
export function subscribeLocale(listener: LocaleListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const onLocaleChange = subscribeLocale;

export function t(key: TranslationKey, params?: TranslationParams): string {
  const dict = DICTIONARIES[currentLocale] ?? ru;
  let text: string = dict[key] ?? ru[key] ?? String(key);
  if (params) {
    text = text.replace(/\{(\w+)\}/g, (match, name: string) => {
      const value = params[name];
      return value === undefined ? match : String(value);
    });
  }
  return text;
}
