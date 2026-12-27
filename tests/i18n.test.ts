import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  detectLocale,
  en,
  getLocale,
  LOCALE_STORAGE_KEY,
  onLocaleChange,
  resolveLocale,
  ru,
  setLocale,
  t,
} from "../src/i18n";
import {
  EVERYDAY_SNIPPETS,
  SNIPPET_TEMPLATES,
  START_TEMPLATES,
  WRITER_BOOK_SECTIONS,
  WRITER_PRESETS,
  buildSnippetGraph,
  buildStartTemplate,
  buildWriterBookSections,
} from "../src/domain/templates";
import type { Book, Graph } from "../src/domain/types";
import { getMobileTourSteps } from "../src/ui/onboarding";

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

function installBrowser(opts: {
  storage?: MemoryStorage;
  language?: string;
  languages?: string[];
}): MemoryStorage {
  const storage = opts.storage ?? new MemoryStorage();
  const languages = opts.languages ?? (opts.language ? [opts.language] : []);
  vi.stubGlobal("window", { localStorage: storage });
  vi.stubGlobal("navigator", {
    language: opts.language ?? languages[0] ?? "",
    languages,
  });
  return storage;
}

function collectBookText(book: Book): string {
  const parts: string[] = [book.name];
  const walk = (graph: Graph): void => {
    for (const node of Object.values(graph.nodes)) {
      parts.push(node.text || "", node.pageTitle || "");
      for (const mark of node.termMarks || []) parts.push(mark.term);
      if (node.child) walk(node.child);
    }
  };
  walk(book.root);
  return parts.join("\n");
}

function collectGraphText(graph: Graph): string {
  const parts: string[] = [];
  for (const node of Object.values(graph.nodes)) {
    parts.push(node.text || "", node.pageTitle || "");
    for (const mark of node.termMarks || []) parts.push(mark.term);
  }
  return parts.join("\n");
}

const CYRILLIC = /[А-Яа-яЁё]/;

describe("Словарь i18n", () => {
  it("ru.ts и en.ts содержат идентичный набор ключей без пустых значений", () => {
    const ruKeys = Object.keys(ru).sort();
    const enKeys = Object.keys(en).sort();
    expect(enKeys).toEqual(ruKeys);

    for (const key of ruKeys) {
      expect((ru as Record<string, string>)[key].length, `ru: ${key}`).toBeGreaterThan(0);
      expect((en as Record<string, string>)[key].length, `en: ${key}`).toBeGreaterThan(0);
    }
  });

  it("английский словарь не содержит русского текста (кроме родного названия «Русский»)", () => {
    for (const [key, value] of Object.entries(en)) {
      if (key === "lang.ru") {
        expect(value).toBe("Русский");
        continue;
      }
      expect(CYRILLIC.test(value), `en.${key}: ${value}`).toBe(false);
    }
  });

  it("термин ° описан через выделение и долгое нажатие, без «через 🔗»", () => {
    for (const [key, value] of Object.entries(ru)) {
      expect(value, `ru.${key}`).not.toContain("через 🔗");
    }
    for (const [key, value] of Object.entries(en)) {
      expect(value, `en.${key}`).not.toContain("via 🔗");
    }

    expect(ru["page.link"]).toBe("° Связать");
    expect(en["page.link"]).toBe("° Link");
    expect(ru["tour.demoTerm"]).toContain("Идея°");
    expect(en["tour.demoTerm"]).toContain("Idea°");

    expect(ru["tour.step.terms.text"]).toContain("выдели");
    expect(ru["tour.step.terms.text"]).toContain("удерживай");
    expect(en["tour.step.terms.text"].toLowerCase()).toContain("select");
    expect(en["tour.step.terms.text"].toLowerCase()).toContain("hold");
  });
});

