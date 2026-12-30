import { describe, expect, it } from "vitest";
import {
  AUTO_ADVANCE_MS,
  TUTORIAL_STEP_IDS,
  completionFor,
  phaseFor,
} from "../src/ui/tutorialScene";
import type { QuestRefs, QuestSnapshot } from "../src/ui/tutorialScene";
import {
  chooseDock,
  fitCamera,
  freeRect,
  intersects,
  placePanel,
  resolvePanel,
  unionRects,
} from "../src/ui/tutorialLayout";
import type { LayoutInput, ScreenRect } from "../src/ui/tutorialLayout";
import type { AppEvent } from "../src/state/events";

const snap = (over: Partial<QuestSnapshot> = {}): QuestSnapshot => ({
  nodeExists: false,
  edgeExists: false,
  selectMode: false,
  selectedCount: 0,
  pageReady: true,
  pageOpen: false,
  termSelected: false,
  modalOpen: false,
  depth: 0,
  innerExists: false,
  innerReady: false,
  searchOpen: false,
  ...over,
});

const refs = (over: Partial<QuestRefs> = {}): QuestRefs => ({
  nodeId: "n1",
  secondId: "n2",
  pageId: "p1",
  innerId: "inner",
  edge: { from: "n1", to: "n2" },
  ...over,
});

describe("tutorialLayout: chooseDock", () => {
  const viz: ScreenRect = { left: 0, top: 0, width: 360, height: 640 };

  it("цель выше 40% экрана → bottom", () => {
    expect(chooseDock({ left: 100, top: 80, width: 120, height: 40 }, viz)).toBe("bottom");
  });

  it("центр, низ и null → top", () => {
    expect(chooseDock({ left: 100, top: 300, width: 120, height: 40 }, viz)).toBe("top");
    expect(chooseDock({ left: 100, top: 560, width: 120, height: 40 }, viz)).toBe("top");
    expect(chooseDock(null, viz)).toBe("top");
    expect(chooseDock({ left: 100, top: 236, width: 120, height: 40 }, viz)).toBe("top");
  });
});

