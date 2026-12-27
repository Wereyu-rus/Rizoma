import { readPref, writePref } from "../storage/uiPrefs";
import { uiDefaults } from "../ui/extensions";

export type ThemeId =
  | "default"
  | "paper"
  | "neon"
  | "bamboo"
  | "polyhedra"
  | "topography";
export type FontId =
  | "system"
  | "serif"
  | "mono"
  | "caveat"
  | "lora"
  | "jetbrains"
  | "patrick";

export interface Appearance {
  theme: ThemeId;
  uiFont: FontId;
  noteFont: FontId;
  noteSize: number;
}

export const THEME_IDS: readonly ThemeId[] = [
  "default",
  "paper",
  "neon",
  "bamboo",
  "polyhedra",
  "topography",
];
export const FONT_IDS: readonly FontId[] = [
  "system",
  "serif",
  "mono",
  "caveat",
  "lora",
  "jetbrains",
  "patrick",
];

export const THEME_VAR_NAMES = [
  "--bg",
  "--bg-app",
  "--bg-bar",
  "--bg-panel",
  "--bg-btn",
  "--bg-hover",
  "--bg-node",
  "--border-node",
  "--bg-node-page",
  "--border-node-page",
  "--border",
  "--border-strong",
  "--text",
  "--text-soft",
  "--text-muted",
  "--text-dim",
  "--accent",
  "--accent-2",
  "--danger-text",
  "--danger-text-soft",
  "--bg-accent-soft",
  "--text-accent-soft",
  "--text-accent",
  "--bg-warn-soft",
  "--text-warn",
  "--bg-danger-soft",
  "--text-link",
  "--outline-sel",
  "--edge-sel",
] as const;

export type ThemeVar = (typeof THEME_VAR_NAMES)[number];
export type ThemePalette = Record<ThemeVar, string>;

