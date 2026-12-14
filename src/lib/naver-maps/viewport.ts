export type ViewportSize = { width: number; height: number };
export type ViewportFit = ViewportSize & { key: string; manual: boolean };

// The SDK canvas ends at the sheet edge. Only reserve space for the marker,
// controls and attribution here. On short screens the padding must shrink too.
export function fitMargins({ width, height }: ViewportSize) {
  const horizontal = Math.min(68, Math.floor(width * 0.18));
  const top = Math.min(56, Math.max(18, Math.floor(height * 0.11)), Math.floor(height / 4));
  const bottom = Math.min(68, Math.max(24, Math.floor(height * 0.15)), Math.floor(height / 4));
  return { left: horizontal, right: horizontal, top, bottom };
}

// Projected extents are in world coordinates. The SDK supplies the pixel
// factor at each zoom, so we can fit a route without mutating the map first.
export function routeCamera(
  size: ViewportSize,
  bounds: { minX: number; minY: number; maxX: number; maxY: number },
  scale: { minZoom: number; maxZoom: number; factor: (zoom: number) => number },
  fixedZoom?: number,
) {
  const { minX, minY, maxX, maxY } = bounds;
  const { left, right, top, bottom } = fitMargins(size);
  const width = size.width - left - right;
  const height = size.height - top - bottom;
  let zoom = fixedZoom ?? Math.floor(scale.maxZoom);
  if (fixedZoom === undefined) {
    while (zoom > Math.ceil(scale.minZoom)) {
      const factor = scale.factor(zoom);
      if ((maxX - minX) * factor <= width && (maxY - minY) * factor <= height) break;
      zoom--;
    }
  }
  const factor = scale.factor(zoom);
  return {
    x: (minX + maxX) / 2 + (right - left) / (2 * factor),
    y: (minY + maxY) / 2 + (bottom - top) / (2 * factor),
    zoom,
  };
}

export function needsFit(previous: ViewportFit | null, key: string, size: ViewportSize) {
  if (size.width <= 0 || size.height <= 0) return false;
  if (!previous || previous.key !== key) return true;
  return !previous.manual && (previous.width !== size.width || previous.height !== size.height);
}

// A zoom_changed event also fires during programmatic fits. Record only user
// gestures so automatic fits can still respond to a later rotation or resize.
export function observeMapGestures(map: naver.maps.Map, node: HTMLElement, onManual: () => void) {
  const events = window.naver.maps.Event;
  const listeners = ["dragstart", "pinchstart", "dblclick"].map(type => events.addListener(map, type, onManual));
  node.addEventListener("wheel", onManual, { passive: true });
  return () => {
    listeners.forEach(listener => window.naver?.maps?.Event.removeListener(listener));
    node.removeEventListener("wheel", onManual);
  };
}
