import { describe, expect, it } from "vitest";
import { fitMargins, needsFit, routeCamera } from "./viewport";
import { getMobileSheetStageHeights } from "../mobile-sheet";

describe("map viewport", () => {
  it.each([[844, 390, 48], [844, 700, 60], [390, 844, 60], [834, 1112, 60], [320, 480, 48]])(
    "fits pins into the uncovered canvas at %i × %i", (width, height, header) => {
      const sheet = getMobileSheetStageHeights(height, header, width).peek;
      const visible = height - header - sheet;
      const padding = fitMargins({ width, height: visible });
      expect(padding.top).toBeGreaterThanOrEqual(18);
      expect(padding.bottom).toBeGreaterThanOrEqual(24);
      expect(visible - padding.top - padding.bottom).toBeGreaterThanOrEqual(visible * 0.7);
      expect(width - padding.left - padding.right).toBeGreaterThan(width / 2);
    },
  );

  it("leaves room for marker edges even on a 568 × 320 phone", () => {
    const canvas = { width: 568, height: 320 - 48 - getMobileSheetStageHeights(320, 48, 568).peek };
    const { top, bottom } = fitMargins(canvas);
    expect(canvas.height).toBe(118);
    expect(top).toBeGreaterThanOrEqual(18);
    expect(bottom).toBeGreaterThanOrEqual(24);
    expect(canvas.height - top - bottom).toBeGreaterThan(72);
  });

  it("keeps the five Daejeon pins separately clickable in the short landscape result", () => {
    const sheet = getMobileSheetStageHeights(390, 48, 844).peek;
    const canvas = { width: 844, height: 390 - 48 - sheet };
    const pins = [[81, 131], [60, 55], [98, 0], [130, 59], [0, 138]];
    const bounds = { minX: 0, minY: 0, maxX: 130, maxY: 138 };
    const scale = { minZoom: 1, maxZoom: 21, factor: (zoom: number) => 2 ** (zoom - 14) };
    const camera = routeCamera(canvas, bounds, scale);
    const factor = scale.factor(camera.zoom);
    pins.forEach(([x, y], index) => {
      const cy = (y - camera.y) * factor + canvas.height / 2;
      expect(cy).toBeGreaterThanOrEqual(18);
      expect(cy).toBeLessThanOrEqual(canvas.height - 18);
      pins.slice(index + 1).forEach(([x2, y2]) => {
        expect(Math.hypot(x - x2, y - y2) * factor).toBeGreaterThan(36);
      });
    });
    expect(routeCamera({ ...canvas, height: 410 }, bounds, scale).zoom).toBeGreaterThan(camera.zoom);
  });

  it("uses both dimensions without refitting on hover or identical measurements", () => {
    const previous = { key: "route", width: 844, height: 188, manual: false };
    expect(needsFit(previous, "route", previous)).toBe(false);
    expect(needsFit(previous, "route", { width: 844, height: 304 })).toBe(true);
    expect(needsFit(previous, "route", { width: 390, height: 379 })).toBe(true);
    expect(needsFit(previous, "route", { width: 390, height: 0 })).toBe(false);
  });

  it("preserves manual moves on resize until a new selection or explicit fit", () => {
    const previous = { key: "route:1", width: 844, height: 188, manual: true };
    const larger = { width: 844, height: 304 };
    expect(needsFit(previous, "route:1", larger)).toBe(false);
    expect(needsFit(previous, "route:2", larger)).toBe(true);
    expect(needsFit(previous, "segment:0", larger)).toBe(true);
    expect(needsFit(null, "route:1", larger)).toBe(true);
  });
});
