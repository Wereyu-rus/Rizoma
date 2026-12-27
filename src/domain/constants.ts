import { t } from "../i18n";
import type { BookStatus, EdgeDash } from "./types";

export const STORAGE_KEY = "plot_blueprint_v194";
export const CLIPBOARD_KEY = "plot_blueprint_clip_v16";

/** Порядок ключей для автомиграции старых сохранений (v12–v193). */
export const LEGACY_STORAGE_KEYS = [
  STORAGE_KEY,
  "plot_blueprint_v193",
  "plot_blueprint_v19",
  "plot_blueprint_v18",
  "plot_blueprint_v17",
  "plot_blueprint_v16",
  "plot_blueprint_v15",
  "plot_blueprint_v14",
  "plot_blueprint_v12",
];

export const LEGACY_CLIPBOARD_KEYS = [CLIPBOARD_KEY, "plot_blueprint_clip_v15"];

export interface BookStatusMeta {
  label: string;
  icon: string;
}

function statusMeta(icon: string, labelKey: "status.progress" | "status.done" | "status.frozen" | "status.abandoned"): BookStatusMeta {
  return {
    icon,
    get label(): string {
      return t(labelKey);
    },
  };
}

export const BOOK_STATUSES: Record<BookStatus, BookStatusMeta> = {
  progress: statusMeta("🔵", "status.progress"),
  done: statusMeta("✅", "status.done"),
  frozen: statusMeta("❄️", "status.frozen"),
  abandoned: statusMeta("🗑", "status.abandoned"),
};

export const ICONS: Record<string, string> = {
  crown: "👑",
  diamond: "💎",
  swords: "⚔️",
  star: "⭐",
  flag: "🏁",
  skull: "💀",
  fire: "🔥",
  heart: "❤️",
  key: "🔑",
  door: "🚪",
  scroll: "📜",
  mask: "🎭",
  mountain: "🏔️",
  forest: "🌲",
  wave: "🌊",
  city: "🏙️",
  moon: "🌙",
  sun: "☀️",
  storm: "⚡",
  dragon: "🐉",
  mage: "🧙",
  demon: "👹",
  angel: "👼",
  shield: "🛡️",
  bulb: "💡",
  warn: "⚠️",
  target: "🎯",
  pin: "📌",
  smile: "🙂",
  user: "🧑",
};

export const ICON_KEYS = Object.keys(ICONS);

export const DASH_STYLES: Record<string, string | null> = {
  solid: null,
  dashed: "10 5",
  dotted: "2 5",
  dashdot: "10 4 2 4",
  chain: "11 5 4 5",
};

export const NODE_COLORS: ReadonlyArray<{ key: string; hex: string }> = [
  { key: "red", hex: "#e05252" },
  { key: "orange", hex: "#e0954b" },
  { key: "yellow", hex: "#d4b83a" },
  { key: "green", hex: "#5cb85c" },
  { key: "blue", hex: "#5b8def" },
  { key: "purple", hex: "#a55bd4" },
];

/** Цвет линии по умолчанию (совпадает с `.edge` в base.css). */
export const DEFAULT_EDGE_COLOR = "#4a5a70";

/** Hex цвета ребра по ключу NODE_COLORS; неизвестный/пустой ключ — цвет по умолчанию. */
export function resolveEdgeColor(key: string | null | undefined): string {
  if (!key) return DEFAULT_EDGE_COLOR;
  const found = NODE_COLORS.find((c) => c.key === key);
  return found ? found.hex : DEFAULT_EDGE_COLOR;
}

export const PAGE_NODE_W = 252;
export const PAGE_NODE_H = 84;
export const NODE_W = 240;
export const NODE_H = 56;

export function resolveIcon(val: string | null | undefined): string | null {
  if (!val) return null;
  return ICONS[val] ?? val;
}

export function statusOf(book: { status?: BookStatus | string } | null | undefined): BookStatus {
  return book && book.status && book.status in BOOK_STATUSES ? (book.status as BookStatus) : "progress";
}

export function resolveDash(dash: string | undefined): EdgeDash {
  return dash && dash in DASH_STYLES ? (dash as EdgeDash) : "solid";
}
