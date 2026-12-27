import type { Locale } from "../../i18n";
import type { Book, TermMark } from "../../domain/types";
import {
  buildAnchorIndex,
  collectBookChapters,
  escapeXml,
  renderChapterContent,
  sanitizeXmlText,
} from "./bookHtml";
import type { BookChapter, ChapterNode, TermLinkResolver } from "./bookHtml";
import { zipStore } from "./zip";

const EPUB_STYLE = `body { font-family: Georgia, "Times New Roman", serif; line-height: 1.55; margin: 0 auto; max-width: 40em; padding: 1em; }
h1, h2, h3, h4, h5, h6 { line-height: 1.25; margin: 1.2em 0 .5em; }
p { margin: 0 0 .75em; }
a.term-mark { color: #1a4f9c; }
`;

function bookTitle(book: Book): string {
  return sanitizeXmlText(book.name || "").trim() || "Rizoma";
}

function bookIdentifier(book: Book): string {
  const raw = sanitizeXmlText(book.id || "").trim() || "rizoma-book";
  return "urn:rizoma:" + raw;
}

function formatModified(date: Date): string {
  const when = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  return when.toISOString().replace(/\.\d{3}Z$/, "Z");
}

function renderContainerXml(): string {
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">\n' +
    "  <rootfiles>\n" +
    '    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>\n' +
    "  </rootfiles>\n" +
    "</container>\n"
  );
}

interface TocNode {
  entry: ChapterNode;
  children: TocNode[];
}

function buildTocTree(nodes: ChapterNode[]): TocNode[] {
  const roots: TocNode[] = [];
  const stack: TocNode[] = [];
  for (const entry of nodes) {
    const item: TocNode = { entry, children: [] };
    while (stack.length && stack[stack.length - 1].entry.depth >= entry.depth) stack.pop();
    if (stack.length) stack[stack.length - 1].children.push(item);
    else roots.push(item);
    stack.push(item);
  }
  return roots;
}

function renderTocList(items: TocNode[], chapter: BookChapter): string {
  const lines: string[] = ["<ol>"];
  for (const item of items) {
    const href = "text/" + chapter.fileName + "#" + item.entry.anchorId;
    lines.push(
      '<li><a href="' +
        escapeXml(href) +
        '">' +
        escapeXml(item.entry.title) +
        "</a>" +
        (item.children.length ? "\n" + renderTocList(item.children, chapter) : "") +
        "</li>",
    );
  }
  lines.push("</ol>");
  return lines.join("\n");
}

function renderNavXhtml(book: Book, chapters: BookChapter[], locale: Locale): string {
  // Несколько корневых блоков: каждый получает свой вложенный список,
  // чтобы навигация оставалась валидной XHTML-структурой.
  let tocBody = "";
  if (chapters.length === 1) {
    tocBody = renderTocList(buildTocTree(chapters[0].nodes), chapters[0]);
  } else if (chapters.length > 1) {
    const items: string[] = [];
    for (const chapter of chapters) {
      const tree = buildTocTree(chapter.nodes);
      const root = tree[0];
      if (!root) continue;
      const href = "text/" + chapter.fileName + "#" + root.entry.anchorId;
      items.push(
        '<li><a href="' +
          escapeXml(href) +
          '">' +
          escapeXml(root.entry.title) +
          "</a>" +
          (root.children.length
            ? "\n" + renderTocList(root.children, chapter)
            : "") +
          "</li>",
      );
    }
    tocBody = "<ol>\n" + items.join("\n") + "\n</ol>";
  } else {
    tocBody = "<ol></ol>";
  }
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    "<!DOCTYPE html>\n" +
    '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="' +
    escapeXml(locale) +
    '" lang="' +
    escapeXml(locale) +
    '">\n' +
    "<head>\n" +
    '<meta charset="utf-8"/>\n' +
    "<title>" +
    escapeXml(bookTitle(book)) +
    "</title>\n" +
    '<link rel="stylesheet" type="text/css" href="style.css"/>\n' +
    "</head>\n" +
    "<body>\n" +
    '<nav epub:type="toc" id="toc">\n' +
    "<h1>" +
    escapeXml(bookTitle(book)) +
    "</h1>\n" +
    tocBody +
    "\n</nav>\n" +
    "</body>\n" +
    "</html>\n"
  );
}

