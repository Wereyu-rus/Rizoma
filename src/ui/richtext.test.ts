import { describe, expect, it } from "vitest";
import type { Node as DomainNode, TermMark } from "../domain/types";
import { buildRichHtml, extractPlainText } from "./richtext";

/** Минимальная DOM-модель без jsdom: покрывает только то, что читает extractPlainText. */
interface FakeNode {
  nodeType: number;
  nodeValue?: string | null;
  tagName?: string;
  childNodes: FakeNode[];
}

function txt(value: string): FakeNode {
  return { nodeType: 3, nodeValue: value, childNodes: [] };
}

function el(tag: string, ...children: FakeNode[]): FakeNode {
  return { nodeType: 1, tagName: tag.toUpperCase(), childNodes: children };
}

function asDom(n: FakeNode): Node {
  return n as unknown as Node;
}

function mark(term: string): TermMark {
  return { term, targetBookId: "b1", targetPath: [], targetNodeId: "n2" };
}

function pageNode(termMarks: TermMark[] | null): DomainNode {
  return { id: "n1", num: 1, text: "", x: 0, y: 0, w: 240, h: 56, termMarks };
}

describe("buildRichHtml", () => {
  it("превращает переносы строк в <br> (без меток)", () => {
    expect(buildRichHtml("строка1\nстрока2", null)).toBe("строка1<br>строка2");
  });

  it("сохраняет пустые строки как соседние <br>", () => {
    expect(buildRichHtml("a\n\nb", null)).toBe("a<br><br>b");
  });

  it("экранирует спецсимволы и переносы строки", () => {
    expect(buildRichHtml("x<&y\nz", null)).toBe("x&lt;&amp;y<br>z");
  });

  it("возвращает пустую строку для пустого текста", () => {
    expect(buildRichHtml("", null)).toBe("");
  });

  it("вставляет <br> между метками-терминами и подсвечивает все вхождения", () => {
    const html = buildRichHtml("герой идёт\nвторой герой", pageNode([mark("герой")]));
    expect(html).toContain("идёт<br>второй");
    expect(html.match(/class="term-mark"/g)).toHaveLength(2);
    expect(html).toContain('data-mark-idx="0"');
    expect(html).toContain("contenteditable=\"false\"");
  });
});

describe("extractPlainText", () => {
  it("превращает <br> в \\n", () => {
    const dom = el("div", txt("строка1"), el("br"), txt("строка2"));
    expect(extractPlainText(asDom(dom))).toBe("строка1\nстрока2");
  });

  it("превращает блочные <div> (defaultParagraphSeparator) в \\n", () => {
    const dom = el("div", el("div", txt("строка1")), el("div", txt("строка2")));
    expect(extractPlainText(asDom(dom))).toBe("строка1\nстрока2");
  });

  it("превращает блочные <p> в \\n", () => {
    const dom = el("div", el("p", txt("a")), el("p", txt("b")));
    expect(extractPlainText(asDom(dom))).toBe("a\nb");
  });

  it("сохраняет пустую строку (<div><br></div>) как двойной \\n", () => {
    const dom = el(
      "div",
      el("div", txt("строка1")),
      el("div", el("br")),
      el("div", txt("строка2")),
    );
    expect(extractPlainText(asDom(dom))).toBe("строка1\n\nстрока2");
  });

  it("заменяет NBSP на обычный пробел", () => {
    const dom = el("div", txt("a\u00a0b"));
    expect(extractPlainText(asDom(dom))).toBe("a b");
  });

  it("round-trip: HTML с меткой и <br> восстанавливает исходный текст", () => {
    const text = "строка1\nгерой\nстрока3";
    const html = buildRichHtml(text, pageNode([mark("герой")]));
    // Зеркалим DOM, который браузер построит из html (текст + <br> + span.term-mark).
    const dom = el(
      "div",
      txt("строка1"),
      el("br"),
      el("span", txt("герой")),
      el("br"),
      txt("строка3"),
    );
    expect(html).toContain("<br>");
    expect(extractPlainText(asDom(dom))).toBe(text);
  });
});
