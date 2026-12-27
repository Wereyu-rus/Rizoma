import { t } from "../i18n";
import type { TranslationKey } from "../i18n";
import { makeBook, mk, page } from "./templateBuilder";
import type { RawGraph } from "./templateBuilder";
import type { Book, Edge, Node, NodeColor } from "./types";

export interface NodeSpec {
  key: string;
  text: TranslationKey;
  icon?: string;
  color?: NodeColor;
  pageTitle?: TranslationKey;
  marks?: Array<{ term: TranslationKey; to: string }>;
  pos?: readonly [number, number];
  children?: NodeSpec[];
}

const GRID_X = [60, 480] as const;
const GRID_Y_START = 60;
const GRID_Y_STEP = 220;

const NOVEL_TREE: NodeSpec[] = [
  {
    key: "logline",
    text: "tpl.novel.logline.text",
    pageTitle: "tpl.novel.logline.title",
    icon: "bulb",
    color: "yellow",
    pos: [304, 236],
    marks: [
      { term: "tpl.novel.term.protagonist", to: "characters.hero" },
      { term: "tpl.novel.term.antagonist", to: "characters.antagonist" },
      { term: "tpl.novel.term.keyWorld", to: "world.location" },
    ],
  },
  {
    key: "section.characters",
    text: "tpl.novel.section.characters",
    icon: "crown",
    color: "blue",
    pos: [60, 60],
    children: [
      {
        key: "characters.main",
        text: "tpl.novel.characters.main",
        children: [
          {
            key: "characters.hero",
            text: "tpl.novel.characters.hero",
            icon: "user",
            color: "blue",
            children: [
              { key: "characters.goal", text: "tpl.novel.characters.goal" },
              { key: "characters.flaw", text: "tpl.novel.characters.flaw" },
              { key: "characters.arc", text: "tpl.novel.characters.arc" },
              { key: "characters.relations", text: "tpl.novel.characters.relations" },
            ],
          },
        ],
      },
      {
        key: "characters.secondary",
        text: "tpl.novel.characters.secondary",
        children: [
          {
            key: "characters.mentor",
            text: "tpl.novel.characters.mentor",
            icon: "user",
            color: "green",
            children: [
              { key: "characters.mentor.role", text: "tpl.novel.characters.mentor.role" },
              { key: "characters.mentor.method", text: "tpl.novel.characters.mentor.method" },
              {
                key: "characters.mentor.weakness",
                text: "tpl.novel.characters.mentor.weakness",
              },
              { key: "characters.mentor.bond", text: "tpl.novel.characters.mentor.bond" },
            ],
          },
        ],
      },
      {
        key: "characters.antagonists",
        text: "tpl.novel.characters.antagonists",
        children: [
          {
            key: "characters.antagonist",
            text: "tpl.novel.characters.antagonist",
            icon: "skull",
            color: "red",
            children: [
              {
                key: "characters.antagonist.goal",
                text: "tpl.novel.characters.antagonist.goal",
              },
              { key: "characters.methods", text: "tpl.novel.characters.methods" },
              { key: "characters.weakness", text: "tpl.novel.characters.weakness" },
              { key: "characters.opposition", text: "tpl.novel.characters.opposition" },
            ],
          },
        ],
      },
    ],
  },
  {
    key: "section.world",
    text: "tpl.novel.section.world",
    icon: "diamond",
    color: "green",
    pos: [60, 440],
    children: [
      {
        key: "world.locations",
        text: "tpl.novel.world.locations",
        children: [
          {
            key: "world.location",
            text: "tpl.novel.world.location",
            icon: "pin",
            color: "green",
            children: [
              { key: "world.atmosphere", text: "tpl.novel.world.atmosphere" },
              { key: "world.rules", text: "tpl.novel.world.rules" },
              { key: "world.tension", text: "tpl.novel.world.tension" },
            ],
          },
        ],
      },
    ],
  },
  {
    key: "section.plot",
    text: "tpl.novel.section.plot",
    icon: "flag",
    color: "yellow",
    pos: [560, 60],
    children: [
      { key: "plot.setup", text: "tpl.novel.plot.setup" },
      { key: "plot.turn1", text: "tpl.novel.plot.turn1" },
      { key: "plot.midpoint", text: "tpl.novel.plot.midpoint" },
      { key: "plot.climax", text: "tpl.novel.plot.climax" },
      { key: "plot.resolution", text: "tpl.novel.plot.resolution" },
    ],
  },
  {
    key: "section.chapters",
    text: "tpl.novel.section.chapters",
    icon: "target",
    color: "orange",
    pos: [560, 440],
    children: [
      {
        key: "chapters.chapter1",
        text: "tpl.novel.chapters.chapter1",
        icon: "scroll",
        color: "blue",
        children: [
          {
            key: "chapters.scene",
            text: "tpl.novel.chapters.scene",
            icon: "target",
            color: "orange",
            children: [
              { key: "chapters.goal", text: "tpl.novel.chapters.goal" },
              { key: "chapters.obstacle", text: "tpl.novel.chapters.obstacle" },
              { key: "chapters.outcome", text: "tpl.novel.chapters.outcome" },
              {
                key: "chapters.draft",
                text: "tpl.novel.chapters.draftText",
                pageTitle: "tpl.novel.chapters.draftTitle",
                icon: "scroll",
                color: "green",
                marks: [
                  { term: "tpl.novel.term.hero", to: "characters.hero" },
                  { term: "tpl.novel.term.location", to: "world.location" },
                  { term: "tpl.novel.term.setup", to: "plot.setup" },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
];

/** Создать раздел «Роман»: логлайн в центре, 4 ветки вокруг и живые карточки-примеры. */
export function buildNovelBook(): Book {
  return makeBook(t("tpl.novel.bookName"), (bookId) => buildNovelRaw(bookId));
}

function mapNodes(nodes: Node[]): Record<string, Node> {
  const out: Record<string, Node> = {};
  for (const n of nodes) out[n.id] = n;
  return out;
}

function buildNovelRaw(bookId: string): RawGraph {
  const byKey = new Map<string, { node: Node; path: string[] }>();
  const pendingMarks: Array<{ node: Node; spec: NodeSpec }> = [];

  const buildLevel = (specs: NodeSpec[], ancestors: string[]): RawGraph => {
    const built: Node[] = [];
    specs.forEach((spec, index) => {
      const x = spec.pos ? spec.pos[0] : GRID_X[index % 2];
      const y = spec.pos
        ? spec.pos[1]
        : GRID_Y_START + Math.floor(index / 2) * GRID_Y_STEP;
      const extra: Partial<Node> = {};
      if (spec.icon) extra.icon = spec.icon;
      if (spec.color) extra.color = spec.color;
      const node = spec.pageTitle
        ? page(t(spec.pageTitle), t(spec.text), x, y, [], extra)
        : mk(t(spec.text), x, y, extra);
      byKey.set(spec.key, { node, path: ancestors.slice() });
      if (spec.marks && spec.marks.length > 0) pendingMarks.push({ node, spec });
      if (spec.children && spec.children.length > 0) {
        const child = buildLevel(spec.children, ancestors.concat([node.id]));
        node.child = { nodes: mapNodes(child.rootNodes), edges: child.edges };
      }
      built.push(node);
    });
    const edges: Edge[] = [];
    if (ancestors.length === 0 && built.length > 1) {
      for (let i = 1; i < built.length; i++) {
        edges.push({ from: built[0].id, to: built[i].id });
      }
    } else {
      for (let i = 1; i < built.length; i++) {
        edges.push({ from: built[i - 1].id, to: built[i].id });
      }
    }
    return { rootNodes: built, edges };
  };

  const raw = buildLevel(NOVEL_TREE, []);
  for (const { node, spec } of pendingMarks) {
    for (const mark of spec.marks ?? []) {
      const target = byKey.get(mark.to);
      if (!target) throw new Error(`Unknown novel template target: ${mark.to}`);
      if (!Array.isArray(node.termMarks)) node.termMarks = [];
      node.termMarks.push({
        term: t(mark.term),
        targetBookId: bookId,
        targetPath: target.path.slice(),
        targetNodeId: target.node.id,
      });
    }
  }
  return raw;
}
