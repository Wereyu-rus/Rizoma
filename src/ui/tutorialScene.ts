import type { AppEvent } from "../state/events";

/** Элементы, недоступные на шаге выделения. */
export const SELECTION_LOCKED_IDS = [
  "btnMenu", "btnUndo", "btnRedo", "crumbs", "btnReturnPage", "btnPinned",
  "btnSearch", "btnPaste", "fab", "btnMultiCopy", "btnMultiDelete",
] as const;

export const TUTORIAL_STEP_IDS = [
  "welcome",
  "create",
  "nesting",
  "back",
  "link",
  "templates",
  "terms",
  "compare",
] as const;
export type TutorialStepId = (typeof TUTORIAL_STEP_IDS)[number];

export type TutorialPhase =
  | "welcome"
  | "create"
  | "type"
  | "enter"
  | "inner-create"
  | "inner-mark"
  | "back"
  | "search-open"
  | "search-find"
  | "link"
  | "color"
  | "select-mode"
  | "select-nodes"
  | "save-template"
  | "convert-page"
  | "open-page"
  | "select-word"
  | "link-word"
  | "pick-target"
  | "compare";

export interface QuestRefs {
  nodeId: string | null;
  secondId: string | null;
  pageId: string | null;
  /** Блок, созданный внутри учебного блока на шаге 4. */
  innerId: string | null;
  /** Храним id, а не ссылку: undo пересоздаёт объекты. */
  edge: { from: string; to: string } | null;
}

export interface QuestSnapshot {
  nodeExists: boolean;
  edgeExists: boolean;
  selectMode: boolean;
  selectedCount: number;
  pageReady: boolean;
  pageOpen: boolean;
  termSelected: boolean;
  modalOpen: boolean;
  depth: number;
  innerExists: boolean;
  innerReady: boolean;
  searchOpen: boolean;
}

export type Completion = "none" | "ready" | "auto";

export function phaseFor(step: TutorialStepId, s: QuestSnapshot): TutorialPhase {
  switch (step) {
    case "welcome":
      return "welcome";
    case "create":
      return s.nodeExists ? "type" : "create";
    case "nesting":
      return "enter";
    case "back":
      if (s.depth > 0) {
        if (!s.innerExists) return "inner-create";
        if (!s.innerReady) return "inner-mark";
        return "back";
      }
      if (!s.innerExists || !s.innerReady) return "enter";
      return s.searchOpen ? "search-find" : "search-open";
    case "link":
      return s.edgeExists ? "color" : "link";
    case "templates":
      if (!s.selectMode) return "select-mode";
      if (s.selectedCount === 0) return "select-nodes";
      return "save-template";
    case "terms":
      if (!s.pageOpen) return s.pageReady ? "open-page" : "convert-page";
      if (s.modalOpen) return "pick-target";
      if (s.termSelected) return "link-word";
      return "select-word";
    case "compare":
      return "compare";
  }
}

export function completionFor(step: TutorialStepId, ev: AppEvent, refs: QuestRefs): Completion {
  switch (step) {
    case "create":
      if (
        ev.type === "nodeEdited" &&
        ev.field === "text" &&
        ev.nodeId === refs.nodeId &&
        ev.length >= 3
      ) {
        return "ready";
      }
      return "none";
    case "nesting":
      if (ev.type === "pathChanged" && ev.to.length > ev.from.length) return "auto";
      return "none";
    case "back":
      if (
        ev.type === "searchCompleted" &&
        !!refs.innerId &&
        ev.nodeIds.includes(refs.innerId) &&
        (ev.text.trim().length > 0 || !!ev.emoji)
      ) {
        return "ready";
      }
      return "none";
    case "link":
      if (!refs.edge) return "none";
      if (ev.type === "edgeStyled" && !!ev.patch.color) return "auto";
      if (ev.type === "nodeColored" && ev.color !== null) return "auto";
      return "none";
    case "templates":
      if (
        ev.type === "templateSaved" ||
        ev.type === "templateInserted" ||
        ev.type === "archived"
      ) {
        return "auto";
      }
      return "none";
    case "terms":
      if (ev.type === "termMarked") return "auto";
      return "none";
    case "welcome":
    case "compare":
      return "none";
  }
}

export const AUTO_ADVANCE_MS: Record<TutorialStepId, number> = {
  welcome: 0,
  create: 500,
  nesting: 600,
  back: 600,
  link: 1000,
  templates: 1000,
  terms: 1400,
  compare: 0,
};
