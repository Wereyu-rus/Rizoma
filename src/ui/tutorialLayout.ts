export interface ScreenRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface WorldRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Dock = "top" | "bottom";

export interface LayoutInput {
  viz: ScreenRect; // видимая область с учётом visualViewport
  topInset: number; // client Y: нижний край шапки и бейджа
  bottomInset: number; // client Y: верх нижних панелей либо низ viz
  panelW: number;
  panelH: number;
}

export function intersects(a: ScreenRect, b: ScreenRect): boolean {
  return (
    a.left < b.left + b.width &&
    a.left + a.width > b.left &&
    a.top < b.top + b.height &&
    a.top + a.height > b.top
  );
}

export function unionRects(rects: ScreenRect[]): ScreenRect | null {
  if (rects.length === 0) return null;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const r of rects) {
    if (r.left < left) left = r.left;
    if (r.top < top) top = r.top;
    if (r.left + r.width > right) right = r.left + r.width;
    if (r.top + r.height > bottom) bottom = r.top + r.height;
  }
  return { left, top, width: right - left, height: bottom - top };
}

export function chooseDock(target: ScreenRect | null, viz: ScreenRect): Dock {
  if (!target) return "top";
  const centerY = target.top + target.height / 2;
  return centerY < viz.top + 0.4 * viz.height ? "bottom" : "top";
}

export function placePanel(dock: Dock, i: LayoutInput): ScreenRect {
  const left = i.viz.left + (i.viz.width - i.panelW) / 2;
  const top = dock === "top" ? i.topInset + 8 : i.bottomInset - 8 - i.panelH;
  return { left, top, width: i.panelW, height: i.panelH };
}

export function freeRect(dock: Dock, panel: ScreenRect, i: LayoutInput): ScreenRect {
  const left = i.viz.left;
  const width = Math.max(1, i.viz.width);
  if (dock === "top") {
    const top = panel.top + panel.height + 8;
    const height = Math.max(1, i.bottomInset - 8 - top);
    return { left, top, width, height };
  }
  const top = i.topInset + 8;
  const height = Math.max(1, panel.top - 8 - top);
  return { left, top, width, height };
}

function intersectionArea(a: ScreenRect, b: ScreenRect): number {
  if (!intersects(a, b)) return 0;
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const right = Math.min(a.left + a.width, b.left + b.width);
  const bottom = Math.min(a.top + a.height, b.top + b.height);
  return Math.max(0, right - left) * Math.max(0, bottom - top);
}

export function resolvePanel(
  target: ScreenRect | null,
  i: LayoutInput,
): { dock: Dock; panel: ScreenRect; overlaps: boolean } {
  const preferred = chooseDock(target, i.viz);
  const preferredPanel = placePanel(preferred, i);
  if (!target || !intersects(preferredPanel, target)) {
    return { dock: preferred, panel: preferredPanel, overlaps: false };
  }
  const other: Dock = preferred === "top" ? "bottom" : "top";
  const otherPanel = placePanel(other, i);
  if (!intersects(otherPanel, target)) {
    return { dock: other, panel: otherPanel, overlaps: false };
  }
  const preferredArea = intersectionArea(preferredPanel, target);
  const otherArea = intersectionArea(otherPanel, target);
  if (otherArea < preferredArea) {
    return { dock: other, panel: otherPanel, overlaps: true };
  }
  return { dock: preferred, panel: preferredPanel, overlaps: true };
}

export function fitCamera(
  world: WorldRect,
  free: ScreenRect,
  vp: { left: number; top: number },
  opts?: { minZ?: number; maxZ?: number; pad?: number },
): { x: number; y: number; z: number } {
  const minZ = opts?.minZ ?? 0.4;
  const maxZ = opts?.maxZ ?? 1.1;
  const pad = opts?.pad ?? 16;
  const w = Math.max(1, world.w);
  const h = Math.max(1, world.h);
  const rawZ = Math.min(
    (free.width - 2 * pad) / w,
    (free.height - 2 * pad) / h,
  );
  const z = Math.min(maxZ, Math.max(minZ, rawZ));
  const x = free.left - vp.left + free.width / 2 - (world.x + w / 2) * z;
  const y = free.top - vp.top + free.height / 2 - (world.y + h / 2) * z;
  return { x, y, z };
}
