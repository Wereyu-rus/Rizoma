import { invoke, isTauri } from "@tauri-apps/api/core";

/**
 * UI-предпочтения (онбординг, выбор стартового шаблона).
 * В десктопе хранятся в таблице `app_state` (SQLite), в браузере — в localStorage,
 * чтобы не мешать опытным пользователям и не трогать авторитетный снимок библиотеки.
 */

const ONBOARDING_HIDDEN_KEY = "onboarding_hidden_v1";
const TEMPLATE_CHOSEN_KEY = "template_chosen_v1";
const ONBOARDING_DONE_KEY = "onboarding_done";

function lsGet(key: string): string | null {
  try {
    return window.localStorage ? window.localStorage.getItem("rizoma_" + key) : null;
  } catch {
    return null;
  }
}

function lsSet(key: string, value: string): void {
  try {
    window.localStorage?.setItem("rizoma_" + key, value);
  } catch {
    // ignore
  }
}

/** Прочитать произвольное значение UI-предпочтения (SQLite app_state или localStorage). */
export async function readPref(key: string): Promise<string | null> {
  if (isTauri()) {
    try {
      const value = await invoke<string>("get_app_state", { key });
      return value === "" || value === null || value === undefined ? null : String(value);
    } catch {
      return lsGet(key);
    }
  }
  return lsGet(key);
}

/** Записать произвольное значение UI-предпочтения (SQLite app_state или localStorage). */
export async function writePref(key: string, value: string): Promise<void> {
  if (isTauri()) {
    try {
      await invoke("set_app_state", { key, value });
      return;
    } catch {
      // fall through to localStorage
    }
  }
  lsSet(key, value);
}

async function readFlag(key: string): Promise<boolean> {
  return (await readPref(key)) === "1";
}

async function writeFlag(key: string, on: boolean): Promise<void> {
  await writePref(key, on ? "1" : "0");
}

/** Скрыта ли карточка быстрого старта (кнопка «Понятно, скрыть»). */
export function isOnboardingHidden(): Promise<boolean> {
  return readFlag(ONBOARDING_HIDDEN_KEY);
}

export function setOnboardingHidden(hidden: boolean): Promise<void> {
  return writeFlag(ONBOARDING_HIDDEN_KEY, hidden);
}

/** Выбирал ли пользователь стартовый шаблон (чтобы не показывать баннер повторно). */
export function isTemplateChosen(): Promise<boolean> {
  return readFlag(TEMPLATE_CHOSEN_KEY);
}

export function setTemplateChosen(chosen: boolean): Promise<void> {
  return writeFlag(TEMPLATE_CHOSEN_KEY, chosen);
}

/** Пройдено ли адаптивное обучение (в localStorage — `rizoma_onboarding_done`). */
export function isOnboardingDone(): Promise<boolean> {
  return readFlag(ONBOARDING_DONE_KEY);
}

export function setOnboardingDone(done: boolean): Promise<void> {
  return writeFlag(ONBOARDING_DONE_KEY, done);
}

/** Сбросить флаг обучения для повторного прохождения. */
export function resetOnboarding(): Promise<void> {
  return writeFlag(ONBOARDING_DONE_KEY, false);
}
