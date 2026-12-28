// Copyright (c) 2026 Wereyu-rus. All rights reserved. Proprietary — see src/pro/LICENSE
import { findNodeInBook } from "../domain/graph";
import type { Node, SceneVersion, SceneVersionScope } from "../domain/types";
import { confirmDialog } from "../storage/dialog";
import { escapeHtml, toast } from "../ui/dom";
import { getLocale } from "../i18n";
import { tPro } from "./i18n";
import type { ExportPanelDeps } from "./panel";
import {
  MAX_SCENE_VERSIONS,
  MAX_VERSION_NAME,
  deleteSceneVersion,
  measure,
  restoreSceneVersion,
  saveSceneVersion,
} from "./sceneVersions";
import { lockedHtml, openToolModal, toolFooter, toolHeader } from "./toolModal";
import type { ToolModal } from "./toolModal";

function formatVersionDate(ms: number): string {
  try {
    return new Date(ms).toLocaleString(getLocale() === "ru" ? "ru-RU" : "en-US");
  } catch {
    return new Date(ms).toISOString();
  }
}

export function openScenePanel(deps: ExportPanelDeps): void {
  const { app, access } = deps;
  const store = app.store;
  app.page.syncEditorToNode();
  const nodeId: string | null = app.page.currentNode?.id ?? app.store.selected;

  const findCurrentNode = (): Node | null => {
    if (!nodeId) return null;
    const found = findNodeInBook(store.currentBook(), nodeId);
    return found ? found.node : null;
  };

  const readVersions = (node: Node | null): SceneVersion[] => {
    if (node && Array.isArray(node.sceneVersions)) return node.sceneVersions;
    return nodeId ? store.sceneVersionsOf(nodeId) : [];
  };

  const initialNode = findCurrentNode();
  const hasChild =
    !!initialNode?.child &&
    !!initialNode.child.nodes &&
    Object.keys(initialNode.child.nodes).length > 0;
  let scope: SceneVersionScope = hasChild ? "branch" : "node";
  let modal: ToolModal | null = null;

  const buildVersionsHtml = (node: Node, versions: SceneVersion[]): string => {
    if (versions.length === 0) {
      return '<div class="search-empty">' + escapeHtml(tPro("scene.empty")) + "</div>";
    }
    const ordered = versions.slice().reverse();
    return ordered
      .map((version) => {
        const currentWords = measure(node, version.scope).words;
        const diff = currentWords - version.words;
        const diffText = diff > 0 ? "+" + diff : String(diff);
        const wordsText = tPro("scene.words", { count: version.words, diff: diffText });
        const scopeLabel = tPro(
          version.scope === "branch" ? "scene.scopeBranch" : "scene.scopeNode",
        );
        const meta = formatVersionDate(version.createdAt) + " · " + scopeLabel;
        return (
          '<div class="pro-row" data-version-id="' +
          escapeHtml(version.id) +
          '">' +
          '<div class="pro-row-head">' +
          '<span class="pro-row-title">' +
          escapeHtml(version.name) +
          "</span>" +
          '<span class="pro-row-meta">' +
          escapeHtml(meta) +
          "</span>" +
          "</div>" +
          (version.preview
            ? '<div class="pro-quote">' + escapeHtml(version.preview) + "</div>"
            : "") +
          '<div class="pro-row-meta">' +
          escapeHtml(wordsText) +
          "</div>" +
          '<div class="pro-row-actions">' +
          '<button type="button" class="tool" data-act="scene-restore" data-version-id="' +
          escapeHtml(version.id) +
          '">' +
          escapeHtml(tPro("scene.restore")) +
          "</button>" +
          '<button type="button" class="tool" data-act="scene-delete" data-version-id="' +
          escapeHtml(version.id) +
          '">' +
          escapeHtml(tPro("scene.delete")) +
          "</button>" +
          "</div>" +
          "</div>"
        );
      })
      .join("");
  };

  const build = (): string => {
    const node = findCurrentNode();
    const versions = readVersions(node);
    if (!access.isProActive()) {
      return (
        toolHeader(tPro("scene.title")) +
        lockedHtml(
          tPro("scene.locked"),
          tPro("scene.teaser", { count: versions.length }),
        ) +
        toolFooter()
      );
    }
    if (!node) {
      return (
        toolHeader(tPro("scene.title")) +
        '<div class="search-empty">' +
        escapeHtml(tPro("scene.pick")) +
        "</div>" +
        toolFooter()
      );
    }
    const limitReached = versions.length >= MAX_SCENE_VERSIONS;
    const defaultName = tPro("scene.defaultName", { num: versions.length + 1 });
    return (
      toolHeader(tPro("scene.title")) +
      '<label class="pro-field"><span>' +
      escapeHtml(tPro("scene.name")) +
      '</span><input type="text" class="search-input pro-key-input" id="sceneName" maxlength="' +
      MAX_VERSION_NAME +
      '" value="' +
      escapeHtml(defaultName) +
      '" autocomplete="off"></label>' +
      '<div class="pro-row-actions">' +
      '<label class="pro-opt"><input type="radio" name="sceneScope" value="node"' +
      (scope === "node" ? " checked" : "") +
      "> " +
      escapeHtml(tPro("scene.scopeNode")) +
      "</label>" +
      '<label class="pro-opt"><input type="radio" name="sceneScope" value="branch"' +
      (scope === "branch" ? " checked" : "") +
      "> " +
      escapeHtml(tPro("scene.scopeBranch")) +
      "</label>" +
      "</div>" +
      '<div class="pro-row-actions">' +
      '<button type="button" class="tool" id="sceneSave" data-act="scene-save"' +
      (limitReached ? " disabled" : "") +
      ">" +
      escapeHtml(tPro("scene.save")) +
      "</button>" +
      "</div>" +
      (limitReached
        ? '<p class="export-hint">' +
          escapeHtml(tPro("scene.limit", { max: MAX_SCENE_VERSIONS })) +
          "</p>"
        : "") +
      '<p class="export-hint">' +
      escapeHtml(tPro("scene.undoHint")) +
      "</p>" +
      '<div class="pro-list">' +
      buildVersionsHtml(node, versions) +
      "</div>" +
      toolFooter()
    );
  };

  const rerender = (): void => {
    modal?.render();
  };

  const save = (): void => {
    if (!access.isProActive()) {
      rerender();
      return;
    }
    const node = findCurrentNode();
    if (!node) {
      rerender();
      return;
    }
    const input = document.getElementById("sceneName") as HTMLInputElement | null;
    const rawName = input
      ? input.value
      : tPro("scene.defaultName", { num: readVersions(node).length + 1 });
    const checked = document.querySelector<HTMLInputElement>(
      'input[name="sceneScope"]:checked',
    );
    if (checked) scope = checked.value === "branch" ? "branch" : "node";
    const saved = saveSceneVersion(store, node.id, rawName, scope);
    if (!saved) {
      rerender();
      return;
    }
    toast(tPro("scene.saved", { name: saved.name }), 2200);
    rerender();
  };

  const restore = (versionId: string): void => {
    if (!access.isProActive()) {
      rerender();
      return;
    }
    const node = findCurrentNode();
    if (!node) {
      rerender();
      return;
    }
    const version = readVersions(node).find((item) => item.id === versionId);
    if (!version) return;
    app.page.syncEditorToNode();
    const ok = restoreSceneVersion(store, nodeId ?? node.id, versionId);
    if (!ok) return;
    app.modals.closeModal();
    app.refreshAfterHistory(null);
    const targetId = nodeId ?? node.id;
    if (!app.page.isVisible() && store.currentGraph().nodes[targetId]) {
      app.canvas.selectNode(targetId);
    }
    toast(tPro("scene.restored", { name: version.name }), 3000);
  };

  const remove = async (versionId: string): Promise<void> => {
    if (!access.isProActive()) {
      rerender();
      return;
    }
    const node = findCurrentNode();
    if (!node) {
      rerender();
      return;
    }
    const version = readVersions(node).find((item) => item.id === versionId);
    if (!version) return;
    const confirmed = await confirmDialog(
      tPro("scene.confirmDelete", { name: version.name }),
    );
    if (!confirmed) return;
    if (!app.modals.isOpen()) return;
    if (!access.isProActive()) {
      rerender();
      return;
    }
    deleteSceneVersion(store, nodeId ?? node.id, versionId);
    rerender();
  };

  const wire = (content: HTMLElement): void => {
    content.onchange = (e) => {
      const target = e.target as HTMLInputElement;
      if (target && target.name === "sceneScope") {
        scope = target.value === "branch" ? "branch" : "node";
      }
    };
    content.onkeydown = (e) => {
      const target = e.target as HTMLElement;
      if (target && target.id === "sceneName" && e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    content.onclick = (e) => {
      const target = e.target as HTMLElement;
      if (target.closest('[data-act="close"]')) {
        app.modals.closeModal();
        return;
      }
      if (target.closest('[data-act="unlock"]')) {
        app.modals.closeModal();
        deps.openUnlock();
        return;
      }
      if (target.closest('[data-act="scene-save"]')) {
        save();
        return;
      }
      const restoreBtn = target.closest('[data-act="scene-restore"]') as HTMLElement | null;
      if (restoreBtn) {
        restore(restoreBtn.dataset.versionId ?? "");
        return;
      }
      const deleteBtn = target.closest('[data-act="scene-delete"]') as HTMLElement | null;
      if (deleteBtn) {
        void remove(deleteBtn.dataset.versionId ?? "");
      }
    };
  };

  modal = openToolModal(app, { build, wire });
}
