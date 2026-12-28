import { describe, expect, it } from "vitest";
import { findMatches, quoteAround, quoteHtml, replaceMatches } from "../src/pro/textMatch";

const exact = { caseSensitive: true, wholeWord: false };
const loose = { caseSensitive: false, wholeWord: false };
const word = { caseSensitive: false, wholeWord: true };

describe("textMatch: поиск и замена", () => {
  it("находит кириллицу без учёта регистра и учитывает регистр при точном режиме", () => {
    const text = "Лес и ЛЕС";
    expect(findMatches(text, "лес", loose)).toEqual([
      { start: 0, end: 3 },
      { start: 6, end: 9 },
    ]);
    expect(findMatches(text, "лес", exact)).toEqual([]);
    expect(findMatches(text, "ЛЕС", exact)).toEqual([{ start: 6, end: 9 }]);
  });

  it("режим целого слова не ловит «лес» внутри «лестница», но ловит «лес,»", () => {
    const text = "лестница и лес, ещё лес";
    const matches = findMatches(text, "лес", word);
    expect(matches).toHaveLength(2);
    for (const match of matches) {
      expect(text.slice(match.start, match.end)).toBe("лес");
    }
    expect(matches[0].start).toBe("лестница и ".length);
    expect(matches[1].start).toBe("лестница и лес, ещё ".length);
  });

  it("экранирует спецсимволы запроса C++ (a)", () => {
    const text = "Я люблю C++ (a) и всё";
    const matches = findMatches(text, "C++ (a)", loose);
    expect(matches).toHaveLength(1);
    expect(text.slice(matches[0].start, matches[0].end)).toBe("C++ (a)");
    expect(replaceMatches(text, "C++ (a)", "Rust", loose)).toEqual({
      text: "Я люблю Rust и всё",
      count: 1,
    });
  });

  it("замена с $& и $1 остаётся текстом, а не спецподстановкой regex", () => {
    const result = replaceMatches("кот и кот", "кот", "$&$1", loose);
    expect(result).toEqual({ text: "$&$1 и $&$1", count: 2 });
  });

  it("строка с İ и эмодзи не сдвигает индексы совпадений", () => {
    const text = "İ😀 кот 🔊 кот";
    const matches = findMatches(text, "кот", loose);
    expect(matches).toEqual([
      { start: 4, end: 7 },
      { start: 11, end: 14 },
    ]);
    expect(matches.map((m) => text.slice(m.start, m.end))).toEqual(["кот", "кот"]);
    expect(replaceMatches(text, "кот", "пёс", loose)).toEqual({
      text: "İ😀 пёс 🔊 пёс",
      count: 2,
    });
  });

  it("пустой запрос даёт пустой список и не меняет текст", () => {
    expect(findMatches("кот", "", loose)).toEqual([]);
    expect(replaceMatches("кот", "", "пёс", loose)).toEqual({ text: "кот", count: 0 });
  });

  it("quoteAround схлопывает пробелы и ставит многоточия, quoteHtml экранирует и выделяет hit", () => {
    const text = "начало\n\n  очень   длинный текст с котом внутри и хвостом";
    const match = findMatches(text, "кот", loose)[0];
    const quote = quoteAround(text, match, 4);
    expect(quote.before.startsWith("…")).toBe(true);
    expect(quote.hit).toBe("кот");
    expect(quote.after.endsWith("…")).toBe(true);
    expect(quoteHtml({ before: "<", hit: "&", after: ">" })).toBe(
      "&lt;<mark>&amp;</mark>&gt;",
    );
  });
});
