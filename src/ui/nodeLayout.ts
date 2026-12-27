export const NODE_MIN_WIDTH = 150;
export const NODE_BORDER_WIDTH = 1;

export interface NodeControlMetrics {
  gripHeight: number;
  textMinHeight: number;
  badgeSize: number;
  badgeTop: number;
  portSize: number;
  resizeHandleHeight: number;
  buttonGap: number;
  handleGap: number;
}

const DESKTOP_METRICS: NodeControlMetrics = {
  gripHeight: 22,
  textMinHeight: 54,
  badgeSize: 32,
  badgeTop: -12,
  portSize: 26,
  resizeHandleHeight: 24,
  buttonGap: 4,
  handleGap: 0,
};

const TOUCH_METRICS: NodeControlMetrics = {
  gripHeight: 28,
  textMinHeight: 56,
  badgeSize: 36,
  badgeTop: -14,
  portSize: 32,
  resizeHandleHeight: 28,
  buttonGap: 4,
  handleGap: 1,
};

export function nodeControlMetrics(touch = false): NodeControlMetrics {
  return touch ? TOUCH_METRICS : DESKTOP_METRICS;
}

export function nodeGripHeight(touch = false): number {
  return nodeControlMetrics(touch).gripHeight;
}

export function nodeTextMinHeight(touch = false): number {
  return nodeControlMetrics(touch).textMinHeight;
}

export function minNodeHeight(touch = false): number {
  const m = nodeControlMetrics(touch);
  const contentHeight = NODE_BORDER_WIDTH * 2 + m.gripHeight + m.textMinHeight;
  const badgeBottom = NODE_BORDER_WIDTH + m.badgeTop + m.badgeSize;
  const badgePortHeight = 2 * (badgeBottom + m.buttonGap + m.portSize / 2);
  const portHandleHeight = 2 * (m.portSize / 2 + m.resizeHandleHeight + m.handleGap);
  return Math.ceil(Math.max(contentHeight, badgePortHeight, portHandleHeight));
}

export function textAreaHeightForNode(nodeHeight: number, touch = false): number {
  const available = nodeHeight - NODE_BORDER_WIDTH * 2 - nodeGripHeight(touch);
  return Math.max(nodeTextMinHeight(touch), Math.ceil(available));
}

export function clampNodeSize(width: number | undefined, height: number | undefined, touch = false): { w: number; h: number } {
  const minH = minNodeHeight(touch);
  const w = typeof width === "number" && Number.isFinite(width) ? Math.max(NODE_MIN_WIDTH, width) : NODE_MIN_WIDTH;
  const h = typeof height === "number" && Number.isFinite(height) ? Math.max(minH, height) : minH;
  return { w, h };
}
