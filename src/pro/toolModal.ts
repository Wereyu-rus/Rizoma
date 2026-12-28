// Copyright (c) 2026 Wereyu-rus. All rights reserved. Proprietary — see src/pro/LICENSE
import type { App } from "../ui/app";
import { escapeHtml } from "../ui/dom";
import { tPro } from "./i18n";

export interface ToolModal {
  render(): void;
  content(): HTMLElement | null;
}

export function toolHeader(title: string): string {
  return (
    '<div class="modal-header"><h2>' +
    escapeHtml(title) +
    '</h2><button class="modal-close" data-act="close">×</button></div>'
  );
}

export function toolFooter(): string {
  return (
    '<div class="pro-footer"><button type="button" class="tool" data-act="close">' +
    escapeHtml(tPro("tool.close")) +
    "</button></div>"
  );
}

export function lockedHtml(hint: string, teaser?: string): string {
  return (
    '<div class="pro-lock">' +
    '<div class="pro-lock-icon" aria-hidden="true">🔒</div>' +
    '<p class="pro-lock-hint">' +
    escapeHtml(hint) +
    "</p>" +
    (teaser ? '<p class="pro-lock-teaser">' + escapeHtml(teaser) + "</p>" : "") +
    '<button type="button" class="tool export-unlock" data-act="unlock">' +
    escapeHtml(tPro("lock.unlock")) +
    "</button>" +
    "</div>"
  );
}

export function openToolModal(
  app: App,
  opts: {
    build(): string;
    wire(content: HTMLElement): void;
    wide?: boolean;
  },
): ToolModal {
  let rendering = false;
  let renderedContent: HTMLElement | null = null;

  const onClose = (): void => {
    if (rendering) return;
    document.getElementById("modalContent")?.classList.remove("pro-tool-panel", "pro-tool-wide");
    if (renderedContent) {
      renderedContent.oninput = null;
      renderedContent.onkeydown = null;
    }
    renderedContent = null;
  };

  function render(): void {
    rendering = true;
    try {
      app.modals.openModal(opts.build(), { onClose, refresh: render });
      const content = document.getElementById("modalContent");
      renderedContent = content;
      if (content) {
        content.classList.add("pro-tool-panel");
        if (opts.wide) content.classList.add("pro-tool-wide");
        opts.wire(content);
      }
    } finally {
      rendering = false;
    }
  }

  const modal: ToolModal = {
    render,
    content: () => renderedContent,
  };
  render();
  return modal;
}
