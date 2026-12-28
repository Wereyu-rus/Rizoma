import { afterEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "../src/i18n";
import { installPro } from "../src/pro";
import { buildFeatureGridHtml } from "../src/pro/panel";
import type { App } from "../src/ui/app";
import { menuExtensions, menuExtensionsFor } from "../src/ui/extensions";

afterEach(() => {
  setLocale("ru", { persist: false });
  menuExtensions.length = 0;
  vi.unstubAllGlobals();
});

function stubStorage(): void {
  const map = new Map<string, string>();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => {
        map.set(key, value);
      },
      removeItem: (key: string) => {
        map.delete(key);
      },
    },
  });
}

describe("Сетка возможностей Pro", () => {
  it("рендерит 9 карточек с 9 inline SVG", () => {
    const html = buildFeatureGridHtml(true);
    expect(html.match(/<svg\b/g)?.length).toBe(9);
    expect(html.match(/class="pro-feature-title"/g)?.length).toBe(9);
    expect(html.match(/class="pro-feature"/g)?.length).toBe(9);
    expect(html.match(/<button type="button" class="pro-feature"/g)?.length).toBe(9);
    expect(html).toContain('data-feature="themes"');
    expect(html).toContain('data-feature="fonts"');
    expect(html).toContain('data-feature="epub"');
    expect(html).toContain('data-feature="pdf"');
    expect(html).toContain('data-feature="stats"');
    expect(html).toContain('data-feature="tts"');
    expect(html).toContain('data-feature="wiki"');
    expect(html).toContain('data-feature="replace"');
    expect(html).toContain('data-feature="versions"');
    expect(html).not.toContain('data-feature="tts" disabled');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('stroke="currentColor"');
    expect(html).not.toContain("pro-feature-warn");
    expect(html).not.toContain("unavailable");
  });

  it("переводит карточки на ru и en", () => {
    setLocale("ru", { persist: false });
    const ruHtml = buildFeatureGridHtml(true);
    expect(ruHtml).toContain("6 тем");
    expect(ruHtml).toContain("Чтение вслух");
    expect(ruHtml).toContain("Озвучка заметок и карточек");
    expect(ruHtml).toContain("Экспорт EPUB");
    expect(ruHtml).toContain("Справочник мира");
    expect(ruHtml).toContain("Термины и все упоминания");
    expect(ruHtml).toContain("Поиск и замена");
    expect(ruHtml).toContain("По всей книге, с отменой");
    expect(ruHtml).toContain("Варианты сцены");
    expect(ruHtml).toContain("Снимки блока и ветки");

    setLocale("en", { persist: false });
    const enHtml = buildFeatureGridHtml(true);
    expect(enHtml).toContain("6 themes");
    expect(enHtml).toContain("Read aloud");
    expect(enHtml).toContain("Speak notes and cards");
    expect(enHtml).toContain("EPUB export");
    expect(enHtml).toContain("World guide");
    expect(enHtml).toContain("Terms and all mentions");
    expect(enHtml).toContain("Find and replace");
    expect(enHtml).toContain("Whole book, with undo");
    expect(enHtml).toContain("Scene versions");
    expect(enHtml).toContain("Block and branch snapshots");
  });

  it("помечает карточку TTS при недоступном синтезе речи", () => {
    const html = buildFeatureGridHtml(false);
    expect(html).toContain('class="pro-feature unavailable"');
    expect(html).toContain("pro-feature-warn");
    expect(html).toContain("Недоступно на этом устройстве");
    expect(html).toContain('data-feature="tts" disabled');
    expect(html.match(/class="pro-feature-title"/g)?.length).toBe(9);
    expect(html.match(/<svg\b/g)?.length).toBe(9);
  });

  it("фильтрует расширения: главное меню, шторка заметки и карточка", () => {
    const open = (): void => {};
    menuExtensions.push(
      { icon: "🎨", label: () => "appearance", open },
      { icon: "📚", label: () => "export", open, inMenu: false },
      { icon: "📊", label: () => "stats", open, inMenu: false, inPage: true },
      { icon: "🔊", label: () => "tts", open, inMenu: false, inPage: true, inCard: true },
      { icon: "🗑", label: () => "other", open, inMenu: false },
    );
    expect(menuExtensionsFor("menu").map((e) => e.icon)).toEqual(["🎨"]);
    expect(menuExtensionsFor("page").map((e) => e.icon)).toEqual(["📊", "🔊"]);
    expect(menuExtensionsFor("card").map((e) => e.icon)).toEqual(["🔊"]);
  });

  it("installPro оставляет в главном меню только «Внешний вид и Pro» (#29)", async () => {
    stubStorage();
    await installPro({} as App);
    expect(menuExtensionsFor("menu").map((e) => e.icon)).toEqual(["🎨"]);
    for (const icon of ["📚", "📖", "🔁"]) {
      const ext = menuExtensions.find((e) => e.icon === icon);
      expect(ext?.inMenu, icon).toBe(false);
    }
    expect(menuExtensionsFor("page").map((e) => e.icon)).toEqual([
      "📊",
      "🔊",
      "📖",
      "🔁",
      "🎬",
    ]);
    expect(menuExtensionsFor("card").map((e) => e.icon)).toEqual(["🎬"]);
  });
});
