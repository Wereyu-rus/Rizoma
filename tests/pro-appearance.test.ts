import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  APPEARANCE_PREF_KEY,
  DEFAULT_APPEARANCE,
  FONT_IDS,
  FONT_STACKS,
  THEME_IDS,
  THEMES,
  THEME_VAR_NAMES,
  applyAppearance,
  clampNoteSize,
  createAppearancePreview,
  loadSavedAppearance,
  normalizeAppearance,
  parseAppearance,
  saveAppearancePreference,
} from "../src/pro/appearance";
import type { Appearance } from "../src/pro/appearance";
import { uiDefaults } from "../src/ui/extensions";

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) as string) : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

function installStorage(): MemoryStorage {
  const storage = new MemoryStorage();
  vi.stubGlobal("window", { localStorage: storage });
  return storage;
}

function stubDocument(): {
  props: Map<string, string>;
  attrs: Map<string, string>;
  setProperty: ReturnType<typeof vi.fn>;
} {
  const props = new Map<string, string>();
  const attrs = new Map<string, string>();
  const setProperty = vi.fn((name: string, value: string) => {
    props.set(name, value);
  });
  vi.stubGlobal("document", {
    documentElement: {
      style: { setProperty },
      setAttribute: vi.fn((name: string, value: string) => {
        attrs.set(name, value);
      }),
    },
  });
  return { props, attrs, setProperty };
}

function collectSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectSourceFiles(full));
    else if (/\.(ts|css)$/.test(entry.name)) out.push(full);
  }
  return out;
}