function renderChapterXhtml(
  chapter: BookChapter,
  linkFor: TermLinkResolver,
  locale: Locale,
): string {
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    "<!DOCTYPE html>\n" +
    '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="' +
    escapeXml(locale) +
    '" lang="' +
    escapeXml(locale) +
    '">\n' +
    "<head>\n" +
    '<meta charset="utf-8"/>\n' +
    "<title>" +
    escapeXml(chapter.title) +
    "</title>\n" +
    '<link rel="stylesheet" type="text/css" href="../style.css"/>\n' +
    "</head>\n" +
    "<body>\n" +
    '<section class="book-chapter" id="' +
    escapeXml(chapter.id) +
    '" epub:type="chapter">\n' +
    renderChapterContent(chapter, linkFor) +
    "\n</section>\n" +
    "</body>\n" +
    "</html>\n"
  );
}

function renderContentOpf(
  book: Book,
  chapters: BookChapter[],
  locale: Locale,
  modified: Date,
): string {
  const items: string[] = [
    '    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    '    <item id="style" href="style.css" media-type="text/css"/>',
  ];
  for (const chapter of chapters) {
    items.push(
      '    <item id="' +
        escapeXml(chapter.id) +
        '" href="text/' +
        escapeXml(chapter.fileName) +
        '" media-type="application/xhtml+xml"/>',
    );
  }
  const spine: string[] = [];
  for (const chapter of chapters) {
    spine.push('    <itemref idref="' + escapeXml(chapter.id) + '"/>');
  }
  if (!spine.length) spine.push('    <itemref idref="nav"/>');
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id" xml:lang="' +
    escapeXml(locale) +
    '">\n' +
    '  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">\n' +
    '    <dc:identifier id="pub-id">' +
    escapeXml(bookIdentifier(book)) +
    "</dc:identifier>\n" +
    "    <dc:title>" +
    escapeXml(bookTitle(book)) +
    "</dc:title>\n" +
    "    <dc:language>" +
    escapeXml(locale) +
    "</dc:language>\n" +
    '    <meta property="dcterms:modified">' +
    escapeXml(formatModified(modified)) +
    "</meta>\n" +
    "  </metadata>\n" +
    "  <manifest>\n" +
    items.join("\n") +
    "\n  </manifest>\n" +
    "  <spine>\n" +
    spine.join("\n") +
    "\n  </spine>\n" +
    "</package>\n"
  );
}

/** Собрать EPUB 3 (ZIP без сжатия, `mimetype` первым файлом). */
export function buildEpub(book: Book, locale: Locale, modified: Date = new Date()): Uint8Array {
  const encoder = new TextEncoder();
  const chapters = collectBookChapters(book);
  const anchors = buildAnchorIndex(chapters);
  const linkFor: TermLinkResolver = (mark: TermMark) => {
    if (mark.targetBookId !== book.id) return null;
    const target = anchors.get(mark.targetNodeId);
    if (!target) return null;
    return target.fileName + "#" + target.anchorId;
  };

  const files: Array<{ name: string; data: Uint8Array }> = [
    { name: "mimetype", data: encoder.encode("application/epub+zip") },
    { name: "META-INF/container.xml", data: encoder.encode(renderContainerXml()) },
    {
      name: "OEBPS/content.opf",
      data: encoder.encode(renderContentOpf(book, chapters, locale, modified)),
    },
    {
      name: "OEBPS/nav.xhtml",
      data: encoder.encode(renderNavXhtml(book, chapters, locale)),
    },
    { name: "OEBPS/style.css", data: encoder.encode(EPUB_STYLE) },
  ];
  for (const chapter of chapters) {
    files.push({
      name: "OEBPS/text/" + chapter.fileName,
      data: encoder.encode(renderChapterXhtml(chapter, linkFor, locale)),
    });
  }
  return zipStore(files);
}
