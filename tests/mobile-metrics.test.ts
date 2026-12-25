import { describe, expect, it } from "vitest";
import { computeViewportMetrics } from "../src/ui/viewportMetrics";

describe("computeViewportMetrics", () => {
  it("returns zero keyboard inset when visual viewport equals layout viewport", () => {
    const m = computeViewportMetrics(800, 800, 0);
    expect(m).toEqual({ vizH: 800, vizTop: 0, kbInset: 0 });
  });

  it("computes keyboard height from visual viewport shrink (iOS)", () => {
    const m = computeViewportMetrics(800, 500, 0);
    expect(m).toEqual({ vizH: 500, vizTop: 0, kbInset: 300 });
  });

  it("accounts for visual viewport offset and never returns negative inset", () => {
    const m = computeViewportMetrics(800, 500, 100);
    expect(m).toEqual({ vizH: 500, vizTop: 100, kbInset: 200 });
    const clamped = computeViewportMetrics(800, 900, 0);
    expect(clamped.kbInset).toBe(0);
  });
});