describe("Автоопределение локали", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    setLocale("ru", { persist: false });
  });

  it("resolveLocale: учитывает сохранённый выбор и языки системы", () => {
    expect(LOCALE_STORAGE_KEY).toBe("rizoma_locale");

    expect(resolveLocale("en", ["ru-RU"])).toBe("en");
    expect(resolveLocale("ru", ["en-US"])).toBe("ru");

    expect(resolveLocale(null, ["ru-RU"])).toBe("ru");
    expect(resolveLocale(null, ["ru"])).toBe("ru");
    expect(resolveLocale(null, ["be-BY"])).toBe("ru");
    expect(resolveLocale(null, ["kk-KZ"])).toBe("ru");
    expect(resolveLocale(null, ["uk-UA"])).toBe("ru");

    expect(resolveLocale(null, ["en-US"])).toBe("en");
    expect(resolveLocale(null, ["de-DE"])).toBe("en");
    expect(resolveLocale(null, ["fr"])).toBe("en");
    expect(resolveLocale(null, [])).toBe("ru");
    expect(resolveLocale(null, "")).toBe("ru");
    expect(resolveLocale("de", ["en-GB"])).toBe("en");
  });

  it("detectLocale: читает rizoma_locale из localStorage", () => {
    const storage = installBrowser({ language: "ru-RU" });
    storage.setItem(LOCALE_STORAGE_KEY, "en");
    expect(detectLocale()).toBe("en");

    storage.setItem(LOCALE_STORAGE_KEY, "ru");
    expect(detectLocale()).toBe("ru");
  });

  it("detectLocale: при первом запуске определяет язык по navigator.languages/language", () => {
    installBrowser({ languages: ["ru-RU", "en-US"] });
    expect(detectLocale()).toBe("ru");

    installBrowser({ languages: ["en-US", "ru-RU"] });
    expect(detectLocale()).toBe("en");

    installBrowser({ language: "ru" });
    expect(detectLocale()).toBe("ru");

    installBrowser({ language: "de-DE" });
    expect(detectLocale()).toBe("en");
  });

  it("setLocale сохраняет выбор в localStorage и уведомляет подписчиков", () => {
    const storage = installBrowser({ language: "ru-RU" });
    setLocale("ru", { persist: false });
    const seen: string[] = [];
    const unsubscribe = onLocaleChange((locale) => seen.push(locale));

    setLocale("en");
    expect(getLocale()).toBe("en");
    expect(storage.getItem(LOCALE_STORAGE_KEY)).toBe("en");
    expect(seen).toEqual(["en"]);

    setLocale("en");
    expect(seen).toEqual(["en"]);

    setLocale("ru");
    expect(storage.getItem(LOCALE_STORAGE_KEY)).toBe("ru");
    expect(seen).toEqual(["en", "ru"]);

    unsubscribe();
    setLocale("en");
    expect(seen).toEqual(["en", "ru"]);
  });
});

describe("Подстановка параметров в t()", () => {
  beforeEach(() => {
    installBrowser({ language: "ru-RU" });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setLocale("ru", { persist: false });
  });

  it("подставляет значения параметров на русском и английском", () => {
    setLocale("ru", { persist: false });
    expect(t("multiTools.selected", { count: 3 })).toBe("Выбрано: 3");
    expect(t("menu.blockTitle", { num: 7, book: "Роман" })).toBe("Блок #7 · Роман");

    setLocale("en", { persist: false });
    expect(t("multiTools.selected", { count: 3 })).toBe("Selected: 3");
    expect(t("page.counterWords", { count: 42 })).toBe("42 words");
    expect(t("tour.stepIndicator", { current: 2, total: 5 })).toBe("Step 2 of 5");
  });

  it("не заменяет отсутствующий параметр и корректно подставляет нули", () => {
    setLocale("en", { persist: false });
    expect(t("multiTools.selected")).toBe("Selected: {count}");
    expect(t("multiTools.selected", { count: 0 })).toBe("Selected: 0");
    expect(t("books.stats", { count: 1, chars: 0 })).toBe("1 blocks · 0 chars");
  });
});

