import { NODE_H, NODE_W, PAGE_NODE_H, PAGE_NODE_W } from "../domain/constants";
import type { Book, Edge, Graph, Node } from "../domain/types";
import type { Store } from "../state/store";
import { t } from "../i18n";

export const TUTORIAL_BOOK_ID = "bTutorial";

export const TUTORIAL_STEP_IDS = ["welcome", "fab", "nesting", "crumbs", "terms"] as const;
export type TutorialStepId = (typeof TUTORIAL_STEP_IDS)[number];

export interface TutorialRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TutorialScene {
  stepId: TutorialStepId;
  graph: Graph;
  path: string[];
  focus: TutorialRect;
  slots: TutorialRect[];
}

/** Фиксированные координаты сцены и слотов для новых блоков по шагам обучения. */
export const TUTORIAL_LAYOUT: Record<
  TutorialStepId,
  { focus: TutorialRect; slots: TutorialRect[] }
> = {
  welcome: {
    focus: { x: 80, y: 100, w: 460, h: 260 },
    slots: [{ x: 460, y: 150, w: NODE_W, h: NODE_H }],
  },
  fab: {
    focus: { x: 80, y: 100, w: 700, h: 400 },
    slots: [
      { x: 460, y: 140, w: NODE_W, h: NODE_H },
      { x: 460, y: 260, w: NODE_W, h: NODE_H },
      { x: 460, y: 380, w: NODE_W, h: NODE_H },
    ],
  },
  nesting: {
    focus: { x: 100, y: 120, w: 400, h: 240 },
    slots: [{ x: 460, y: 160, w: NODE_W, h: NODE_H }],
  },
  crumbs: {
    focus: { x: 20, y: 20, w: 320, h: 160 },
    slots: [{ x: 380, y: 60, w: NODE_W, h: NODE_H }],
  },
  terms: {
    focus: { x: 80, y: 100, w: 700, h: 260 },
    slots: [{ x: 460, y: 320, w: NODE_W, h: NODE_H }],
  },
};

function copyRect(r: TutorialRect): TutorialRect {
  return { x: r.x, y: r.y, w: r.w, h: r.h };
}

export function getTutorialSlots(stepId: TutorialStepId): TutorialRect[] {
  return TUTORIAL_LAYOUT[stepId].slots.map(copyRect);
}

export function tutorialSlot(stepId: TutorialStepId, index: number): TutorialRect | null {
  const slot = TUTORIAL_LAYOUT[stepId].slots[index];
  return slot ? copyRect(slot) : null;
}

function nestedScene(): { graph: Graph; path: string[] } {
  const child: Node = {
    id: "tut-child",
    num: 2,
    text: t("tour.scene.child"),
    x: 60,
    y: 60,
    w: NODE_W,
    h: NODE_H,
    color: "blue",
  };
  const parent: Node = {
    id: "tut-parent",
    num: 1,
    text: t("tour.scene.parent"),
    x: 140,
    y: 160,
    w: 240,
    h: 64,
    icon: "pin",
    color: "green",
    child: { nodes: { [child.id]: child }, edges: [] },
  };
  return {
    graph: { nodes: { [parent.id]: parent }, edges: [] },
    path: ["tut-parent"],
  };
}

export function buildTutorialScene(stepId: TutorialStepId, bookId: string = TUTORIAL_BOOK_ID): TutorialScene {
  const layout = TUTORIAL_LAYOUT[stepId];
  let graph: Graph;
  let path: string[] = [];

  if (stepId === "welcome") {
    const node: Node = {
      id: "tut-welcome",
      num: 1,
      text: t("tour.scene.welcome"),
      x: 140,
      y: 160,
      w: 260,
      h: 64,
      icon: "bulb",
      color: "blue",
    };
    graph = { nodes: { [node.id]: node }, edges: [] };
  } else if (stepId === "fab") {
    const node: Node = {
      id: "tut-first",
      num: 1,
      text: t("tour.scene.first"),
      x: 140,
      y: 160,
      w: NODE_W,
      h: NODE_H,
      icon: "star",
      color: "yellow",
    };
    graph = { nodes: { [node.id]: node }, edges: [] };
  } else if (stepId === "nesting") {
    graph = nestedScene().graph;
  } else if (stepId === "crumbs") {
    const nested = nestedScene();
    graph = nested.graph;
    path = nested.path;
  } else {
    const term = t("tour.scene.term");
    const note: Node = {
      id: "tut-note",
      num: 1,
      type: "page",
      pageTitle: t("tour.scene.noteTitle"),
      text: t("tour.scene.noteText"),
      x: 120,
      y: 160,
      w: PAGE_NODE_W,
      h: PAGE_NODE_H,
      icon: "scroll",
      color: "green",
      termMarks: [
        {
          term,
          targetBookId: bookId,
          targetPath: [],
          targetNodeId: "tut-idea",
        },
      ],
    };
    const idea: Node = {
      id: "tut-idea",
      num: 2,
      text: t("tour.scene.idea"),
      x: 460,
      y: 160,
      w: NODE_W,
      h: NODE_H,
      icon: "target",
      color: "purple",
    };
    const edges: Edge[] = [
      { from: note.id, to: idea.id, style: { color: "purple", thickness: 2 } },
    ];
    graph = { nodes: { [note.id]: note, [idea.id]: idea }, edges };
  }

  return {
    stepId,
    graph,
    path,
    focus: copyRect(layout.focus),
    slots: layout.slots.map(copyRect),
  };
}

function maxNum(g: Graph): number {
  let max = 0;
  for (const id of Object.keys(g.nodes)) {
    const n = g.nodes[id];
    if (n.num > max) max = n.num;
    if (n.child) {
      const childMax = maxNum(n.child);
      if (childMax > max) max = childMax;
    }
  }
  return max;
}

/** Заменить граф текущего (песочного) раздела сценой шага и обновить nextNum. */
export function applyTutorialScene(store: Store, stepId: TutorialStepId): TutorialScene {
  const book: Book | null = store.currentBook();
  const scene = buildTutorialScene(stepId, book ? book.id : TUTORIAL_BOOK_ID);
  if (book) {
    book.root = scene.graph;
    book.nextNum = maxNum(scene.graph) + 1;
  }
  return scene;
}