export const THEMES: Record<ThemeId, ThemePalette> = {
  default: {
    "--bg": "#14161a",
    "--bg-app": "#12151a",
    "--bg-bar": "#1b1f26",
    "--bg-panel": "#232a34",
    "--bg-btn": "#252b34",
    "--bg-hover": "#2e3642",
    "--bg-node": "#1e242c",
    "--border-node": "#333c48",
    "--bg-node-page": "#1b2620",
    "--border-node-page": "#3c5a44",
    "--border": "#2a303a",
    "--border-strong": "#333b47",
    "--text": "#d7dce2",
    "--text-soft": "#b8c4d0",
    "--text-muted": "#8fa3bb",
    "--text-dim": "#6c7c92",
    "--accent": "#4caf50",
    "--accent-2": "#5b8def",
    "--danger-text": "#ff9b9b",
    "--danger-text-soft": "#ffb0b0",
    "--bg-accent-soft": "#1e3320",
    "--text-accent-soft": "#d7f5db",
    "--text-accent": "#a5e8ad",
    "--bg-warn-soft": "#2a2820",
    "--text-warn": "#d4b83a",
    "--bg-danger-soft": "#3a1515",
    "--text-link": "#9fc3ff",
    "--outline-sel": "#ffffff",
    "--edge-sel": "#00e5ff",
  },
  paper: {
    "--bg": "#f5f0e6",
    "--bg-app": "#fbf7ee",
    "--bg-bar": "#ebe3d3",
    "--bg-panel": "#f3ecdd",
    "--bg-btn": "#e6dcc8",
    "--bg-hover": "#ddd2bb",
    "--bg-node": "#fffdf8",
    "--border-node": "#d8ccb5",
    "--bg-node-page": "#eef5e7",
    "--border-node-page": "#b7c7a8",
    "--border": "#d8ccb5",
    "--border-strong": "#c3b59c",
    "--text": "#2f2a22",
    "--text-soft": "#4a4135",
    "--text-muted": "#6d6253",
    "--text-dim": "#8d8271",
    "--accent": "#3f8f4a",
    "--accent-2": "#3f6fb5",
    "--danger-text": "#b3261e",
    "--danger-text-soft": "#a31f1a",
    "--bg-accent-soft": "#dcebd3",
    "--text-accent-soft": "#1f4d27",
    "--text-accent": "#235c2d",
    "--bg-warn-soft": "#f3e7bd",
    "--text-warn": "#73590a",
    "--bg-danger-soft": "#f3d6d0",
    "--text-link": "#2a548f",
    "--outline-sel": "#2f2a22",
    "--edge-sel": "#007a8c",
  },
  neon: {
    "--bg": "#0b0a14",
    "--bg-app": "#08070f",
    "--bg-bar": "#14121f",
    "--bg-panel": "#1c1830",
    "--bg-btn": "#251f3d",
    "--bg-hover": "#30284f",
    "--bg-node": "#161226",
    "--border-node": "#3a2f63",
    "--bg-node-page": "#11202a",
    "--border-node-page": "#2b6e86",
    "--border": "#241f3a",
    "--border-strong": "#3d3463",
    "--text": "#ece8ff",
    "--text-soft": "#c3bede",
    "--text-muted": "#9c93c7",
    "--text-dim": "#766ea1",
    "--accent": "#ff4fd8",
    "--accent-2": "#31d7ff",
    "--danger-text": "#ff8fb8",
    "--danger-text-soft": "#ffb8d2",
    "--bg-accent-soft": "#1e3320",
    "--text-accent-soft": "#d7f5db",
    "--text-accent": "#a5e8ad",
    "--bg-warn-soft": "#2a2820",
    "--text-warn": "#d4b83a",
    "--bg-danger-soft": "#3a1515",
    "--text-link": "#9fc3ff",
    "--outline-sel": "#ffffff",
    "--edge-sel": "#00e5ff",
  },
  bamboo: {
    "--bg": "#eef1e4",
    "--bg-app": "#f5f7ec",
    "--bg-bar": "#e2e8d4",
    "--bg-panel": "#e9eedc",
    "--bg-btn": "#dbe3ca",
    "--bg-hover": "#cfd9bb",
    "--bg-node": "#f7faef",
    "--border-node": "#c3cfb0",
    "--bg-node-page": "#e9f2df",
    "--border-node-page": "#a9c29a",
    "--border": "#ccd6bb",
    "--border-strong": "#b4c2a0",
    "--text": "#24321f",
    "--text-soft": "#3a4c32",
    "--text-muted": "#5b6f50",
    "--text-dim": "#748869",
    "--accent": "#4f8a4a",
    "--accent-2": "#4a7a9c",
    "--danger-text": "#9c2f24",
    "--danger-text-soft": "#8c2a20",
    "--bg-accent-soft": "#d3e5c6",
    "--text-accent-soft": "#1f4a1c",
    "--text-accent": "#2f6429",
    "--bg-warn-soft": "#eee8bf",
    "--text-warn": "#6b5a0c",
    "--bg-danger-soft": "#f0d8cf",
    "--text-link": "#2f5f80",
    "--outline-sel": "#24321f",
    "--edge-sel": "#00727f",
  },
  polyhedra: {
    "--bg": "#10131f",
    "--bg-app": "#0d1019",
    "--bg-bar": "#171b2b",
    "--bg-panel": "#1d2236",
    "--bg-btn": "#232a42",
    "--bg-hover": "#2c3552",
    "--bg-node": "#181c2c",
    "--border-node": "#343c5a",
    "--bg-node-page": "#16202e",
    "--border-node-page": "#355070",
    "--border": "#252b42",
    "--border-strong": "#353d5c",
    "--text": "#e4e7f4",
    "--text-soft": "#bcc3dc",
    "--text-muted": "#929bc0",
    "--text-dim": "#6e789d",
    "--accent": "#7b8cff",
    "--accent-2": "#4fd1c5",
    "--danger-text": "#ff9aa8",
    "--danger-text-soft": "#ffb3be",
    "--bg-accent-soft": "#1e3320",
    "--text-accent-soft": "#d7f5db",
    "--text-accent": "#a5e8ad",
    "--bg-warn-soft": "#2a2820",
    "--text-warn": "#d4b83a",
    "--bg-danger-soft": "#3a1515",
    "--text-link": "#9fc3ff",
    "--outline-sel": "#ffffff",
    "--edge-sel": "#00e5ff",
  },
  topography: {
    "--bg": "#1a2733",
    "--bg-app": "#16222d",
    "--bg-bar": "#21313f",
    "--bg-panel": "#293b4b",
    "--bg-btn": "#304455",
    "--bg-hover": "#3a5064",
    "--bg-node": "#223442",
    "--border-node": "#405a6e",
    "--bg-node-page": "#1e3834",
    "--border-node-page": "#3d6b63",
    "--border": "#2c3f4f",
    "--border-strong": "#40596c",
    "--text": "#dce7ee",
    "--text-soft": "#b9ccd8",
    "--text-muted": "#8fa8b8",
    "--text-dim": "#6f8798",
    "--accent": "#5fb3a1",
    "--accent-2": "#6aa7e0",
    "--danger-text": "#ff9c9c",
    "--danger-text-soft": "#ffb3b3",
    "--bg-accent-soft": "#1e3320",
    "--text-accent-soft": "#d7f5db",
    "--text-accent": "#a5e8ad",
    "--bg-warn-soft": "#2a2820",
    "--text-warn": "#d4b83a",
    "--bg-danger-soft": "#3a1515",
    "--text-link": "#9fc3ff",
    "--outline-sel": "#ffffff",
    "--edge-sel": "#00e5ff",
  },
};

