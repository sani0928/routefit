import { describe, expect, it } from "vitest";
import {
  clampMobileSheetHeight,
  getMobileSheetStageHeights,
  getNearestMobileSheetState,
  hasStandaloneBottomGap,
  standaloneLayoutHeight,
  stepMobileSheetState,
} from "./mobile-sheet";

describe("mobile sheet layout", () => {
  const stages = getMobileSheetStageHeights(800, 64);

  it("avoids duplicate bottom padding only when the top inset is missing from the visible screen", () => {
    const screen = { width: 402, height: 874 };
    expect(hasStandaloneBottomGap(402, 812, screen, 62)).toBe(true);
    expect(hasStandaloneBottomGap(402, 874, screen, 62)).toBe(false);
    expect(hasStandaloneBottomGap(402, 812, screen, 0)).toBe(false);
    expect(hasStandaloneBottomGap(402, 460, screen, 62)).toBe(false);
    expect(hasStandaloneBottomGap(874, 402, screen, 62)).toBe(false);
    expect(hasStandaloneBottomGap(320, 812, screen, 62)).toBe(false);
  });

  it("keeps the sheet inside the 812px visible area on a 874px iPhone screen", () => {
    const height = standaloneLayoutHeight(874, 874, 812);
    expect(height).toBe(812);
    expect(standaloneLayoutHeight(812, 874, 874)).toBe(812);
    expect(standaloneLayoutHeight(812, 812, 812)).toBe(812);
    const sheet = getMobileSheetStageHeights(height, 62, 402, 34);
    expect(sheet.collapsed).toBe(78);
    expect(sheet.peek).toBeCloseTo(389.76);
    expect(sheet.expanded).toBeCloseTo(668.8);
  });

  it("uses the restored viewport when clientHeight still reports the launch size", () => {
    expect(standaloneLayoutHeight(874, 812, 812)).toBe(812);
    expect(standaloneLayoutHeight(874, 812, 874)).toBe(874);
  });

  it("respects rotation and does not stretch a partial window to the full screen", () => {
    expect(standaloneLayoutHeight(874, 874, 874)).toBe(874);
    expect(standaloneLayoutHeight(402, 402, 402)).toBe(402);
    expect(standaloneLayoutHeight(600, 600, 599.8)).toBe(599);
    expect(standaloneLayoutHeight(600, 0, 0)).toBe(600);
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