describe("tutorialLayout: placePanel/freeRect/resolvePanel", () => {
  const screens = [
    [360, 640],
    [390, 844],
    [768, 1024],
    [1280, 720],
  ];

  it.each(screens)(
    "карточка не пересекает #fab, крошки и #btnSelectMode на %i×%i",
    (w, h) => {
      const viz: ScreenRect = { left: 0, top: 0, width: w, height: h };
      const input: LayoutInput = {
        viz,
        topInset: 60,
        bottomInset: h,
        panelW: Math.min(340, w - 24),
        panelH: 180,
      };
      const target: ScreenRect = {
        left: w / 2 - 60,
        top: h * 0.45,
        width: 120,
        height: 60,
      };
      const { panel } = resolvePanel(target, input);
      const crumbs: ScreenRect = { left: 8, top: 8, width: 180, height: 36 };
      const btnSelectMode: ScreenRect = { left: w - 48, top: 12, width: 36, height: 36 };
      const fab: ScreenRect = { left: w - 72, top: h - 74, width: 56, height: 56 };
      expect(intersects(panel, crumbs)).toBe(false);
      expect(intersects(panel, btnSelectMode)).toBe(false);
      expect(intersects(panel, fab)).toBe(false);
    },
  );

  it("placePanel центрирует по viz и ставит по доку", () => {
    const viz: ScreenRect = { left: 10, top: 0, width: 400, height: 800 };
    const i: LayoutInput = { viz, topInset: 50, bottomInset: 700, panelW: 200, panelH: 120 };
    expect(placePanel("top", i)).toEqual({ left: 110, top: 58, width: 200, height: 120 });
    expect(placePanel("bottom", i)).toEqual({
      left: 110,
      top: 700 - 8 - 120,
      width: 200,
      height: 120,
    });
  });

  it("freeRect считает свободную область не меньше 1px", () => {
    const viz: ScreenRect = { left: 5, top: 0, width: 300, height: 500 };
    const i: LayoutInput = { viz, topInset: 40, bottomInset: 480, panelW: 200, panelH: 100 };
    const topPanel = placePanel("top", i);
    expect(freeRect("top", topPanel, i)).toEqual({
      left: 5,
      top: topPanel.top + topPanel.height + 8,
      width: 300,
      height: 480 - 8 - (topPanel.top + topPanel.height + 8),
    });
    const bottomPanel = placePanel("bottom", i);
    expect(freeRect("bottom", bottomPanel, i)).toEqual({
      left: 5,
      top: 48,
      width: 300,
      height: bottomPanel.top - 8 - 48,
    });
    const tiny: LayoutInput = { viz, topInset: 400, bottomInset: 100, panelW: 400, panelH: 400 };
    const tinyFree = freeRect("top", placePanel("top", tiny), tiny);
    expect(tinyFree.width).toBeGreaterThanOrEqual(1);
    expect(tinyFree.height).toBeGreaterThanOrEqual(1);
  });

  it("resolvePanel без пересечений выбирает предпочтительный док", () => {
    const viz: ScreenRect = { left: 0, top: 0, width: 400, height: 800 };
    const i: LayoutInput = { viz, topInset: 50, bottomInset: 780, panelW: 200, panelH: 100 };
    const targetTop: ScreenRect = { left: 100, top: 50, width: 100, height: 40 };
    const res = resolvePanel(targetTop, i);
    expect(res.dock).toBe("bottom");
    expect(res.overlaps).toBe(false);
    const resNull = resolvePanel(null, i);
    expect(resNull.dock).toBe("top");
    expect(resNull.overlaps).toBe(false);
  });

  it("если не помещается ни один док, overlaps === true и берётся меньшее пересечение", () => {
    const viz: ScreenRect = { left: 0, top: 0, width: 300, height: 400 };
    const i: LayoutInput = { viz, topInset: 0, bottomInset: 400, panelW: 200, panelH: 150 };
    const target: ScreenRect = { left: 0, top: 100, width: 300, height: 180 };
    const preferred = placePanel("top", i);
    const other = placePanel("bottom", i);
    const area = (a: ScreenRect, b: ScreenRect): number => {
      const left = Math.max(a.left, b.left);
      const top = Math.max(a.top, b.top);
      const right = Math.min(a.left + a.width, b.left + b.width);
      const bottom = Math.min(a.top + a.height, b.top + b.height);
      return Math.max(0, right - left) * Math.max(0, bottom - top);
    };
    const res = resolvePanel(target, i);
    expect(res.overlaps).toBe(true);
    expect(res.dock).toBe("bottom");
    expect(area(res.panel, target)).toBeLessThan(area(preferred, target));
    expect(res.panel).toEqual(other);
  });
});

describe("tutorialLayout: unionRects и fitCamera", () => {
  it("unionRects объединяет прямоугольники и возвращает null для пустого списка", () => {
    expect(unionRects([])).toBeNull();
    expect(
      unionRects([
        { left: 10, top: 20, width: 30, height: 40 },
        { left: 50, top: 5, width: 20, height: 100 },
      ]),
    ).toEqual({ left: 10, top: 5, width: 60, height: 100 });
  });

  it("fitCamera помещает мир в freeRect и учитывает границы z", () => {
    const world = { x: 100, y: 50, w: 200, h: 100 };
    const free: ScreenRect = { left: 100, top: 100, width: 500, height: 400 };
    const vp = { left: 20, top: 30 };
    const cam = fitCamera(world, free, vp);
    expect(cam.z).toBeGreaterThanOrEqual(0.4);
    expect(cam.z).toBeLessThanOrEqual(1.1);
    const left = vp.left + cam.x + world.x * cam.z;
    const top = vp.top + cam.y + world.y * cam.z;
    const right = left + world.w * cam.z;
    const bottom = top + world.h * cam.z;
    expect(left).toBeGreaterThanOrEqual(free.left + 16 - 1e-6);
    expect(top).toBeGreaterThanOrEqual(free.top + 16 - 1e-6);
    expect(right).toBeLessThanOrEqual(free.left + free.width - 16 + 1e-6);
    expect(bottom).toBeLessThanOrEqual(free.top + free.height - 16 + 1e-6);

    const tinyWorld = { x: 0, y: 0, w: 10, h: 10 };
    expect(fitCamera(tinyWorld, free, vp).z).toBe(1.1);
    const hugeWorld = { x: 0, y: 0, w: 100000, h: 100000 };
    expect(fitCamera(hugeWorld, free, vp).z).toBe(0.4);
  });

  it("два блока помещаются на 360×640", () => {
    const free: ScreenRect = { left: 0, top: 60, width: 360, height: 540 };
    const world = { x: 0, y: 0, w: 240 + 120 + 240, h: 90 };
    const cam = fitCamera(world, free, { left: 0, top: 0 });
    expect(cam.z).toBeGreaterThanOrEqual(0.4);
    expect(cam.z).toBeLessThanOrEqual(1.1);
    expect(cam.x + world.w * cam.z).toBeLessThanOrEqual(free.left + free.width - 16 + 1e-6);
    expect(cam.y + world.h * cam.z).toBeLessThanOrEqual(free.top + free.height - 16 + 1e-6);
  });

  it("сдвиг vp компенсируется в x/y", () => {
    const world = { x: 10, y: 20, w: 200, h: 100 };
    const free: ScreenRect = { left: 0, top: 0, width: 500, height: 400 };
    const a = fitCamera(world, free, { left: 0, top: 0 });
    const b = fitCamera(world, free, { left: 50, top: 30 });
    expect(b.x).toBeCloseTo(a.x - 50, 6);
    expect(b.y).toBeCloseTo(a.y - 30, 6);
    expect(b.z).toBe(a.z);
  });
});

