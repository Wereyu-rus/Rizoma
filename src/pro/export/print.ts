import type { Book } from "../../domain/types";
import { renderBookBodyHtml } from "./bookHtml";

function cleanupPrintClasses(): void {
  if (typeof document === "undefined") return;
  document.documentElement.classList.remove("printing-book");
  if (document.body) document.body.classList.remove("printing-book");
}

/**
 * Печать / экспорт в PDF через системный диалог браузера/WebView.
 * Содержимое книги кладётся в `#printRoot`; правила `@media print`
 * снимают `overflow:hidden` и `height:100%` у `html, body`.
 */
export function printBook(book: Book): void {
  if (typeof document === "undefined") return;
  let root = document.getElementById("printRoot");
  if (!root) {
    root = document.createElement("div");
    root.id = "printRoot";
    document.body.appendChild(root);
  }
  root.innerHTML = renderBookBodyHtml(book);
  document.documentElement.classList.add("printing-book");
  if (document.body) document.body.classList.add("printing-book");

  if (typeof window !== "undefined") {
    const onAfter = (): void => {
      cleanupPrintClasses();
      window.removeEventListener("afterprint", onAfter);
    };
    window.addEventListener("afterprint", onAfter);
    if (typeof window.print === "function") window.print();
  }
}
