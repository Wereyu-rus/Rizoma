import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { subscribeLocale, t } from "../i18n";
import { Store } from "../state/store";
import { confirmDialog } from "../storage/dialog";
import type { IStorageAdapter } from "../storage/IStorageAdapter";
import * as vault from "../storage/vault";
import { CanvasView } from "./canvas";
import type { UiContext } from "./context";
import { $, toast } from "./dom";
import { ModalsView } from "./modals";
import { OnboardingView } from "./onboarding";
import { PageEditorView, clampInputSelection, getEditorSelectionOffsets } from "./page";
import type { PageHistoryFocus } from "./page";
import { PanelsView } from "./panels";
import { applyStaticI18n, syncLanguageSwitchers, wireLanguageSwitcher } from "./staticI18n";
import { Viewport } from "./viewport";

/**
 * Корневой контроллер UI: собирает Store + все вью, связывает верхнюю панель,
 * горячие клавиши, FAB и хуки автосохранения.
 */
export class App {
  readonly store: Store;
  readonly viewport: Viewport;
  readonly canvas: CanvasView;
  readonly panels: PanelsView;
  readonly page: PageEditorView;
  readonly modals: ModalsView;
  readonly onboarding: OnboardingView;

  private flushPromise: Promise<void> | null = null;

  constructor() {
    this.store = new Store();
    const ctx = {} as UiContext;
    ctx.store = this.store;
    this.viewport = new Viewport(ctx);
    this.canvas = new CanvasView(ctx);
    this.panels = new PanelsView(ctx);
    this.page = new PageEditorView(ctx);
    this.modals = new ModalsView(ctx);
    this.onboarding = new OnboardingView(ctx);
    ctx.viewport = this.viewport;
    ctx.canvas = this.canvas;
    ctx.panels = this.panels;
    ctx.page = this.page;
    ctx.modals = this.modals;
    ctx.onboarding = this.onboarding;
    wireLanguageSwitcher();
    applyStaticI18n();
    subscribeLocale(() => this.applyLocale());
  }

  /** Мгновенно обновить весь интерфейс при смене языка, не трогая данные. */
  private applyLocale(): void {
    applyStaticI18n();
    this.canvas.render();
    this.panels.updateToolsBar();
    this.panels.updateMultiTools();
    this.panels.refreshCardExtensions();
    this.panels.updateEmojiFilterPill();
    this.panels.updatePinnedUI();
    this.panels.updatePasteBtn();
    this.page.refreshLocale();
    this.onboarding.refreshLocale();
    this.modals.refreshLocale();
    this.syncHistoryButtons();
    syncLanguageSwitchers();
  }

  private syncHistoryButtons(): void {
    const undo = $("btnUndo") as HTMLButtonElement;
    const redo = $("btnRedo") as HTMLButtonElement;
    undo.disabled = !this.store.canUndo();
    redo.disabled = !this.store.canRedo();
  }

  async init(adapter: IStorageAdapter): Promise<void> {
    this.store.onHistoryChange = () => this.syncHistoryButtons();
    await this.store.init(adapter);
    this.store.onSaveError = (message) => {
      toast(t("app.saveFailedToast", { message }), 4200);
    };
    await this.wireCloseFlush();
    this.wireLifecycleFlush();
    this.viewport.wireGestures();
    this.panels.wire();
    this.page.wire();
    this.modals.wire();
    this.wireTopBar();
    this.viewport.applyView();
    this.canvas.render();
    this.panels.updatePasteBtn();
    this.panels.updatePinnedUI();
    this.panels.updateEmojiFilterPill();
    this.page.refreshLocale();
    this.syncHistoryButtons();
    this.store.scheduleSave();
    await this.onboarding.maybeShow();
  }

  /** При CloseRequested Rust блокирует закрытие и шлёт `flush-and-close`;
   * ждём фактического сохранения и затем даём Rust закрыть окно. */
  private async wireCloseFlush(): Promise<void> {
    if (!isTauri()) return;
    await listen("flush-and-close", async () => {
      const skipBackup = this.store.isSandbox;
      try {
        await this.store.saveNow();
      } catch (err) {
        console.error(t("app.closeSaveConsole"), err);
      }
      try {
        await invoke("finish_close", { skipBackup });
      } catch (err) {
        console.error(t("app.closeFinishConsole"), err);
      }
    });
  }

  /** Свернуть/уйти в фон: дождаться записи SQLite и слить WAL/бэкап через Rust. */
  private flushForSuspend(): Promise<void> {
    if (this.flushPromise) return this.flushPromise;
    const run = (async () => {
      try {
        await this.store.saveNow();
      } catch (err) {
        console.error(t("app.suspendSaveConsole"), err);
      }
      if (isTauri() && !this.store.isSandbox) {
        try {
          await vault.flushVault();
        } catch (err) {
          console.error(t("app.flushVaultConsole"), err);
        }
      }
    })();
    this.flushPromise = run;
    const cleanup = (): void => {
      if (this.flushPromise === run) this.flushPromise = null;
    };
    void run.then(cleanup, cleanup);
    return run;
  }

