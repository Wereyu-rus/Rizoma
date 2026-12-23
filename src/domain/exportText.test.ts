import { describe, expect, it } from "vitest";
import {
  buildBookMarkdown,
  buildBookText,
  buildNoteMarkdown,
  buildNoteText,
  sanitizeFileName,
} from "./exportText";
import type { Book, Node } from "./types";

function makeBook(): Book {
  const root: Book["root"] = {
    nodes: {
      n1: {
        id: "n1",
        num: 1,
        text: "Первая глава\nСюжет завязывается",
        x: 0,
        y: 0,
        w: 240,
        h: 56,
      },
      n2: {
        id: "n2",
        num: 2,
        text: "Заметка героя",
        x: 0,
        y: 0,
        w: 252,
        h: 84,
        type: "page",
        pageTitle: "Протагонист",
        child: {
          nodes: {
            n3: {
              id: "n3",
              num: 3,
              text: "Вложенная сцена",
              x: 0,
              y: 0,
              w: 240,
              h: 56,
            },
          },
          edges: [],
        },
      },
    },
    edges: [{ from: "n1", to: "n2" }],
  };
  return {
    id: "b1",
    name: "Мой роман",
    root,
    nextNum: 4,
    status: "progress",
    pinnedEmojis: [],
  };
}

describe("exportText", () => {
  it("строит иерархический .txt с вложенностью", () => {
    const txt = buildBookText(makeBook());
    expect(txt).toContain("РАЗДЕЛ: Мой роман");
    expect(txt).toContain("§1 · Первая глава");
    expect(txt).toContain("Сюжет завязывается");
    expect(txt).toContain("§2 · Протагонист");
    expect(txt).toContain("§3 · Вложенная сцена");
  });

  it("строит .md с заголовками по глубине", () => {
    const md = buildBookMarkdown(makeBook());
    expect(md).toContain("# Мой роман");
    expect(md).toContain("## §1 Первая глава");
    expect(md).toContain("## §2 Протагонист");
    expect(md).toContain("### §3 Вложенная сцена");
  });

  it("экспортирует отдельную заметку в .txt и .md", () => {
    const node: Node = {
      id: "n2",
      num: 2,
      text: "Текст заметки",
      x: 0,
      y: 0,
      w: 252,
      h: 84,
      type: "page",
      pageTitle: "Протагонист",
    };
    expect(buildNoteText(node)).toContain("Протагонист");
    expect(buildNoteText(node)).toContain("Текст заметки");
    expect(buildNoteMarkdown(node)).toBe("# Протагонист\n\nТекст заметки");
  });

  it("санитизирует имя файла", () => {
    expect(sanitizeFileName('роман: "мой"?')).toBe("роман_ _мой__");
    expect(sanitizeFileName("CON")).toBe("_CON");
    expect(sanitizeFileName("con.txt")).toBe("_con.txt");
    expect(sanitizeFileName("LPT1")).toBe("_LPT1");
    expect(sanitizeFileName("имя... ")).toBe("имя");
    expect(sanitizeFileName("   ...  ")).toBe("rizoma");
    expect(sanitizeFileName("Глава 🌱\nвторая строка")).toBe("Глава 🌱 вторая строка");
    expect(sanitizeFileName("a".repeat(200)).length).toBe(120);
  });
});
