import { describe, expect, it } from "vitest";
import type { Book, Node } from "../src/domain/types";
import {
  escapeXml,
  renderBookBodyHtml,
  renderBookHtml,
  renderBookPreviewHtml,
  sanitizeXmlText,
} from "../src/pro/export/bookHtml";
import { buildEpub } from "../src/pro/export/epub";
import { crc32, zipStore } from "../src/pro/export/zip";

interface ZipEntry {
  name: string;
  data: Uint8Array;
  method: number;
  flags: number;
  crc: number;
  size: number;
  extraLen: number;
}

function parseStoredZip(bytes: Uint8Array): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  const entries: ZipEntry[] = [];
  let offset = 0;
  while (offset + 30 <= bytes.length && view.getUint32(offset, true) === 0x04034b50) {
    const flags = view.getUint16(offset + 6, true);
    const method = view.getUint16(offset + 8, true);
    const crc = view.getUint32(offset + 14, true);
    const compSize = view.getUint32(offset + 18, true);
    const size = view.getUint32(offset + 22, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const name = decoder.decode(bytes.subarray(offset + 30, offset + 30 + nameLen));
    const dataStart = offset + 30 + nameLen + extraLen;
    const data = bytes.subarray(dataStart, dataStart + compSize);
    entries.push({ name, data, method, flags, crc, size, extraLen });
    offset = dataStart + compSize;
  }
  return entries;
}

function text(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

function makeNode(partial: Partial<Node> & { id: string; num: number; text: string }): Node {
  return {
    x: 0,
    y: 0,
    w: 200,
    h: 100,
    ...partial,
  };
}

function makeBook(): Book {
  const hero = makeNode({
    id: "hero",
    num: 3,
    text: "Герой истории",
    pageTitle: "Герой",
    type: "page",
  });
  const sub = makeNode({
    id: "sub",
    num: 4,
    text: "Вложенный блок",
    child: {
      nodes: {
        deep: makeNode({ id: "deep", num: 5, text: "Глубокий блок" }),
      },
      edges: [],
    },
  });
  const ch1 = makeNode({
    id: "ch1",
    num: 1,
    text: "Глава \u0001 с Герой & Чужой & Пропавший <тест>",
    pageTitle: "Глава <1> & начало",
    type: "page",
    termMarks: [
      {
        term: "Герой",
        targetBookId: "book-1",
        targetPath: [],
        targetNodeId: "hero",
      },
      {
        term: "Чужой",
        targetBookId: "other-book",
        targetPath: [],
        targetNodeId: "hero",
      },
      {
        term: "Пропавший",
        targetBookId: "book-1",
        targetPath: [],
        targetNodeId: "missing",
      },
    ],
    child: { nodes: { sub }, edges: [] },
  });
  const ch2 = makeNode({
    id: "ch2",
    num: 2,
    text: "Вторая глава",
    pageTitle: "Глава 2",
    type: "page",
    child: { nodes: { hero }, edges: [] },
  });
  return {
    id: "book-1",
    name: "Книга & <Тест>",
    root: { nodes: { ch1, ch2 }, edges: [] },
    nextNum: 6,
    status: "progress",
    pinnedEmojis: [],
  };
}

describe("CRC32 и ZIP", () => {
  it("CRC32 для 123456789 равен cbf43926", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
    expect(crc32("123456789")).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });

  it("zipStore сохраняет порядок, метод STORE и байты без изменений", () => {
    const first = new TextEncoder().encode("first");
    const second = new Uint8Array([0x00, 0xff, 0x10, 0x80]);
    const zip = zipStore([
      { name: "a.txt", data: first },
      { name: "dir/b.bin", data: second },
    ]);
    const entries = parseStoredZip(zip);
    expect(entries.map((e) => e.name)).toEqual(["a.txt", "dir/b.bin"]);
    for (const entry of entries) {
      expect(entry.method).toBe(0);
      expect(entry.size).toBe(entry.data.length);
      expect(entry.crc).toBe(crc32(entry.data));
    }
    expect(Array.from(entries[0].data)).toEqual(Array.from(first));
    expect(Array.from(entries[1].data)).toEqual(Array.from(second));
  });
});