  private wireLifecycleFlush(): void {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") void this.flushForSuspend();
    });
    window.addEventListener("beforeunload", () => void this.store.saveNow());
    window.addEventListener("pagehide", () => void this.flushForSuspend());
    document.addEventListener("freeze", () => void this.flushForSuspend());
  }

  // ===== Действия уровня приложения =====

  copySelection(): void {
    const count = this.store.copySelection();
    if (count > 0) {
      this.panels.updatePasteBtn();
      toast(t("app.copiedBlocks", { count }));
    }
  }

  pasteBlock(): void {
    const store = this.store;
    if (!store.clipboard || !store.clipboard.nodes) return;
    const c = this.viewport.worldCenter();
    const newNodes = store.paste(c.x, c.y);
    this.canvas.render();
    if (newNodes.length === 1) {
      this.canvas.selectNode(newNodes[0].id);
    } else if (newNodes.length > 1) {
      // render() сбрасывает выделение, поэтому помечаем вставленные узлы после него.
      store.isSelectMode = true;
      store.selectedNodes.clear();
      newNodes.forEach((n) => store.selectedNodes.add(n.id));
      this.canvas.syncSelectModeUi();
      this.canvas.applyMultiSelectionClasses();
      this.panels.updateMultiTools();
    }
    this.canvas.updateEmptyHint();
    this.panels.updatePasteBtn();
    toast(t("app.pasted"));
  }

  archiveSelection(): void {
    const title = this.store.archiveSelection();
    if (!title) return;
    this.canvas.render();
    toast(t("app.archived", { title }));
  }

  private deleteSelectedNode(): void {
    const store = this.store;
    if (!store.selected) return;
    store.deleteNode(store.selected);
    this.canvas.render();
    toast(t("app.deleted"));
  }

  private async deleteSelectedNodes(): Promise<void> {
    const store = this.store;
    const ids = Array.from(store.selectedNodes);
    if (ids.length === 0) return;
    const ok = await confirmDialog(t("app.confirmDeleteSelected", { count: ids.length }));
    if (!ok) return;
    const count = store.deleteNodes(ids);
    if (count === 0) return;
    this.canvas.render();
    toast(t("app.deletedCount", { count }));
  }

  // ===== Undo / Redo =====

  private captureHistoryFocus(): PageHistoryFocus | null {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement)) return null;
    if (active.id === "pageTitleInput") {
      const inp = active as HTMLInputElement;
      const len = inp.value.length;
      return {
        kind: "page-title",
        start: inp.selectionStart ?? len,
        end: inp.selectionEnd ?? len,
      };
    }
    const pageEditor = $("pageEditor");
    if (active === pageEditor || pageEditor.contains(active)) {
      const offsets = getEditorSelectionOffsets(pageEditor);
      return { kind: "page-editor", start: offsets.start, end: offsets.end };
    }
    if (active.tagName === "TEXTAREA") {
      const nodeEl = active.closest(".node") as HTMLElement | null;
      const nodeId = nodeEl?.dataset.id;
      if (nodeId) {
        const ta = active as HTMLTextAreaElement;
        const len = ta.value.length;
        return {
          kind: "node-textarea",
          nodeId,
          start: ta.selectionStart ?? len,
          end: ta.selectionEnd ?? len,
        };
      }
    }
    return null;
  }

  private undoHistory(): void {
    const focus = this.captureHistoryFocus();
    if (!this.store.undo()) return;
    this.refreshAfterHistory(focus);
  }

  private redoHistory(): void {
    const focus = this.captureHistoryFocus();
    if (!this.store.redo()) return;
    this.refreshAfterHistory(focus);
  }

  /** Обновить UI после восстановления снимка истории. */
  refreshAfterHistory(focus?: PageHistoryFocus | null): void {
    this.canvas.render();
    this.page.refreshAfterHistory(focus);
    this.panels.updatePinnedUI();
    this.panels.updatePasteBtn();
    this.panels.updateEmojiFilterPill();
    this.syncHistoryButtons();
    if (focus?.kind === "node-textarea" && !this.page.isVisible()) {
      const nodeEl = this.canvas.elMap[focus.nodeId ?? ""];
      const ta = nodeEl?.querySelector("textarea") as HTMLTextAreaElement | null;
      if (ta) {
        ta.focus();
        clampInputSelection(ta, focus.start, focus.end);
      }
    }
  }

  // ===== Разводка верхней панели и глобальных событий =====

  private wireTopBar(): void {
    const store = this.store;

    $("btnMenu").addEventListener("click", () => this.modals.openMenu());
    $("btnUndo").addEventListener("click", () => this.undoHistory());
    $("btnRedo").addEventListener("click", () => this.redoHistory());
    $("btnUndo").addEventListener("pointerdown", (e) => e.preventDefault());
    $("btnRedo").addEventListener("pointerdown", (e) => e.preventDefault());
    $("btnSearch").addEventListener("click", () => this.modals.openSearchPanel());
    $("btnPaste").addEventListener("click", () => this.pasteBlock());
    $("btnSelectMode").addEventListener("click", () => this.canvas.toggleSelectMode());
    $("btnCopy").addEventListener("click", () => {
      if (store.selected) this.copySelection();
    });
    $("btnDelete").addEventListener("click", () => {
      if (store.selected) this.deleteSelectedNode();
    });
    $("btnSaveTemplate").addEventListener("click", () => {
      this.modals.openSaveTemplateModal("selection");
    });
    $("btnMultiArchive").addEventListener("click", () => this.archiveSelection());
    $("btnMultiCopy").addEventListener("click", () => this.copySelection());
    $("btnMultiTemplate").addEventListener("click", () => {
      this.modals.openSaveTemplateModal("selection");
    });
    $("btnMultiDelete").addEventListener("click", () => void this.deleteSelectedNodes());
    $("btnMultiCancel").addEventListener("click", () => this.canvas.clearMultiSelection());
    $("btnReturnPage").addEventListener("click", () => this.page.returnToPage());

    $("btnPinned").addEventListener("click", (e) => {
      e.stopPropagation();
      const popup = $("pinnedPopup");
      popup.classList.toggle("visible");
      if (popup.classList.contains("visible")) this.panels.updatePinnedUI();
    });
    $("pinnedPopupClear").addEventListener("click", (e) => {
      e.stopPropagation();
      this.panels.setEmojiFilter(null);
      $("pinnedPopup").classList.remove("visible");
      toast(t("app.filterReset"));
    });
    $("pinnedPopup").addEventListener("click", (e) => e.stopPropagation());

    $("emojiFilterPillClose").addEventListener("click", () => {
      this.panels.setEmojiFilter(null);
      toast(t("app.filterReset"));
    });
    $("emojiFilterNestedBtn").addEventListener("click", (e) => {
      e.stopPropagation();
      const emoji = store.activeEmojiFilter;
      if (!emoji) return;
      this.modals.openEmojiMatchesModal(emoji, store.findHiddenEmojiMatches(emoji));
    });

    $("fab").addEventListener("click", () => {
      const r = $("viewport").getBoundingClientRect();
      const p = this.viewport.toWorld(r.left + r.width / 2, r.top + r.height * 0.32);
      this.canvas.createNodeAt(p.x - 110, p.y - 28);
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (this.modals.isOpen()) this.modals.closeModal();
        else if ($("pageSheet").classList.contains("visible")) $("pageSheet").classList.remove("visible");
        else if (this.page.isVisible()) this.page.closePageMode();
        else if (store.selectedEdge) this.canvas.deselectEdge();
        else if (store.isSelectMode) this.canvas.toggleSelectMode();
        else if ($("pinnedPopup").classList.contains("visible")) $("pinnedPopup").classList.remove("visible");
        else this.canvas.selectNode(null);
        return;
      }
      const targetEl = e.target instanceof Element ? e.target : null;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.isComposing && e.keyCode !== 229) {
        const hKey = e.key.toLowerCase();
        const isUndo = hKey === "z" && !e.shiftKey;
        const isRedo = (hKey === "z" && e.shiftKey) || (hKey === "y" && e.ctrlKey);
        if (isUndo || isRedo) {
          const pageEditorEl = $("pageEditor");
          const projectEditor =
            !!targetEl &&
            (targetEl.id === "pageEditor" ||
              targetEl.id === "pageTitleInput" ||
              targetEl === pageEditorEl ||
              pageEditorEl.contains(targetEl) ||
              !!targetEl.closest(".node textarea"));
          const editable =
            !!targetEl &&
            (targetEl.tagName === "TEXTAREA" ||
              targetEl.tagName === "INPUT" ||
              (targetEl as HTMLElement).isContentEditable ||
              !!targetEl.closest("[contenteditable='true']"));
          if (!editable || projectEditor) {
            e.preventDefault();
            if (isUndo) this.undoHistory();
            else this.redoHistory();
            return;
          }
        }
      }
      const target = e.target as HTMLElement;
      if (target.tagName === "TEXTAREA" || target.tagName === "INPUT" || target.isContentEditable) return;
      const key = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && key === "c") {
        e.preventDefault();
        this.copySelection();
      } else if ((e.ctrlKey || e.metaKey) && key === "v" && store.clipboard) {
        e.preventDefault();
        this.pasteBlock();
      } else if (e.key === "Delete") {
        if (store.selectedEdge) {
          e.preventDefault();
          const edge = store.selectedEdge;
          store.deleteEdge(edge);
          const els = this.canvas.edgeEls.get(edge);
          if (els) {
            els.hit.remove();
            els.vis.remove();
          }
          this.canvas.edgeEls.delete(edge);
          this.canvas.deselectEdge();
          toast(t("app.lineDeleted"));
        } else if (store.isSelectMode && store.selectedNodes.size > 0) {
          e.preventDefault();
          void this.deleteSelectedNodes();
        } else if (store.selected) {
          e.preventDefault();
          this.deleteSelectedNode();
        }
      }
    });

  }
}
