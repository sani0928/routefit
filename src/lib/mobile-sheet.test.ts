import { describe, expect, it } from "vitest";
import {
  clampMobileSheetHeight,
  getMobileSheetStageHeights,
  getNearestMobileSheetState,
  standaloneLayoutHeight,
  stepMobileSheetState,
} from "./mobile-sheet";

describe("mobile sheet layout", () => {
  const stages = getMobileSheetStageHeights(800, 64);

  it("fills the iPhone standalone screen without double-counting its status bar", () => {
    const screen = { width: 402, height: 874 };
    const height = standaloneLayoutHeight(402, 812, screen);
    expect(height).toBe(874);
    expect(standaloneLayoutHeight(402, 874, screen)).toBe(874);
    const sheet = getMobileSheetStageHeights(height, 62, 402, 34);
    expect(sheet.collapsed).toBe(78);
    expect(sheet.peek).toBeCloseTo(419.52);
    expect(sheet.expanded).toBeCloseTo(724.6);
  });

  it("respects rotation and does not stretch a partial window to the full screen", () => {
    expect(standaloneLayoutHeight(874, 402, { width: 402, height: 874 })).toBe(402);
    expect(standaloneLayoutHeight(874, 402, { width: 874, height: 402 })).toBe(402);
    expect(standaloneLayoutHeight(600, 800, { width: 820, height: 860 })).toBe(800);
    expect(standaloneLayoutHeight(820, 600, { width: 820, height: 1180 })).toBe(600);
    expect(getMobileSheetStageHeights(402, 0, 874, 21).peek).toBe(154);
  });

  it("keeps the peek height and visible map area within the configured bounds", () => {
    expect(stages).toEqual({ collapsed: 44, peek: 384, expanded: 656 });
    expect(getMobileSheetStageHeights(1_200, 64).peek).toBe(430);
  });

  it("clamps live drag heights to the collapsed and expanded limits", () => {
    expect(clampMobileSheetHeight(-10, stages)).toBe(stages.collapsed);
    expect(clampMobileSheetHeight(999, stages)).toBe(stages.expanded);
  });

  it("snaps a released drag to its nearest stage", () => {
    expect(getNearestMobileSheetState(90, stages)).toBe("collapsed");
    expect(getNearestMobileSheetState(350, stages)).toBe("peek");
    expect(getNearestMobileSheetState(600, stages)).toBe("expanded");
  });

  it("moves through the expected stages for keyboard and handle actions", () => {
    expect(stepMobileSheetState("collapsed", "up")).toBe("peek");
    expect(stepMobileSheetState("peek", "up")).toBe("expanded");
    expect(stepMobileSheetState("expanded", "down")).toBe("peek");
    expect(stepMobileSheetState("peek", "down")).toBe("collapsed");
  });
});