describe("Экранирование XML", () => {
  it("удаляет недопустимые управляющие символы и экранирует & < > кавычки", () => {
    expect(sanitizeXmlText("a\u0000b\u0008c\u000bd\te\nf\rg")).toBe("abcd\te\nf\rg");
    expect(escapeXml(`<a href="x">Tom & 'Jerry'</a>`)).toBe(
      "&lt;a href=&quot;x&quot;&gt;Tom &amp; &#39;Jerry&#39;&lt;/a&gt;",
    );
    expect(escapeXml("Привет, мир")).toBe("Привет, мир");
  });
});

describe("EPUB 3", () => {
  it("mimetype первый, без сжатия и с корректным CRC32", () => {
    const epub = buildEpub(makeBook(), "ru", new Date("2026-12-27T10:00:00Z"));
    const entries = parseStoredZip(epub);
    expect(entries.length).toBeGreaterThan(5);
    expect(entries[0].name).toBe("mimetype");
    expect(entries[0].method).toBe(0);
    expect(entries[0].extraLen).toBe(0);
    expect(text(entries[0].data)).toBe("application/epub+zip");
    expect(entries[0].crc).toBe(crc32(entries[0].data));
    const view = new DataView(epub.buffer, epub.byteOffset, epub.byteLength);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    expect(view.getUint16(8, true)).toBe(0);
  });

  it("содержит container, content.opf, вложенный nav.xhtml и по XHTML на корневой блок", () => {
    const book = makeBook();
    const epub = buildEpub(book, "ru", new Date("2026-12-27T10:00:00Z"));
    const entries = parseStoredZip(epub);
    const byName = new Map(entries.map((e) => [e.name, e]));
    expect(byName.has("META-INF/container.xml")).toBe(true);
    expect(byName.has("OEBPS/content.opf")).toBe(true);
    expect(byName.has("OEBPS/nav.xhtml")).toBe(true);
    expect(byName.has("OEBPS/style.css")).toBe(true);
    expect(byName.has("OEBPS/text/chapter-001.xhtml")).toBe(true);
    expect(byName.has("OEBPS/text/chapter-002.xhtml")).toBe(true);
    expect(byName.has("OEBPS/text/chapter-003.xhtml")).toBe(false);

    const opf = text(byName.get("OEBPS/content.opf")!.data);
    expect(opf).toContain('version="3.0"');
    expect(opf).toContain('properties="nav"');
    expect(opf).toContain("href=\"text/chapter-001.xhtml\"");
    expect(opf).toContain("href=\"text/chapter-002.xhtml\"");
    expect(opf).toContain("dcterms:modified\">2026-12-27T10:00:00Z");

    const container = text(byName.get("META-INF/container.xml")!.data);
    expect(container).toContain('full-path="OEBPS/content.opf"');

    const nav = text(byName.get("OEBPS/nav.xhtml")!.data);
    expect(nav).toContain("epub:type=\"toc\"");
    expect(nav).toContain("text/chapter-001.xhtml#b-ch1");
    expect(nav).toContain("text/chapter-001.xhtml#b-sub");
    expect(nav).toContain("text/chapter-001.xhtml#b-deep");
    expect((nav.match(/<ol>/g) || []).length).toBeGreaterThanOrEqual(3);

    const ch1 = text(byName.get("OEBPS/text/chapter-001.xhtml")!.data);
    expect(ch1).toContain("<h1 id=\"b-ch1\">Глава &lt;1&gt; &amp; начало</h1>");
    expect(ch1).toContain("<h2 id=\"b-sub\">Вложенный блок</h2>");
    expect(ch1).toContain("<h3 id=\"b-deep\">Глубокий блок</h3>");
    expect(ch1).toContain("</a> &amp; Чужой &amp; Пропавший &lt;тест&gt;");
    expect(ch1).not.toContain("\u0001");
    const ch2 = text(byName.get("OEBPS/text/chapter-002.xhtml")!.data);
    expect(ch2).toContain("<h1 id=\"b-ch2\">Глава 2</h1>");
  });

  it("экранирует XML в названии книги и метаданных", () => {
    const epub = buildEpub(makeBook(), "en", new Date("2026-12-27T10:00:00Z"));
    const byName = new Map(parseStoredZip(epub).map((e) => [e.name, e]));
    const opf = text(byName.get("OEBPS/content.opf")!.data);
    expect(opf).toContain("<dc:title>Книга &amp; &lt;Тест&gt;</dc:title>");
    expect(opf).toContain("<dc:language>en</dc:language>");
    const nav = text(byName.get("OEBPS/nav.xhtml")!.data);
    expect(nav).toContain("<title>Книга &amp; &lt;Тест&gt;</title>");
  });

  it("метки внутри книги становятся ссылками, на другие книги остаются текстом", () => {
    const epub = buildEpub(makeBook(), "ru", new Date("2026-12-27T10:00:00Z"));
    const byName = new Map(parseStoredZip(epub).map((e) => [e.name, e]));
    const ch1 = text(byName.get("OEBPS/text/chapter-001.xhtml")!.data);
    expect(ch1).toContain(
      '<a class="term-mark" href="chapter-002.xhtml#b-hero">Герой</a>',
    );
    expect(ch1).toContain("Чужой");
    expect(ch1).not.toContain('<a class="term-mark" href="chapter-002.xhtml#b-hero">Чужой</a>');
    expect(ch1).not.toContain("<a class=\"term-mark\" href=\"chapter-002.xhtml#b-hero\">Пропавший</a>");
    expect(ch1).toContain("Пропавший");
  });

  it("все относительные ссылки ведут на существующие файлы и якоря", () => {
    const epub = buildEpub(makeBook(), "ru", new Date("2026-12-27T10:00:00Z"));
    const entries = parseStoredZip(epub);
    const byName = new Map(entries.map((e) => [e.name, text(e.data)]));
    const hrefRe = /href="([^"]+)"/g;
    let checked = 0;
    for (const [name, content] of byName) {
      if (!name.endsWith(".xhtml")) continue;
      let match: RegExpExecArray | null;
      while ((match = hrefRe.exec(content))) {
        const href = match[1];
        if (href.endsWith(".css")) {
          const target = name.includes("/text/")
            ? "OEBPS/style.css"
            : "OEBPS/" + href;
          expect(byName.has(target), `${name} -> ${href}`).toBe(true);
          checked++;
          continue;
        }
        if (href.startsWith("http") || href.startsWith("mailto:")) continue;
        const [filePart, anchor] = href.split("#");
        let targetName = name.startsWith("OEBPS/text/")
          ? "OEBPS/text/" + filePart
          : "OEBPS/" + filePart;
        if (!filePart) targetName = name;
        expect(byName.has(targetName), `${name} -> ${href}`).toBe(true);
        if (anchor) {
          expect(byName.get(targetName), `${name} -> ${href}`).toContain(
            'id="' + anchor + '"',
          );
        }
        checked++;
      }
      hrefRe.lastIndex = 0;
    }
    expect(checked).toBeGreaterThan(0);
  });

  it("пустая книга не падает и даёт валидный минимальный EPUB", () => {
    const empty: Book = {
      id: "empty-book",
      name: "Пустая",
      root: { nodes: {}, edges: [] },
      nextNum: 1,
      status: "progress",
      pinnedEmojis: [],
    };
    const epub = buildEpub(empty, "ru", new Date("2026-12-27T10:00:00Z"));
    const entries = parseStoredZip(epub);
    const names = entries.map((e) => e.name);
    expect(names[0]).toBe("mimetype");
    expect(names).toEqual([
      "mimetype",
      "META-INF/container.xml",
      "OEBPS/content.opf",
      "OEBPS/nav.xhtml",
      "OEBPS/style.css",
    ]);
    const byName = new Map(entries.map((e) => [e.name, text(e.data)]));
    expect(byName.get("OEBPS/nav.xhtml")).toContain("<ol></ol>");
    expect(byName.get("OEBPS/content.opf")).toContain('<itemref idref="nav"/>');
  });
});