export const FONT_STACKS: Record<FontId, string> = {
  system: '-apple-system, "Segoe UI", Roboto, sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
  mono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  caveat: '"Caveat", cursive',
  lora: '"Lora", Georgia, "Times New Roman", serif',
  jetbrains: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  patrick: '"Patrick Hand", "Caveat", cursive',
};

export const DEFAULT_APPEARANCE: Appearance = {
  theme: "default",
  uiFont: "system",
  noteFont: "serif",
  noteSize: 18,
};

export const APPEARANCE_PREF_KEY = "pro_appearance_v1";

export function clampNoteSize(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_APPEARANCE.noteSize;
  return Math.min(28, Math.max(13, Math.round(value)));
}

export function normalizeAppearance(input: Partial<Appearance> | null | undefined): Appearance {
  const src = input && typeof input === "object" ? input : {};
  const theme = THEME_IDS.includes(src.theme as ThemeId)
    ? (src.theme as ThemeId)
    : DEFAULT_APPEARANCE.theme;
  const uiFont = FONT_IDS.includes(src.uiFont as FontId)
    ? (src.uiFont as FontId)
    : DEFAULT_APPEARANCE.uiFont;
  const noteFont = FONT_IDS.includes(src.noteFont as FontId)
    ? (src.noteFont as FontId)
    : DEFAULT_APPEARANCE.noteFont;
  const noteSize =
    typeof src.noteSize === "number" && Number.isFinite(src.noteSize)
      ? clampNoteSize(src.noteSize)
      : DEFAULT_APPEARANCE.noteSize;
  return { theme, uiFont, noteFont, noteSize };
}

/** Разобрать сохранённый JSON внешнего вида; повреждённые данные дают значения по умолчанию. */
export function parseAppearance(raw: string | null | undefined): Appearance {
  if (!raw) return { ...DEFAULT_APPEARANCE };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ...DEFAULT_APPEARANCE };
    }
    return normalizeAppearance(parsed as Partial<Appearance>);
  } catch {
    return { ...DEFAULT_APPEARANCE };
  }
}

export function applyAppearance(a: Appearance): void {
  const normalized = normalizeAppearance(a);
  uiDefaults.noteFontSize = normalized.noteSize;
  if (typeof document !== "undefined" && document.documentElement) {
    const root = document.documentElement;
    root.setAttribute("data-theme", normalized.theme);
    const vars = THEMES[normalized.theme];
    for (const name of THEME_VAR_NAMES) root.style.setProperty(name, vars[name]);
    root.style.setProperty("--font-ui", FONT_STACKS[normalized.uiFont]);
    root.style.setProperty("--font-note", FONT_STACKS[normalized.noteFont]);
    root.style.setProperty("--note-font-size", `${normalized.noteSize}px`);
  }
  if (
    typeof window !== "undefined" &&
    typeof window.dispatchEvent === "function" &&
    typeof CustomEvent === "function"
  ) {
    window.dispatchEvent(new CustomEvent("rizoma:appearance"));
  }
}

export interface AppearancePreview {
  preview(next: Appearance): Appearance;
  current(): Appearance;
  commit(): Appearance;
  cancel(): Appearance;
}

/** Сессия примерки: `preview` применяет сразу, `cancel` откатывает к исходному виду. */
export function createAppearancePreview(
  initial: Appearance,
  apply: (a: Appearance) => void = applyAppearance,
): AppearancePreview {
  let base = normalizeAppearance(initial);
  let current = { ...base };
  return {
    preview(next: Appearance): Appearance {
      current = normalizeAppearance(next);
      apply(current);
      return { ...current };
    },
    current(): Appearance {
      return { ...current };
    },
    commit(): Appearance {
      base = { ...current };
      return { ...current };
    },
    cancel(): Appearance {
      current = { ...base };
      apply(current);
      return { ...current };
    },
  };
}

export async function loadSavedAppearance(): Promise<Appearance> {
  const raw = await readPref(APPEARANCE_PREF_KEY);
  return parseAppearance(raw);
}

export async function saveAppearancePreference(a: Appearance): Promise<Appearance> {
  const normalized = normalizeAppearance(a);
  await writePref(APPEARANCE_PREF_KEY, JSON.stringify(normalized));
  return normalized;
}

export { uiDefaults };