function luminance(hex: string): number {
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const lin = rgb.map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

afterEach(() => {
  vi.unstubAllGlobals();
  uiDefaults.noteFontSize = 18;
});

describe("Внешний вид (темы, шрифты, размер)", () => {
  it("ровно 6 тем, каждая задаёт все CSS-переменные и контраст ≥4.5", () => {
    expect(THEME_IDS).toEqual([
      "default",
      "paper",
      "neon",
      "bamboo",
      "polyhedra",
      "topography",
    ]);
    for (const theme of THEME_IDS) {
      const palette = THEMES[theme];
      expect(Object.keys(palette).sort(), theme).toEqual([...THEME_VAR_NAMES].sort());
      for (const name of THEME_VAR_NAMES) {
        expect(palette[name], `${theme} ${name}`).toMatch(/^#[0-9a-f]{6}$/i);
      }
      expect(contrast(palette["--text"], palette["--bg"]), `${theme} contrast`).toBeGreaterThanOrEqual(4.5);
    }
    expect(THEMES.default["--bg"]).toBe("#14161a");
    expect(THEMES.default["--text"]).toBe("#d7dce2");
  });

  it("токены soft/warn/danger и выделения дают достаточный контраст во всех темах", () => {
    for (const theme of THEME_IDS) {
      const p = THEMES[theme];
      expect(
        contrast(p["--text-accent-soft"], p["--bg-accent-soft"]),
        `${theme} accent-soft`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p["--text-warn"], p["--bg-warn-soft"]), `${theme} warn`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p["--danger-text"], p["--bg-danger-soft"]), `${theme} danger`).toBeGreaterThanOrEqual(4.5);
      expect(
        contrast(p["--danger-text-soft"], p["--bg-danger-soft"]),
        `${theme} danger-soft`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p["--text"], p["--bg-accent-soft"]), `${theme} text/accent-soft`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p["--text"], p["--bg-warn-soft"]), `${theme} text/warn-soft`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p["--text-accent"], p["--bg-hover"]), `${theme} accent/hover`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p["--text-link"], p["--bg-hover"]), `${theme} link/hover`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p["--edge-sel"], p["--bg"]), `${theme} edge-sel/bg`).toBeGreaterThanOrEqual(3);
    }
  });

  it(":root в base.css объявляет все токены THEME_VAR_NAMES", () => {
    const base = readFileSync(join(process.cwd(), "src", "ui", "styles", "base.css"), "utf8");
    const rootBlock = base.match(/:root\s*\{([\s\S]*?)\}/)?.[1] ?? "";
    for (const name of THEME_VAR_NAMES) {
      expect(rootBlock, name).toContain(name + ":");
    }
  });

  it("color-scheme и select привязаны к тёмным и светлым темам (#26)", () => {
    const base = readFileSync(join(process.cwd(), "src", "ui", "styles", "base.css"), "utf8");
    const pro = readFileSync(join(process.cwd(), "src", "pro", "pro.css"), "utf8");
    const rootBlock = base.match(/:root\s*\{([\s\S]*?)\}/)?.[1] ?? "";
    expect(rootBlock).toMatch(/color-scheme:\s*dark/);
    expect(base).toMatch(
      /select,\s*select option,\s*select optgroup\s*\{[^}]*background-color:var\(--bg-panel\)[^}]*color:var\(--text\)[^}]*border-color:var\(--border-strong\)/,
    );
    expect(pro).toMatch(
      /:root\[data-theme="paper"\],\s*:root\[data-theme="bamboo"\]\s*\{[^}]*color-scheme:\s*light/,
    );
  });

  it("каждый шрифт задаёт стек; кириллица Patrick Hand падает на Caveat", () => {
    for (const font of FONT_IDS) {
      expect(FONT_STACKS[font].length).toBeGreaterThan(0);
    }
    expect(FONT_STACKS.patrick).toContain("Caveat");
    expect(FONT_STACKS.caveat).toContain("Caveat");
  });

  it("локальные woff2 и OFL-лицензии существуют, @font-face офлайн", () => {
    const files = [
      "caveat-latin-400-normal.woff2",
      "caveat-cyrillic-400-normal.woff2",
      "lora-latin-400-normal.woff2",
      "lora-cyrillic-400-normal.woff2",
      "jetbrains-mono-latin-400-normal.woff2",
      "jetbrains-mono-cyrillic-400-normal.woff2",
      "patrick-hand-latin-400-normal.woff2",
      "OFL-Caveat.txt",
      "OFL-Lora.txt",
      "OFL-JetBrainsMono.txt",
      "OFL-PatrickHand.txt",
    ];
    for (const file of files) {
      const full = join(process.cwd(), "public", "fonts", file);
      expect(existsSync(full), full).toBe(true);
      expect(readFileSync(full).length).toBeGreaterThan(0);
    }
    const css = readFileSync(join(process.cwd(), "src", "pro", "pro.css"), "utf8");
    expect(css).toContain("@font-face");
    expect(css).toContain("font-display:swap");
    expect(css).toContain("unicode-range:");
    expect(css).toContain(':root[data-theme="bamboo"] #viewport');
    expect(css).toContain(':root[data-theme="polyhedra"] #viewport');
    expect(css).toContain(':root[data-theme="topography"] #viewport');
    expect(css).toContain("stroke-opacity='0.05'");
  });

  it("applyAppearance выставляет data-theme, все переменные, шрифты и размер", () => {
    for (const theme of THEME_IDS) {
      const { props, attrs, setProperty } = stubDocument();
      applyAppearance({
        ...DEFAULT_APPEARANCE,
        theme,
        uiFont: "mono",
        noteFont: "serif",
        noteSize: 22,
      });
      expect(attrs.get("data-theme")).toBe(theme);
      for (const name of THEME_VAR_NAMES) {
        expect(props.get(name), `${theme} ${name}`).toBe(THEMES[theme][name]);
        expect(setProperty).toHaveBeenCalledWith(name, THEMES[theme][name]);
      }
      expect(props.get("--font-ui")).toBe(FONT_STACKS.mono);
      expect(props.get("--font-note")).toBe(FONT_STACKS.serif);
      expect(props.get("--note-font-size")).toBe("22px");
      expect(uiDefaults.noteFontSize).toBe(22);
    }
  });

  it("повреждённый JSON и неверные поля дают значения по умолчанию", () => {
    expect(parseAppearance(null)).toEqual(DEFAULT_APPEARANCE);
    expect(parseAppearance("")).toEqual(DEFAULT_APPEARANCE);
    expect(parseAppearance("{not json")).toEqual(DEFAULT_APPEARANCE);
    expect(parseAppearance("[]")).toEqual(DEFAULT_APPEARANCE);
    expect(parseAppearance("null")).toEqual(DEFAULT_APPEARANCE);
    expect(
      parseAppearance('{"theme":"unknown","uiFont":"x","noteFont":42,"noteSize":"big"}'),
    ).toEqual(DEFAULT_APPEARANCE);
    expect(parseAppearance('{"theme":"oled"}').theme).toBe("default");
    expect(parseAppearance('{"theme":"forest"}').theme).toBe("default");
    expect(
      parseAppearance(
        JSON.stringify({ theme: "paper", uiFont: "mono", noteFont: "lora", noteSize: 99 }),
      ),
    ).toEqual({ theme: "paper", uiFont: "mono", noteFont: "lora", noteSize: 28 });
  });

  it("размер шрифта ограничен 13–28", () => {
    expect(clampNoteSize(-100)).toBe(13);
    expect(clampNoteSize(12)).toBe(13);
    expect(clampNoteSize(13)).toBe(13);
    expect(clampNoteSize(18)).toBe(18);
    expect(clampNoteSize(28)).toBe(28);
    expect(clampNoteSize(29)).toBe(28);
    expect(clampNoteSize(Number.NaN)).toBe(18);
    expect(normalizeAppearance({ ...DEFAULT_APPEARANCE, noteSize: 0 }).noteSize).toBe(13);
    expect(normalizeAppearance({ ...DEFAULT_APPEARANCE, noteSize: 100 }).noteSize).toBe(28);
  });

  it("примерка применяется сразу, откат без Pro возвращает исходный вид", () => {
    const applied: Appearance[] = [];
    const preview = createAppearancePreview(DEFAULT_APPEARANCE, (a) => applied.push(a));
    const paper: Appearance = { ...DEFAULT_APPEARANCE, theme: "paper", noteSize: 24 };

    preview.preview(paper);
    expect(preview.current()).toEqual(paper);
    expect(applied.at(-1)).toEqual(paper);

    preview.cancel();
    expect(preview.current()).toEqual(DEFAULT_APPEARANCE);
    expect(applied.at(-1)).toEqual(DEFAULT_APPEARANCE);

    preview.preview(paper);
    preview.commit();
    preview.cancel();
    expect(preview.current()).toEqual(paper);
  });

  it("сохраняет выбор в uiPrefs и читает его; повреждённый JSON даёт умолчания", async () => {
    const storage = installStorage();
    const custom: Appearance = {
      ...DEFAULT_APPEARANCE,
      theme: "neon",
      uiFont: "mono",
      noteFont: "system",
      noteSize: 20,
    };
    await saveAppearancePreference(custom);
    expect(storage.getItem("rizoma_" + APPEARANCE_PREF_KEY)).toBe(JSON.stringify(custom));
    expect(await loadSavedAppearance()).toEqual(custom);

    storage.setItem("rizoma_" + APPEARANCE_PREF_KEY, "{broken");
    expect(await loadSavedAppearance()).toEqual(DEFAULT_APPEARANCE);
  });
});

describe("Изоляция ядра от src/pro", () => {
  it("в src/** вне src/pro на pro/ ссылается только main.ts", () => {
    const srcRoot = join(process.cwd(), "src");
    const offenders: string[] = [];
    for (const file of collectSourceFiles(srcRoot)) {
      const rel = relative(srcRoot, file).replace(/\\/g, "/");
      if (rel.startsWith("pro/")) continue;
      if (rel === "main.ts") continue;
      const text = readFileSync(file, "utf8");
      if (/(?:from\s+|import\s+)["'][^"']*pro\//.test(text)) offenders.push(rel);
    }
    expect(offenders).toEqual([]);

    const main = readFileSync(join(srcRoot, "main.ts"), "utf8");
    expect(main).toContain('from "./pro"');
    expect(main).toContain("installPro(app)");
  });
});