describe("HTML для печати и превью", () => {
  it("renderBookHtml содержит printRoot, заголовки и ссылки на якоря терминов", () => {
    const html = renderBookHtml(makeBook());
    expect(html).toContain('id="printRoot"');
    expect(html).toContain("Книга &amp; &lt;Тест&gt;");
    expect(html).toContain('<a class="term-mark" href="#b-hero">Герой</a>');
    expect(html).toContain('id="b-hero"');
    expect(html).toContain("Глава &lt;1&gt; &amp; начало");
    expect(html).not.toContain("\u0001");
  });

  it("превью показывает только первую главу и не оставляет битых ссылок", () => {
    const html = renderBookPreviewHtml(makeBook());
    expect(html).toContain("Глава &lt;1&gt; &amp; начало");
    expect(html).not.toContain("Глава 2");
    expect(html).not.toContain('href="#b-hero"');
  });
});

describe("Заголовок как первая строка текста (#25)", () => {
  function bookWithNode(node: Node): Book {
    return {
      id: "book-title",
      name: "Книга",
      root: { nodes: { [node.id]: node }, edges: [] },
      nextNum: 2,
      status: "progress",
      pinnedEmojis: [],
    };
  }

  function singleNodeBook(partial: Partial<Node> & { text: string }): Book {
    return bookWithNode(makeNode({ id: "n1", num: 1, ...partial }));
  }

  function epubChapter(book: Book): string {
    const epub = buildEpub(book, "ru", new Date("2026-12-27T10:00:00Z"));
    const entry = parseStoredZip(epub).find((e) => e.name === "OEBPS/text/chapter-001.xhtml");
    return text(entry!.data);
  }

  it("одна строка становится только заголовком h1 без лишнего абзаца", () => {
    const book = singleNodeBook({ text: "Заголовок" });
    for (const html of [
      epubChapter(book),
      renderBookHtml(book),
      renderBookBodyHtml(book),
      renderBookPreviewHtml(book),
    ]) {
      expect(html).toContain('<h1 id="b-n1">Заголовок</h1>');
      expect(html).not.toContain("<p>Заголовок</p>");
    }
  });

  it("две строки дают h1 и один абзац без повтора заголовка", () => {
    const book = singleNodeBook({ text: "Заголовок\nТело заметки" });
    for (const html of [
      epubChapter(book),
      renderBookHtml(book),
      renderBookBodyHtml(book),
      renderBookPreviewHtml(book),
    ]) {
      expect(html).toContain('<h1 id="b-n1">Заголовок</h1>');
      expect(html).toContain("<p>Тело заметки</p>");
      expect(html).not.toContain("<p>Заголовок</p>");
    }
  });

  it("ссылка термина в заголовке сохраняется как ссылка, а не текст", () => {
    const target = makeNode({ id: "target", num: 2, text: "Цель", pageTitle: "Цель" });
    const source = makeNode({
      id: "source",
      num: 1,
      text: "Герой\nОбычный текст",
      termMarks: [
        { term: "Герой", targetBookId: "book-title", targetPath: [], targetNodeId: "target" },
      ],
    });
    const book: Book = {
      id: "book-title",
      name: "Книга",
      root: {
        nodes: { source, target },
        edges: [],
      },
      nextNum: 3,
      status: "progress",
      pinnedEmojis: [],
    };
    const chapter = epubChapter(book);
    expect(chapter).toContain(
      '<h1 id="b-source"><a class="term-mark" href="chapter-002.xhtml#b-target">Герой</a></h1>',
    );
    expect(chapter).toContain("<p>Обычный текст</p>");
    expect(chapter).not.toContain("<p>Герой</p>");
  });

  it("отличный pageTitle оставляет тело целиком", () => {
    const book = singleNodeBook({ text: "Первая строка\nВторая строка", pageTitle: "Название" });
    for (const html of [
      epubChapter(book),
      renderBookHtml(book),
      renderBookBodyHtml(book),
      renderBookPreviewHtml(book),
    ]) {
      expect(html).toContain('<h1 id="b-n1">Название</h1>');
      expect(html).toContain("<p>Первая строка</p>");
      expect(html).toContain("<p>Вторая строка</p>");
    }
  });
});
