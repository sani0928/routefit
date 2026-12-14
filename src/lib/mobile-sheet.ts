export const SHEET_QUERY = "(max-width: 900px)";
export type MobileSheetState = "collapsed" | "peek" | "expanded";

export const COLLAPSED_SHEET_HEIGHT = 44;
export const KEYBOARD_OPEN_THRESHOLD = 120;

// iOS can clip a standalone app above the physical screen edge. Never grow
// the controls past the smaller of the layout and unzoomed visual viewports.
export function standaloneLayoutHeight(innerHeight: number, clientHeight: number, visualHeight: number) {
  // After WebKit expands the app, clientHeight alone can retain the launch
  // height. Accept the new size only when both live measurements agree.
  if (innerHeight > 0 && innerHeight === visualHeight) return innerHeight;
  return Math.floor(Math.min(innerHeight, clientHeight || innerHeight, visualHeight || innerHeight));
}

// Older Home Screen installs can retain the translucent status bar. WebKit
// then reserves its height below the page as well (WebKit bug 313800).
export function hasStandaloneBottomGap(width: number, height: number, screen: { width: number; height: number }, top: number) {
  return top > 0 && width === screen.width && width < height
    && Math.abs(screen.height - height - top) <= 1;
}

export function getMobileSheetStageHeights(layoutViewportHeight: number, topInset: number, width = 0, bottomInset = 0): Record<MobileSheetState, number> {
  const compact = width >= 540 && width <= 900 && layoutViewportHeight <= 480;
  const peek = compact ? 154 : Math.min(layoutViewportHeight * 0.48, 430);
  const expandedMapPeek = Math.min(96, Math.max(72, layoutViewportHeight * 0.1));

  return {
    collapsed: COLLAPSED_SHEET_HEIGHT + bottomInset,
    peek,
    expanded: Math.max(peek, layoutViewportHeight - topInset - expandedMapPeek),
  };
}

export function clampMobileSheetHeight(height: number, stages: Record<MobileSheetState, number>) {
  return Math.min(stages.expanded, Math.max(stages.collapsed, height));
}

export function getNearestMobileSheetState(height: number, stages: Record<MobileSheetState, number>): MobileSheetState {
  return (Object.entries(stages) as Array<[MobileSheetState, number]>).reduce((nearest, candidate) => (
    Math.abs(candidate[1] - height) < Math.abs(nearest[1] - height) ? candidate : nearest
  ))[0];
}

export function stepMobileSheetState(state: MobileSheetState, direction: "up" | "down"): MobileSheetState {
  if (direction === "up") return state === "collapsed" ? "peek" : "expanded";
  return state === "expanded" ? "peek" : "collapsed";
}