describe("tutorialScene: phaseFor", () => {
  it("возвращает фазы welcome/compare/nesting", () => {
    expect(phaseFor("welcome", snap())).toBe("welcome");
    expect(phaseFor("compare", snap())).toBe("compare");
    expect(phaseFor("nesting", snap())).toBe("enter");
  });

  it("back проходит подшаги 4.1–4.5 и enter при раннем выходе", () => {
    expect(
      phaseFor("back", snap({ depth: 1, innerExists: false })),
    ).toBe("inner-create");
    expect(
      phaseFor("back", snap({ depth: 1, innerExists: true, innerReady: false })),
    ).toBe("inner-mark");
    expect(
      phaseFor("back", snap({ depth: 1, innerExists: true, innerReady: true })),
    ).toBe("back");
    expect(
      phaseFor("back", snap({ depth: 0, innerExists: true, innerReady: false })),
    ).toBe("enter");
    expect(
      phaseFor("back", snap({ depth: 0, innerExists: true, innerReady: true })),
    ).toBe("search-open");
    expect(
      phaseFor(
        "back",
        snap({ depth: 0, innerExists: true, innerReady: true, searchOpen: true }),
      ),
    ).toBe("search-find");
  });

  it("create зависит от наличия блока", () => {
    expect(phaseFor("create", snap({ nodeExists: false }))).toBe("create");
    expect(phaseFor("create", snap({ nodeExists: true }))).toBe("type");
  });

  it("link зависит от наличия ребра", () => {
    expect(phaseFor("link", snap({ edgeExists: false }))).toBe("link");
    expect(phaseFor("link", snap({ edgeExists: true }))).toBe("color");
  });

  it("templates: select-mode → select-nodes → save-template", () => {
    expect(phaseFor("templates", snap({ selectMode: false }))).toBe("select-mode");
    expect(phaseFor("templates", snap({ selectMode: true, selectedCount: 0 }))).toBe("select-nodes");
    expect(phaseFor("templates", snap({ selectMode: true, selectedCount: 2 }))).toBe("save-template");
  });

  it("terms: convert-page → open-page → pick-target → link-word → select-word", () => {
    expect(phaseFor("terms", snap({ pageReady: false }))).toBe("convert-page");
    expect(phaseFor("terms", snap({ pageOpen: false, modalOpen: true }))).toBe("open-page");
    expect(phaseFor("terms", snap({ pageOpen: true, modalOpen: true }))).toBe("pick-target");
    expect(
      phaseFor("terms", snap({ pageOpen: true, modalOpen: false, termSelected: true })),
    ).toBe("link-word");
    expect(phaseFor("terms", snap({ pageOpen: true }))).toBe("select-word");
  });
});

