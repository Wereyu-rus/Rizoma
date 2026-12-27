import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  NODE_BORDER_WIDTH,
  NODE_MIN_WIDTH,
  clampNodeSize,
  minNodeHeight,
  nodeControlMetrics,
  nodeGripHeight,
  nodeTextMinHeight,
  textAreaHeightForNode,
} from "../src/ui/nodeLayout";

describe("ограничения ресайза узла", () => {
  it("минимальная высота покрывает контент и боковые кнопки на ПК", () => {
    const m = nodeControlMetrics(false);
    const content = NODE_BORDER_WIDTH * 2 + nodeGripHeight(false) + nodeTextMinHeight(false);
    const minH = minNodeHeight(false);
    expect(minH).toBe(78);
    expect(minH).toBeGreaterThanOrEqual(content);

    const badgeBottom = NODE_BORDER_WIDTH + m.badgeTop + m.badgeSize;
    const portTop = minH / 2 - m.portSize / 2;
    expect(portTop).toBeGreaterThanOrEqual(badgeBottom + m.buttonGap);

    const portBottom = minH / 2 + m.portSize / 2;
    const handleTop = minH - m.resizeHandleHeight;
    expect(handleTop).toBeGreaterThanOrEqual(portBottom + m.handleGap);
  });

  it("на тач-устройствах минимальная высота учитывает увеличенные кнопки", () => {
    const m = nodeControlMetrics(true);
    const content = NODE_BORDER_WIDTH * 2 + nodeGripHeight(true) + nodeTextMinHeight(true);
    const minH = minNodeHeight(true);
    expect(minH).toBe(90);
    expect(minH).toBeGreaterThanOrEqual(content);

    const badgeBottom = NODE_BORDER_WIDTH + m.badgeTop + m.badgeSize;
    const portTop = minH / 2 - m.portSize / 2;
    expect(portTop).toBeGreaterThanOrEqual(badgeBottom + m.buttonGap);

    const portBottom = minH / 2 + m.portSize / 2;
    const handleTop = minH - m.resizeHandleHeight;
    expect(handleTop).toBeGreaterThanOrEqual(portBottom + m.handleGap);
  });

  it("высота textarea заполняет карточку и не опускается ниже минимума контента", () => {
    expect(textAreaHeightForNode(minNodeHeight(false), false)).toBe(nodeTextMinHeight(false));
    expect(textAreaHeightForNode(200, false)).toBe(200 - NODE_BORDER_WIDTH * 2 - nodeGripHeight(false));
    expect(textAreaHeightForNode(10, false)).toBe(nodeTextMinHeight(false));
    expect(textAreaHeightForNode(10, true)).toBe(nodeTextMinHeight(true));
  });

  it("clampNodeSize не даёт уменьшить узел ниже безопасных границ", () => {
    expect(clampNodeSize(100, 20, false)).toEqual({ w: NODE_MIN_WIDTH, h: 78 });
    expect(clampNodeSize(undefined, undefined, false)).toEqual({ w: NODE_MIN_WIDTH, h: 78 });
    expect(clampNodeSize(100, 20, true)).toEqual({ w: NODE_MIN_WIDTH, h: 90 });
    expect(clampNodeSize(320, 180, false)).toEqual({ w: 320, h: 180 });
  });

  it("CSS синхронизирован с минимальными размерами и обрезает текст", () => {
    const css = readFileSync(join(process.cwd(), "src", "ui", "styles", "nodes.css"), "utf8");
    const nodeBlock = css.match(/\.node\s*\{([\s\S]*?)\}/)?.[1] ?? "";
    const textareaBlock = css.match(/\.node textarea\s*\{([\s\S]*?)\}/)?.[1] ?? "";
    const coarseBlock = css.match(/@media \(pointer: coarse\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? "";
    expect(nodeBlock).toContain("min-height:78px");
    expect(textareaBlock).toContain("overflow:hidden");
    expect(textareaBlock).toContain(`min-height:${nodeTextMinHeight(false)}px`);
    expect(coarseBlock).toContain(`min-height:${minNodeHeight(true)}px`);
    expect(coarseBlock).toContain(`min-height:${nodeTextMinHeight(true)}px`);
  });
});