describe("Шаблоны и заготовки на английском языке", () => {
  afterEach(() => {
    setLocale("ru", { persist: false });
  });

  it("метаданные стартовых шаблонов, пресетов и заготовок переводятся", () => {
    setLocale("en", { persist: false });

    expect(START_TEMPLATES.map((tpl) => tpl.name)).toEqual([
      "Blank sheet",
      "Book / Screenplay",
      "Personal diary and notes",
      "Novel",
    ]);
    expect(WRITER_PRESETS.map((preset) => preset.name)).toEqual([
      "Character",
      "Location / World",
      "Chapter / Scene",
      "Story arc",
    ]);
    expect(EVERYDAY_SNIPPETS.map((snippet) => snippet.name)).toEqual([
      "Shopping list",
      "Task plan / Renovation",
      "Daily note",
    ]);
    expect(SNIPPET_TEMPLATES).toHaveLength(7);
    expect(WRITER_BOOK_SECTIONS.map((section) => section.name)).toEqual([
      "Characters",
      "Locations and world",
      "Story arc",
      "Chapter 1 / Scene",
    ]);
  });

  it("buildStartTemplate создаёт разделы с английскими текстами без кириллицы", () => {
    setLocale("en", { persist: false });

    const diary = buildStartTemplate("diary");
    expect(diary.name).toBe("Personal diary and notes");
    const diaryText = collectBookText(diary);
    expect(diaryText).toContain("Mood — what do I feel?");
    expect(diaryText).toContain("Mood");
    expect(diaryText).toContain("Thoughts");
    expect(CYRILLIC.test(diaryText)).toBe(false);

    const writerBook = buildStartTemplate("writer_book");
    expect(writerBook.name).toBe("Book / Screenplay");
    const writerText = collectBookText(writerBook);
    expect(writerText).toContain("Characters");
    expect(writerText).toContain("Scene goal");
    expect(CYRILLIC.test(writerText)).toBe(false);

    for (const meta of START_TEMPLATES) {
      const book = buildStartTemplate(meta.id);
      expect(CYRILLIC.test(collectBookText(book)), meta.id).toBe(false);
    }

    const sections = buildWriterBookSections();
    expect(sections.map((b) => b.name)).toEqual([
      "Characters",
      "Locations and world",
      "Story arc",
      "Chapter 1 / Scene",
    ]);
    for (const section of sections) {
      expect(CYRILLIC.test(collectBookText(section)), section.name).toBe(false);
    }
  });

  it("buildSnippetGraph генерирует все заготовки на английском без кириллицы", () => {
    setLocale("en", { persist: false });
    for (const meta of SNIPPET_TEMPLATES) {
      const graph = buildSnippetGraph(meta.id, "b-en");
      expect(meta.name.length).toBeGreaterThan(0);
      expect(CYRILLIC.test(collectGraphText(graph)), meta.id).toBe(false);
    }

    const shopping = buildSnippetGraph("shopping", "b-en");
    const shoppingText = collectGraphText(shopping);
    expect(shoppingText).toContain("Groceries");
    expect(shoppingText).toContain("Household");
    expect(shoppingText).toContain("Shopping list");
  });

  it("шаги мобильного обучения используют выбранный язык", () => {
    setLocale("en", { persist: false });
    const steps = getMobileTourSteps();
    expect(steps).toHaveLength(5);
    expect(steps[0].title).toContain("Rizoma");
    expect(steps[4].text).toContain("Idea°");
    expect(steps[4].text).toContain("Hero°");
    expect(steps[4].text.toLowerCase()).toContain("select");
    expect(steps[4].text.toLowerCase()).toContain("hold");
    for (const step of steps) {
      expect(CYRILLIC.test(step.title + " " + step.text), step.id).toBe(false);
    }

    setLocale("ru", { persist: false });
    const ruSteps = getMobileTourSteps();
    expect(ruSteps[4].text).toContain("Идея°");
    expect(ruSteps[4].text).toContain("Герой°");
  });
});