describe("tutorialScene: completionFor", () => {
  it("create: только ввод текста в нужный блок от 3 символов даёт ready", () => {
    const ok: AppEvent = { type: "nodeEdited", nodeId: "n1", field: "text", length: 3 };
    expect(completionFor("create", ok, refs())).toBe("ready");
    expect(
      completionFor("create", { type: "nodeEdited", nodeId: "n1", field: "text", length: 2 }, refs()),
    ).toBe("none");
    expect(
      completionFor("create", { type: "nodeEdited", nodeId: "n1", field: "pageTitle", length: 5 }, refs()),
    ).toBe("none");
    expect(
      completionFor("create", { type: "nodeEdited", nodeId: "n2", field: "text", length: 5 }, refs()),
    ).toBe("none");
    expect(completionFor("create", { type: "nodeColored", nodeId: "n1", color: "red" }, refs())).toBe("none");
  });

  it("nesting реагирует на глубину пути, а back — на поиск учебного блока", () => {
    expect(
      completionFor("nesting", { type: "pathChanged", from: [], to: ["n1"] }, refs()),
    ).toBe("auto");
    expect(
      completionFor("nesting", { type: "pathChanged", from: ["n1"], to: [] }, refs()),
    ).toBe("none");
    expect(
      completionFor("back", { type: "pathChanged", from: ["n1"], to: [] }, refs()),
    ).toBe("none");
    expect(
      completionFor(
        "back",
        { type: "searchCompleted", text: "слово", emoji: null, nodeIds: ["inner"] },
        refs(),
      ),
    ).toBe("ready");
    expect(
      completionFor(
        "back",
        { type: "searchCompleted", text: "", emoji: "🔒", nodeIds: ["inner"] },
        refs(),
      ),
    ).toBe("ready");
    expect(
      completionFor(
        "back",
        { type: "searchCompleted", text: "слово", emoji: null, nodeIds: ["other"] },
        refs(),
      ),
    ).toBe("none");
    expect(
      completionFor(
        "back",
        { type: "searchCompleted", text: "  ", emoji: null, nodeIds: ["inner"] },
        refs(),
      ),
    ).toBe("none");
    expect(
      completionFor(
        "back",
        { type: "searchCompleted", text: "слово", emoji: null, nodeIds: ["inner"] },
        refs({ innerId: null }),
      ),
    ).toBe("none");
  });

  it("link: цвет ребра или блока при заданном refs.edge", () => {
    const edge = { from: "n1", to: "n2" };
    expect(
      completionFor("link", { type: "edgeStyled", edge, patch: { color: "red" } }, refs()),
    ).toBe("auto");
    expect(
      completionFor("link", { type: "edgeStyled", edge, patch: { dash: "dashed" } }, refs()),
    ).toBe("none");
    expect(
      completionFor("link", { type: "edgeStyled", edge, patch: {} }, refs()),
    ).toBe("none");
    expect(
      completionFor("link", { type: "nodeColored", nodeId: "n1", color: "blue" }, refs()),
    ).toBe("auto");
    expect(
      completionFor("link", { type: "nodeColored", nodeId: "n1", color: null }, refs()),
    ).toBe("none");
    expect(
      completionFor(
        "link",
        { type: "edgeStyled", edge, patch: { color: "red" } },
        refs({ edge: null }),
      ),
    ).toBe("none");
    expect(
      completionFor(
        "link",
        { type: "nodeColored", nodeId: "n1", color: "red" },
        refs({ edge: null }),
      ),
    ).toBe("none");
  });

  it("templates и terms завершаются по соответствующим событиям", () => {
    expect(
      completionFor("templates", { type: "templateSaved", templateId: "t1" }, refs()),
    ).toBe("auto");
    expect(completionFor("templates", { type: "templateInserted" }, refs())).toBe("auto");
    expect(completionFor("templates", { type: "archived", count: 1 }, refs())).toBe("auto");
    expect(
      completionFor("templates", { type: "nodeColored", nodeId: "n1", color: "red" }, refs()),
    ).toBe("none");
    expect(completionFor("terms", { type: "termMarked", nodeId: "p1", term: "Герой" }, refs())).toBe(
      "auto",
    );
    expect(completionFor("terms", { type: "templateInserted" }, refs())).toBe("none");
  });

  it("welcome и compare не завершаются событиями", () => {
    const ev: AppEvent = { type: "templateInserted" };
    expect(completionFor("welcome", ev, refs())).toBe("none");
    expect(completionFor("compare", ev, refs())).toBe("none");
  });

  it("AUTO_ADVANCE_MS и список шагов соответствуют спецификации", () => {
    expect(TUTORIAL_STEP_IDS).toEqual([
      "welcome",
      "create",
      "nesting",
      "back",
      "link",
      "templates",
      "terms",
      "compare",
    ]);
    expect(AUTO_ADVANCE_MS).toEqual({
      welcome: 0,
      create: 500,
      nesting: 600,
      back: 600,
      link: 1000,
      templates: 1000,
      terms: 1400,
      compare: 0,
    });
  });
});
