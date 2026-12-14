"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type TouchEvent as ReactTouchEvent } from "react";
import {
  KEYBOARD_OPEN_THRESHOLD,
  SHEET_QUERY as MOBILE_QUERY,
  clampMobileSheetHeight,
  getMobileSheetStageHeights,
  getNearestMobileSheetState,
  hasStandaloneBottomGap,
  standaloneLayoutHeight,
  stepMobileSheetState,
  type MobileSheetState,
} from "@/lib/mobile-sheet";

export type MobileTab = "places" | "lists" | "results";
export type { MobileSheetState } from "@/lib/mobile-sheet";

type MobileSheetDrag = {
  startX: number;
  startY: number;
  sheetState: MobileSheetState;
  startHeight: number;
  scrollContainers: HTMLElement[];
  pointerId: number;
  inputSource: "pointer" | "touch";
  fromHandle: boolean;
  claimed: boolean;
};


const DRAG_CLAIM_DISTANCE = 10;
const DRAG_COMMIT_DISTANCE = 42;
const HANDLE_TAP_DISTANCE = 18;

function isIosTouchDevice() {
  const userAgent = navigator.userAgent;
  return /iPad|iPhone|iPod/.test(userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function getSheetStageHeights() {
  const planner = document.querySelector<HTMLElement>(".rf-planner");
  const style = planner && getComputedStyle(planner);
  const top = Number.parseFloat(style?.paddingTop ?? "") || 0;
  const bottom = Number.parseFloat(style?.getPropertyValue("--sheet-bottom-inset") ?? "") || 0;
  return getMobileSheetStageHeights(planner?.clientHeight || window.innerHeight, top, window.innerWidth, bottom);
}

function clampSheetHeight(height: number) {
  return clampMobileSheetHeight(height, getSheetStageHeights());
}

function getNearestSheetState(height: number): MobileSheetState {
  return getNearestMobileSheetState(height, getSheetStageHeights());
}
function isMobileViewport() {
  return typeof window !== "undefined" && window.matchMedia(MOBILE_QUERY).matches;
}

function isInteractiveTarget(target: EventTarget | null) {
  return target instanceof Element && Boolean(target.closest("button, input, textarea, select, a, [role=button], [contenteditable=true]"));
}

function isTextInputTarget(target: EventTarget | null) {
  return target instanceof Element && Boolean(target.closest("input, textarea, select, [contenteditable=true]"));
}

function findScrollableAncestors(target: EventTarget | null, sheet: HTMLElement) {
  const scrollContainers: HTMLElement[] = [];
  let element = target instanceof HTMLElement ? target : null;

  while (element) {
    const overflowY = window.getComputedStyle(element).overflowY;
    if ((overflowY === "auto" || overflowY === "scroll") && element.scrollHeight > element.clientHeight) {
      scrollContainers.push(element);
    }
    if (element === sheet) break;
    element = element.parentElement;
  }

  return scrollContainers;
}

export function useMobileSheetController(initialTab: MobileTab = "places") {
  const [mobileTab, setMobileTab] = useState<MobileTab>(initialTab);
  const [mobileSheetState, setMobileSheetState] = useState<MobileSheetState>("peek");
  const [mobileSheetDragging, setMobileSheetDragging] = useState(false);
  const dragRef = useRef<MobileSheetDrag | null>(null);
  const dragPreviewClearFrameRef = useRef<number | null>(null);
  const stableViewportRef = useRef({ width: 0, height: 0 });
  const pendingSearchFocusRef = useRef(false);
  const pendingNativeInputFocusRef = useRef<HTMLElement | null>(null);
  const searchFocusCheckTimerRef = useRef<number | null>(null);
  const searchFocusScrollTimerRef = useRef<number | null>(null);

  const dragPreviewFrameRef = useRef<number | null>(null);
  const pendingDragPreviewHeightRef = useRef<number | null>(null);
  const dragPreviewActiveRef = useRef(false);

  const clearSearchFocusCheck = useCallback(() => {
    if (searchFocusCheckTimerRef.current !== null) {
      window.clearTimeout(searchFocusCheckTimerRef.current);
      searchFocusCheckTimerRef.current = null;
    }
    if (searchFocusScrollTimerRef.current !== null) {
      window.clearTimeout(searchFocusScrollTimerRef.current);
      searchFocusScrollTimerRef.current = null;
    }
  }, []);

  const keepFocusedInputVisible = useCallback(() => {
    if (!pendingSearchFocusRef.current || !isMobileViewport()) return;

    const root = document.documentElement;
    if (!root.hasAttribute("data-mobile-keyboard-open")) return;

    const activeElement = document.activeElement;
    if (!isTextInputTarget(activeElement) || !(activeElement instanceof HTMLElement)) {
      pendingSearchFocusRef.current = false;
      return;
    }

    const sheet = activeElement.closest<HTMLElement>(".rf-sheet");
    if (!sheet) {
      pendingSearchFocusRef.current = false;
      return;
    }

    const visualViewport = window.visualViewport;
    const viewportTop = Math.round(visualViewport?.offsetTop ?? 0) + 12;
    const viewportBottom = Math.round((visualViewport?.offsetTop ?? 0) + (visualViewport?.height ?? window.innerHeight)) - 12;
    const inputRect = activeElement.getBoundingClientRect();
    const isInputVisible = inputRect.top >= viewportTop && inputRect.bottom <= viewportBottom;
    pendingSearchFocusRef.current = false;

    if (isInputVisible) return;

    // Safari has completed its native focus scroll at this point. Only expand
    // when the focused input is still covered, instead of competing on tap.
    setMobileSheetState("expanded");
    searchFocusScrollTimerRef.current = window.setTimeout(() => {
      searchFocusScrollTimerRef.current = null;
      if (document.activeElement !== activeElement) return;

      const content = sheet.querySelector<HTMLElement>(".rf-scroll");
      if (!content) return;

      const nextInputRect = activeElement.getBoundingClientRect();
      const nextViewportBottom = Math.round((window.visualViewport?.offsetTop ?? 0) + (window.visualViewport?.height ?? window.innerHeight)) - 12;
      if (nextInputRect.bottom > nextViewportBottom) {
        content.scrollBy({ top: nextInputRect.bottom - nextViewportBottom, behavior: "auto" });
      }
    }, 260);
  }, []);

  const scheduleFocusedInputVisibilityCheck = useCallback(() => {
    if (!pendingSearchFocusRef.current || searchFocusCheckTimerRef.current !== null) return;

    searchFocusCheckTimerRef.current = window.setTimeout(() => {
      searchFocusCheckTimerRef.current = null;
      keepFocusedInputVisible();
    }, 32);
  }, [keepFocusedInputVisible]);

  useEffect(() => () => clearSearchFocusCheck(), [clearSearchFocusCheck]);

  useEffect(() => {
    if (mobileSheetState !== "expanded") return;

    const target = pendingNativeInputFocusRef.current;
    if (!target) return;

    const focusTarget = () => {
      if (pendingNativeInputFocusRef.current !== target) return;
      pendingNativeInputFocusRef.current = null;
      if (!target.isConnected) return;
      target.focus({ preventScroll: true });
    };
    const sheet = target.closest<HTMLElement>(".rf-sheet");
    const onTransitionEnd = (event: TransitionEvent) => {
      if (event.target === sheet && event.propertyName === "height") focusTarget();
    };

    sheet?.addEventListener("transitionend", onTransitionEnd);
    const fallbackDelay = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 300;
    const fallbackTimer = window.setTimeout(focusTarget, fallbackDelay);

    return () => {
      sheet?.removeEventListener("transitionend", onTransitionEnd);
      window.clearTimeout(fallbackTimer);
    };
  }, [mobileSheetState]);

  useEffect(() => {
    const deferPeekInputFocus = (event: TouchEvent) => {
      if (!isMobileViewport() || !isIosTouchDevice() || mobileSheetState !== "peek") return;

      const target = event.target;
      if (!isTextInputTarget(target) || !(target instanceof HTMLElement)) return;
      const input = target.closest<HTMLElement>("input:not([type=checkbox]):not([type=radio]), textarea, select, [contenteditable=true]");
      const sheet = input?.closest(".rf-sheet");
      if (!input || !sheet) return;

      // Do not let iOS focus the field while it is still moving the peek sheet.
      // Consuming this touch also prevents its synthetic click from landing on a
      // button exposed underneath the panel during the height transition.
      event.preventDefault();
      event.stopPropagation();
      pendingNativeInputFocusRef.current = input;
      setMobileSheetState("expanded");
    };

    document.addEventListener("touchstart", deferPeekInputFocus, { capture: true, passive: false });
    return () => document.removeEventListener("touchstart", deferPeekInputFocus, { capture: true });
  }, [mobileSheetState]);

  const cancelDeferredPreviewClear = useCallback(() => {
    if (dragPreviewClearFrameRef.current !== null) {
      window.cancelAnimationFrame(dragPreviewClearFrameRef.current);
      dragPreviewClearFrameRef.current = null;
    }
  }, []);

  const commitDragPreview = useCallback((height: number) => {
    if (dragPreviewFrameRef.current !== null) {
      window.cancelAnimationFrame(dragPreviewFrameRef.current);
      dragPreviewFrameRef.current = null;
    }
    pendingDragPreviewHeightRef.current = null;
    document.documentElement.style.setProperty("--mobile-sheet-drag-height", `${Math.round(height)}px`);
  }, []);

  const showDragPreview = useCallback((height: number) => {
    cancelDeferredPreviewClear();
    pendingDragPreviewHeightRef.current = height;

    if (!dragPreviewActiveRef.current) {
      dragPreviewActiveRef.current = true;
      setMobileSheetDragging(true);
    }

    if (dragPreviewFrameRef.current !== null) return;
    dragPreviewFrameRef.current = window.requestAnimationFrame(() => {
      dragPreviewFrameRef.current = null;
      const nextHeight = pendingDragPreviewHeightRef.current;
      if (nextHeight === null) return;
      pendingDragPreviewHeightRef.current = null;
      document.documentElement.style.setProperty("--mobile-sheet-drag-height", `${Math.round(nextHeight)}px`);
    });
  }, [cancelDeferredPreviewClear]);

  const clearDragPreview = useCallback(() => {
    cancelDeferredPreviewClear();
    if (dragPreviewFrameRef.current !== null) {
      window.cancelAnimationFrame(dragPreviewFrameRef.current);
      dragPreviewFrameRef.current = null;
    }
    pendingDragPreviewHeightRef.current = null;
    dragPreviewActiveRef.current = false;
    document.documentElement.style.removeProperty("--mobile-sheet-drag-height");
    setMobileSheetDragging(false);
  }, [cancelDeferredPreviewClear]);

  const deferDragPreviewClear = useCallback(() => {
    cancelDeferredPreviewClear();
    dragPreviewClearFrameRef.current = window.requestAnimationFrame(() => {
      dragPreviewActiveRef.current = false;
      setMobileSheetDragging(false);
      dragPreviewClearFrameRef.current = window.requestAnimationFrame(() => {
        dragPreviewClearFrameRef.current = null;
        document.documentElement.style.removeProperty("--mobile-sheet-drag-height");
      });
    });
  }, [cancelDeferredPreviewClear]);

  useEffect(() => {
    if (!isMobileViewport()) return;
    const frame = window.requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
    return () => window.cancelAnimationFrame(frame);
  }, [mobileSheetState]);

  useEffect(() => {
    if (!isMobileViewport()) return;

    const preventNestedScroll = (event: TouchEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.inputSource !== "touch" || event.touches.length !== 1 || !event.cancelable) return;
      if (!(event.target instanceof Element) || !event.target.closest(".rf-sheet")) return;
      if (event.target.closest(".rf-grip")) return;

      const touch = Array.from(event.touches).find((item) => item.identifier === drag.pointerId);
      if (!touch) return;
      const verticalDistance = touch.clientY - drag.startY;
      const horizontalDistance = touch.clientX - drag.startX;
      if (Math.abs(horizontalDistance) > Math.abs(verticalDistance)) return;

      const expandsSheet = drag.sheetState === "peek";
      const collapsesExpandedSheet = drag.sheetState === "expanded"
        && verticalDistance > 0
        && (drag.fromHandle || drag.scrollContainers.every((container) => container.scrollTop <= 1));
      if (expandsSheet || collapsesExpandedSheet) event.preventDefault();
    };

    document.addEventListener("touchmove", preventNestedScroll, { passive: false });
    return () => document.removeEventListener("touchmove", preventNestedScroll);
  }, [mobileSheetState]);

  useEffect(() => {
    const mediaQuery = window.matchMedia(MOBILE_QUERY);
    const legacyMediaQuery = mediaQuery as MediaQueryList & {
      addListener(listener: (event: MediaQueryListEvent) => void): void;
      removeListener(listener: (event: MediaQueryListEvent) => void): void;
    };
    const root = document.documentElement;
    const visualViewport = window.visualViewport;
    const standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true
      || (isIosTouchDevice() && window.matchMedia("(display-mode: standalone), (display-mode: fullscreen)").matches);
    const planner = standalone ? document.querySelector<HTMLElement>(".rf-planner") : null;

    const syncVisibleViewport = () => {
      if (!mediaQuery.matches) {
        planner?.removeAttribute("data-bottom-gap");
        root.style.removeProperty("--mobile-visual-viewport-height");
        root.style.removeProperty("--mobile-layout-viewport-height");
        root.removeAttribute("data-mobile-keyboard-open");
        stableViewportRef.current = { width: 0, height: 0 };
        return;
      }

      const width = window.innerWidth;
      const visibleHeight = Math.floor(visualViewport?.height || window.innerHeight);
      // Pinch zoom pans a smaller viewport over the same layout.
      const zoomed = (visualViewport?.scale ?? 1) > 1;
      const layoutViewportHeight = standalone
        ? standaloneLayoutHeight(window.innerHeight, root.clientHeight, zoomed ? window.innerHeight : visibleHeight)
        : Math.max(visibleHeight, window.innerHeight, root.clientHeight);
      const viewportChanged = stableViewportRef.current.width !== width;

      // A shorter window at the same width is also a real resize. Only retain
      // the pre-keyboard height while a field can actually open the keyboard.
      const editing = isTextInputTarget(document.activeElement);
      if (!editing || viewportChanged || layoutViewportHeight > stableViewportRef.current.height) {
        stableViewportRef.current = { width, height: layoutViewportHeight };
      }

      const layoutHeight = stableViewportRef.current.height || layoutViewportHeight;
      if (planner && !zoomed) {
        const top = Number.parseFloat(getComputedStyle(planner).paddingTop);
        planner.toggleAttribute("data-bottom-gap", hasStandaloneBottomGap(width, layoutHeight, window.screen, top));
      }
      const keyboardHeight = Math.max(0, layoutHeight - visibleHeight);
      // A modal owns its own scrolling. Don't collapse the map underneath it.
      const keyboardOpen = editing && !document.activeElement?.closest("dialog")
        && keyboardHeight >= KEYBOARD_OPEN_THRESHOLD;
      root.style.setProperty("--mobile-visual-viewport-height", `${visibleHeight}px`);
      root.style.setProperty("--mobile-layout-viewport-height", `${layoutHeight}px`);
      root.toggleAttribute("data-mobile-keyboard-open", keyboardOpen);
      if (keyboardOpen) scheduleFocusedInputVisibilityCheck();
    };

    syncVisibleViewport();
    window.addEventListener("pageshow", syncVisibleViewport);
    visualViewport?.addEventListener("resize", syncVisibleViewport);
    visualViewport?.addEventListener("scroll", syncVisibleViewport);
    window.addEventListener("resize", syncVisibleViewport);
    document.addEventListener("focusin", syncVisibleViewport);
    document.addEventListener("focusout", syncVisibleViewport);
    if ("addEventListener" in mediaQuery) mediaQuery.addEventListener("change", syncVisibleViewport);
    else legacyMediaQuery.addListener(syncVisibleViewport);

    return () => {
      planner?.removeAttribute("data-bottom-gap");
      window.removeEventListener("pageshow", syncVisibleViewport);
      visualViewport?.removeEventListener("resize", syncVisibleViewport);
      visualViewport?.removeEventListener("scroll", syncVisibleViewport);
      window.removeEventListener("resize", syncVisibleViewport);
      document.removeEventListener("focusin", syncVisibleViewport);
      document.removeEventListener("focusout", syncVisibleViewport);
      if ("removeEventListener" in mediaQuery) mediaQuery.removeEventListener("change", syncVisibleViewport);
      else legacyMediaQuery.removeListener(syncVisibleViewport);
      root.style.removeProperty("--mobile-visual-viewport-height");
      root.style.removeProperty("--mobile-layout-viewport-height");
      root.removeAttribute("data-mobile-keyboard-open");
    };
  }, [scheduleFocusedInputVisibilityCheck]);

  const stepMobileSheet = useCallback((direction: "up" | "down") => {
    setMobileSheetState((current) => stepMobileSheetState(current, direction));
  }, []);

  const cycleMobileSheet = useCallback(() => {
    setMobileSheetState((current) => current === "collapsed" ? "peek" : current === "peek" ? "expanded" : "collapsed");
  }, []);

  const selectMobileTab = useCallback((nextTab: MobileTab) => {
    const isActiveTab = mobileTab === nextTab;
    setMobileTab(nextTab);
    setMobileSheetState((currentSheetState) => {
      if (!isActiveTab || currentSheetState === "collapsed") return "peek";
      return currentSheetState === "peek" ? "expanded" : "peek";
    });
  }, [mobileTab]);

  const prepareSearchFocus = useCallback(() => {
    if (!isMobileViewport()) return;
    // iOS에서는 키보드가 열린 뒤 시트를 확장하면 Safari의 포커스 스크롤과
    // 충돌한다. 네이티브 포커스 직전에 expanded 상태만 먼저 요청한다.
    pendingSearchFocusRef.current = false;
    clearSearchFocusCheck();
    setMobileSheetState("expanded");
  }, [clearSearchFocusCheck]);

  const prepareSheetInputFocus = useCallback(() => {
    if (!isMobileViewport()) return;
    pendingSearchFocusRef.current = false;
    clearSearchFocusCheck();
    setMobileSheetState("expanded");
  }, [clearSearchFocusCheck]);

  const canClaimDrag = useCallback((drag: MobileSheetDrag, direction: "up" | "down") => {
    if (drag.fromHandle || drag.sheetState === "peek") return true;
    if (drag.sheetState === "collapsed") return false;
    if (direction === "up") return false;

    // 중첩된 목록과 시트 본문 모두 최상단일 때만 아래 스와이프를 시트 축소로 해석한다.
    return drag.scrollContainers.every((container) => container.scrollTop <= 1);
  }, []);

  const beginDrag = useCallback((input: Omit<MobileSheetDrag, "claimed" | "scrollContainers" | "startHeight"> & { target: EventTarget | null; sheet: HTMLElement }) => {
    if (!isMobileViewport() || (input.target instanceof Element && input.target.closest(".rf-grip, .search-results, .recent-searches"))) return;
    if (document.documentElement.hasAttribute("data-mobile-keyboard-open")) return;
    if (!input.fromHandle && input.sheetState !== "peek" && isInteractiveTarget(input.target)) return;

    dragRef.current = {
      startX: input.startX,
      startY: input.startY,
      sheetState: input.sheetState,
      startHeight: getSheetStageHeights()[input.sheetState],
      scrollContainers: input.fromHandle ? [] : findScrollableAncestors(input.target, input.sheet),
      pointerId: input.pointerId,
      inputSource: input.inputSource,
      fromHandle: input.fromHandle,
      claimed: false,
    };
  }, []);

  const moveDrag = useCallback((clientX: number, clientY: number, preventDefault: () => void, pointerId: number, inputSource: MobileSheetDrag["inputSource"]) => {
    const drag = dragRef.current;
    if (!drag || drag.inputSource !== inputSource || drag.pointerId !== pointerId) return false;

    const distance = clientY - drag.startY;
    const horizontalDistance = clientX - drag.startX;
    if (!drag.claimed && Math.abs(horizontalDistance) > Math.abs(distance)) {
      // Once a side swipe starts, its trailing vertical motion cannot grab the sheet.
      if (!drag.fromHandle && Math.abs(horizontalDistance) >= DRAG_CLAIM_DISTANCE) dragRef.current = null;
      return false;
    }
    if (!drag.claimed && Math.abs(distance) >= DRAG_CLAIM_DISTANCE) {
      const direction = distance < 0 ? "up" : "down";
      if (!canClaimDrag(drag, direction)) return false;
      drag.claimed = true;
    }

    if (drag.claimed) {
      showDragPreview(clampSheetHeight(drag.startHeight - distance));
      preventDefault();
      return true;
    }

    return false;
  }, [canClaimDrag, showDragPreview]);

  const endDrag = useCallback((clientY: number, pointerId: number, inputSource: MobileSheetDrag["inputSource"]) => {
    const drag = dragRef.current;
    if (!drag || drag.inputSource !== inputSource || drag.pointerId !== pointerId) return;
    dragRef.current = null;

    const distance = clientY - drag.startY;
    if (!drag.claimed) {
      if (drag.fromHandle && Math.abs(distance) < HANDLE_TAP_DISTANCE) cycleMobileSheet();
      return;
    }

    const finalHeight = clampSheetHeight(drag.startHeight - distance);
    const nextSheetState = getNearestSheetState(finalHeight);
    commitDragPreview(getSheetStageHeights()[nextSheetState]);
    setMobileSheetState(nextSheetState);
    deferDragPreviewClear();
  }, [commitDragPreview, cycleMobileSheet, deferDragPreviewClear]);

  const cancelDrag = useCallback((inputSource?: MobileSheetDrag["inputSource"]) => {
    if (!inputSource || dragRef.current?.inputSource === inputSource) {
      dragRef.current = null;
      clearDragPreview();
    }
  }, [clearDragPreview]);

  const onSheetPointerDown = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    if (!event.isPrimary || event.pointerType === "touch") return;
    beginDrag({
      startX: event.clientX,
      startY: event.clientY,
      sheetState: mobileSheetState,
      pointerId: event.pointerId,
      inputSource: "pointer",
      fromHandle: false,
      target: event.target,
      sheet: event.currentTarget,
    });
  }, [beginDrag, mobileSheetState]);

  const onSheetPointerMove = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    if (event.pointerType === "touch") return;
    if (moveDrag(event.clientX, event.clientY, () => event.preventDefault(), event.pointerId, "pointer")) {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
  }, [moveDrag]);

  const onSheetPointerUp = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    if (event.pointerType === "touch") return;
    const hasCapture = event.currentTarget.hasPointerCapture(event.pointerId);
    endDrag(event.clientY, event.pointerId, "pointer");
    if (hasCapture) event.currentTarget.releasePointerCapture(event.pointerId);
  }, [endDrag]);

  const onSheetPointerCancel = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    if (event.pointerType !== "touch") cancelDrag("pointer");
  }, [cancelDrag]);

  const onHandlePointerDown = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    if (!event.isPrimary || event.pointerType === "touch") return;
    beginDrag({
      startX: event.clientX,
      startY: event.clientY,
      sheetState: mobileSheetState,
      pointerId: event.pointerId,
      inputSource: "pointer",
      fromHandle: true,
      target: event.target,
      sheet: event.currentTarget.closest(".rf-sheet") ?? event.currentTarget,
    });
  }, [beginDrag, mobileSheetState]);

  const onSheetTouchStart = useCallback((event: ReactTouchEvent<HTMLElement>) => {
    if (event.touches.length !== 1) return;
    if (event.target instanceof Element && event.target.closest(".drag-handle:not(.placeholder):not(.disabled)")) return;
    // iOS only treats an input focus as keyboard-eligible while it remains a
    // native touch action. Do not register that touch as a sheet drag.
    if (isTextInputTarget(event.target)) return;
    const touch = event.touches[0];
    const fromHandle = event.target instanceof Element && Boolean(event.target.closest(".rf-handle"));
    beginDrag({
      startX: touch.clientX,
      startY: touch.clientY,
      sheetState: mobileSheetState,
      pointerId: touch.identifier,
      inputSource: "touch",
      fromHandle,
      target: event.target,
      sheet: event.currentTarget,
    });
  }, [beginDrag, mobileSheetState]);

  const onSheetTouchMove = useCallback((event: ReactTouchEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.inputSource !== "touch") return;
    const touch = Array.from(event.touches).find((item) => item.identifier === drag.pointerId);
    if (!touch) return;
    // React의 합성 touchmove는 passive일 수 있다. 스크롤 잠금은 상태별 touch-action으로 처리한다.
    moveDrag(touch.clientX, touch.clientY, () => undefined, touch.identifier, "touch");
  }, [moveDrag]);

  const onSheetTouchEnd = useCallback((event: ReactTouchEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.inputSource !== "touch") return;
    const touch = Array.from(event.changedTouches).find((item) => item.identifier === drag.pointerId);
    if (!touch) return;
    // 손잡이는 touchend에서 직접 처리한다. 시트 이동 후 같은 좌표의 다른 버튼에
    // 브라우저가 합성 클릭을 보내지 않도록 이 터치의 기본 동작만 취소한다.
    if (drag.fromHandle && event.cancelable) event.preventDefault();
    endDrag(touch.clientY, touch.identifier, "touch");
  }, [endDrag]);

  const sheetGestureHandlers = useMemo(() => ({
    onPointerDown: onSheetPointerDown,
    onPointerMove: onSheetPointerMove,
    onPointerUp: onSheetPointerUp,
    onPointerCancel: onSheetPointerCancel,
    onTouchStart: onSheetTouchStart,
    onTouchMove: onSheetTouchMove,
    onTouchEnd: onSheetTouchEnd,
    onTouchCancel: () => cancelDrag("touch"),
  }), [cancelDrag, onSheetPointerCancel, onSheetPointerDown, onSheetPointerMove, onSheetPointerUp, onSheetTouchEnd, onSheetTouchMove, onSheetTouchStart]);

  const handlePointerHandlers = useMemo(() => ({
    onPointerDown: onHandlePointerDown,
    onPointerMove: onSheetPointerMove,
    onPointerUp: onSheetPointerUp,
    onPointerCancel: onSheetPointerCancel,
  }), [onHandlePointerDown, onSheetPointerCancel, onSheetPointerMove, onSheetPointerUp]);

  return {
    mobileTab,
    mobileSheetState,
    mobileSheetDragging,
    setMobileTab,
    setMobileSheetState,
    selectMobileTab,
    prepareSearchFocus,
    prepareSheetInputFocus,
    stepMobileSheet,
    cycleMobileSheet,
    sheetGestureHandlers,
    handlePointerHandlers,
  };
}
