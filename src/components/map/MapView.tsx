"use client";

import { MapPinOff } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Place, RouteSegment } from "@/features/route-optimization/types/route.types";
import type { SavedPlace } from "@/features/member/types";
import type { PlaceSearchResult } from "@/features/place-search/types";
import { fitMargins, needsFit, observeMapGestures, routeCamera, type ViewportFit } from "@/lib/naver-maps/viewport";
import { SHEET_QUERY } from "@/lib/mobile-sheet";
import { routeColor } from "@/lib/route-colors";


type MapPlace = Omit<Place, "id" | "type">;
type NearbyCandidate = MapPlace & { distanceMeters: number };
type MapFocusPlace = Pick<MapPlace, "latitude" | "longitude">;
type MarkerPopupPlace = Pick<MapPlace, "name" | "latitude" | "longitude"> & { id?: string; providerId?: string };
interface Props { onReadyChange: (ready: boolean) => void; onEditStay?: (id: string) => void; places: Place[]; segments: RouteSegment[]; returnToStart: boolean; highlightedSegmentIndex: number | null; focusedSegmentIndex?: number | null; focusedPlace?: MapFocusPlace | null; focusedPlaceRequestId?: number; fitRouteRequestId?: number; searchResults?: PlaceSearchResult[]; temporaryCurrentLocation?: MapFocusPlace | null; searchResultsFocusRequestId?: number; searchViewportKey?: string; isSearchViewportAdjusting?: boolean; focusedSearchResult?: MapFocusPlace | null; focusedSearchResultRequestId?: number; onSegmentSelect?: (index: number) => void; onMapPlaceSelect: (place: MapPlace) => void; currentLocationActive: boolean; currentLocation?: MapFocusPlace | null; onCurrentLocationUpdate: (place: MapPlace) => void; onMapCenterChange?: (center: { latitude: number; longitude: number }) => void; onSearchResultsVisibilityChange?: (hasVisibleMarker: boolean) => void; onSearchViewportSettlingChange?: (isSettling: boolean) => void; showSearchMapRetry?: boolean; onSearchMapRetry?: () => void; onMapError: (message: string) => void; listPlaces?: (SavedPlace & { color: string })[]; listMarkerMode?: "overview" | "detail"; onListPlaceAdd?: (place: MapPlace) => void; onListPlaceRemove?: (place: MapPlace) => void; isListPlaceAdded?: (place: MapPlace) => boolean; }

const motionDuration = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 220;
const CENTER = { latitude: 36.3504, longitude: 127.3845 };
const MOBILE_SHEET_SETTLE_DURATION_MS = 240;
const markerPopupKey = (scope: string, place: MarkerPopupPlace) => `${scope}:${place.id ?? place.providerId ?? place.name}:${place.latitude}:${place.longitude}`;

type MapMargin = ReturnType<typeof fitMargins>;

function isPlaceInsideVisibleMapArea(map: naver.maps.Map, place: MapFocusPlace, margin: MapMargin) {
  const size = map.getSize();
  const projection = map.getProjection();
  const center = projection.fromCoordToPoint(map.getCenter());
  const point = projection.fromCoordToPoint(new window.naver.maps.LatLng(place.latitude, place.longitude));
  const factor = projection.factor(map.getZoom());
  const x = (point.x - center.x) * factor + (size.width / 2);
  const y = (point.y - center.y) * factor + (size.height / 2);
  return x >= margin.left && x <= size.width - margin.right && y >= margin.top && y <= size.height - margin.bottom;
}

function getPathFocusTarget(map: naver.maps.Map, path: [number, number][], fixedZoom?: number) {
  const size = map.getSize();
  const projection = map.getProjection();
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [longitude, latitude] of path) {
    const { x, y } = projection.fromCoordToPoint(new window.naver.maps.LatLng(latitude, longitude));
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  const { x, y, zoom } = routeCamera(size, { minX, minY, maxX, maxY }, {
    minZoom: map.getMinZoom(),
    maxZoom: map.getMaxZoom(),
    factor: level => projection.factor(level),
  }, fixedZoom);
  return { center: projection.fromPointToCoord(new window.naver.maps.Point(x, y)), zoom };
}

function createPlaceInfoContent(place: MapPlace, action?: { label: string; onClick: () => void; className?: string }) {
  const container = document.createElement("div");
  container.className = "nearby-place-popup map-place-popup";
  const name = document.createElement("strong");
  name.className = "map-place-popup-name";
  name.textContent = place.name;
  const address = document.createElement("p");
  address.className = "map-place-popup-address";
  address.textContent = place.address || `${place.latitude.toFixed(5)}, ${place.longitude.toFixed(5)}`;
  container.append(name, address);
  if (action) {
    const actionButton = document.createElement("button");
    actionButton.type = "button";
    actionButton.className = `current-location-start${action.className ? ` ${action.className}` : ""}`;
    actionButton.textContent = action.label;
    actionButton.addEventListener("click", action.onClick);
    container.append(actionButton);
  }
  return container;
}

function createCurrentLocationPopupContent(address?: string) {
  const container = document.createElement("div");
  container.className = "nearby-place-popup map-place-popup current-location-popup";
  const name = document.createElement("strong");
  name.className = "map-place-popup-name";
  name.textContent = "현재 위치";
  const addressLine = document.createElement("p");
  addressLine.className = "map-place-popup-address";
  addressLine.textContent = address ?? "주소 확인 중";
  const notice = document.createElement("small");
  notice.textContent = "GPS 위치라 실제 주소와 다를 수 있습니다.";
  container.append(name, addressLine, notice);
  return container;
}

export function MapView({ onReadyChange, onEditStay, places, segments, returnToStart, highlightedSegmentIndex, focusedSegmentIndex, focusedPlace, focusedPlaceRequestId, fitRouteRequestId = 0, searchResults, temporaryCurrentLocation, searchResultsFocusRequestId, searchViewportKey, isSearchViewportAdjusting = false, focusedSearchResult, focusedSearchResultRequestId, onSegmentSelect, onMapPlaceSelect, currentLocationActive, currentLocation, onCurrentLocationUpdate, onMapCenterChange, onSearchResultsVisibilityChange, onSearchViewportSettlingChange, showSearchMapRetry = false, onSearchMapRetry, onMapError, listPlaces, listMarkerMode, onListPlaceAdd, onListPlaceRemove, isListPlaceAdded }: Props) {
  const viewRef = useRef<HTMLDivElement>(null);
  const nodeRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<naver.maps.Map | null>(null);
  const overlays = useRef<naver.maps.OverlayView[]>([]);
  const currentLocationMarkerRef = useRef<naver.maps.Marker | null>(null);
  const temporaryLocationMarkerRef = useRef<naver.maps.Marker | null>(null);
  const currentLocationAddressRef = useRef<string | null>(null);
  const currentLocationCoordinatesRef = useRef<{ latitude: number; longitude: number } | null>(null);
  const currentLocationAddressRequestIdRef = useRef(0);
  const lastFit = useRef<ViewportFit | null>(null);
  const markManual = useCallback(() => { if (lastFit.current) lastFit.current.manual = true; }, []);
  const popupRef = useRef<naver.maps.InfoWindow | null>(null);
  const requestIdRef = useRef(0);
  const popupOpenRef = useRef(false);
  const popupMarkerKeyRef = useRef<string | null>(null);
  const selectRef = useRef(onMapPlaceSelect);
  const segmentSelectRef = useRef(onSegmentSelect);
  const currentLocationUpdateRef = useRef(onCurrentLocationUpdate);
  const mapCenterChangeRef = useRef(onMapCenterChange);
  const searchResultsVisibilityChangeRef = useRef(onSearchResultsVisibilityChange);
  const searchViewportSettlingChangeRef = useRef(onSearchViewportSettlingChange);
  const searchMarkerVisibilityRef = useRef<() => void>(() => {});
  const errorRef = useRef(onMapError);
  const listAddRef = useRef(onListPlaceAdd);
  const listRemoveRef = useRef(onListPlaceRemove);
  const isListPlaceAddedRef = useRef(isListPlaceAdded);
  const clientId = process.env.NEXT_PUBLIC_NAVER_MAP_CLIENT_ID;
  const [mapFailure, setMapFailure] = useState<"network" | "auth" | null>(null);
  const [viewportRevision, setViewportRevision] = useState(0);
  const [mapInitialized, setMapInitialized] = useState(false);
  useEffect(() => { onReadyChange(mapInitialized && !mapFailure); }, [mapInitialized, mapFailure, onReadyChange]);
  const [isSearchRetryRendered, setSearchRetryRendered] = useState(false);
  const [isSearchRetryVisible, setSearchRetryVisible] = useState(false);
  const zoomBy = useCallback((amount: number) => {
    const map = mapRef.current;
    if (!map || !window.naver?.maps) return;

    const targetZoom = Math.max(
      Math.ceil(map.getMinZoom()),
      Math.min(Math.floor(map.getMaxZoom()), map.getZoom() + amount),
    );
    if (targetZoom === map.getZoom()) return;
    markManual();

    map.morph(map.getCenter(), targetZoom, { duration: motionDuration(), easing: "easeOutCubic" } as naver.maps.TransitionOptions);
  }, [markManual]);

  const updateCurrentLocationPlace = useCallback((latitude: number, longitude: number, address?: string | null) => {
    currentLocationUpdateRef.current({
      name: "현재 위치",
      address: address ?? currentLocationAddressRef.current ?? "현재 위치",
      latitude,
      longitude,
      stayDurationMinutes: 0,
      isCurrentLocation: true,
    });
  }, []);

  const resolveCurrentLocationAddress = useCallback(async (latitude: number, longitude: number) => {
    const requestId = ++currentLocationAddressRequestIdRef.current;

    try {
      const response = await fetch(`/api/maps/reverse-geocode?lat=${latitude}&lng=${longitude}`);
      const body = await response.json() as { address?: string };
      if (requestId !== currentLocationAddressRequestIdRef.current) return;

      const currentCoordinates = currentLocationCoordinatesRef.current;
      if (!currentCoordinates || Math.abs(currentCoordinates.latitude - latitude) > 0.000001 || Math.abs(currentCoordinates.longitude - longitude) > 0.000001) return;

      currentLocationAddressRef.current = response.ok && body.address && body.address !== "주소 정보 없음"
        ? body.address
        : "주소 정보를 찾지 못했습니다.";
    } catch {
      if (requestId !== currentLocationAddressRequestIdRef.current) return;
      currentLocationAddressRef.current = "주소 정보를 찾지 못했습니다.";
    }

    updateCurrentLocationPlace(latitude, longitude, currentLocationAddressRef.current);
    if (popupOpenRef.current) popupRef.current?.setContent(createCurrentLocationPopupContent(currentLocationAddressRef.current));
  }, [updateCurrentLocationPlace]);

  const renderCurrentLocationMarker = useCallback((latitude: number, longitude: number) => {
    const activeMap = mapRef.current;
    if (!activeMap || !window.naver?.maps) return;

    const previousCoordinates = currentLocationCoordinatesRef.current;
    const coordinatesChanged = !previousCoordinates
      || Math.abs(previousCoordinates.latitude - latitude) > 0.000001
      || Math.abs(previousCoordinates.longitude - longitude) > 0.000001;
    const position = new window.naver.maps.LatLng(latitude, longitude);

    if (currentLocationMarkerRef.current) {
      currentLocationMarkerRef.current.setPosition(position);
    } else {
      const marker = new window.naver.maps.Marker({
        position,
        map: activeMap,
        title: "현재 위치",
        icon: { content: '<div class="current-location-marker"><span></span></div>', anchor: new window.naver.maps.Point(11, 11) },
      });

      window.naver.maps.Event.addListener(marker, "click", () => {
        const coordinates = currentLocationCoordinatesRef.current;
        const map = mapRef.current;
        if (!coordinates || !map) return;

        const markerPosition = new window.naver.maps.LatLng(coordinates.latitude, coordinates.longitude);
        popupMarkerKeyRef.current = null;
        popupRef.current?.setContent(createCurrentLocationPopupContent(currentLocationAddressRef.current ?? undefined));
        popupRef.current?.setPosition(markerPosition);
        popupRef.current?.open(map, markerPosition);
        popupOpenRef.current = true;
        if (!currentLocationAddressRef.current) void resolveCurrentLocationAddress(coordinates.latitude, coordinates.longitude);
      });
      currentLocationMarkerRef.current = marker;
    }

    currentLocationCoordinatesRef.current = { latitude, longitude };
    if (coordinatesChanged) {
      currentLocationAddressRef.current = null;
      if (popupOpenRef.current) popupRef.current?.setContent(createCurrentLocationPopupContent());
    }

    updateCurrentLocationPlace(latitude, longitude);
    if (coordinatesChanged || !currentLocationAddressRef.current) void resolveCurrentLocationAddress(latitude, longitude);


  }, [resolveCurrentLocationAddress, updateCurrentLocationPlace]);
  useEffect(() => {
    selectRef.current = onMapPlaceSelect;
    segmentSelectRef.current = onSegmentSelect;
    currentLocationUpdateRef.current = onCurrentLocationUpdate;
    mapCenterChangeRef.current = onMapCenterChange;
    searchResultsVisibilityChangeRef.current = onSearchResultsVisibilityChange;
    searchViewportSettlingChangeRef.current = onSearchViewportSettlingChange;
    errorRef.current = onMapError;
    listAddRef.current = onListPlaceAdd;
    listRemoveRef.current = onListPlaceRemove;
    isListPlaceAddedRef.current = isListPlaceAdded;
  }, [onMapPlaceSelect, onSegmentSelect, onCurrentLocationUpdate, onMapCenterChange, onSearchResultsVisibilityChange, onSearchViewportSettlingChange, onMapError, onListPlaceAdd, onListPlaceRemove, isListPlaceAdded]);

  useEffect(() => {
    const map = mapRef.current;
    if (!mapInitialized || !map || !window.naver?.maps) return;
    const syncMapCenter = () => {
      const center = map.getCenter() as naver.maps.LatLng;
      mapCenterChangeRef.current?.({ latitude: center.lat(), longitude: center.lng() });
    };
    syncMapCenter();
    const listener = window.naver.maps.Event.addListener(map, "idle", syncMapCenter);
    return () => window.naver?.maps?.Event.removeListener(listener);
  }, [mapInitialized]);

  useEffect(() => {
    if (!mapInitialized || currentLocationActive) return;
    currentLocationMarkerRef.current?.setMap(null);
    currentLocationMarkerRef.current = null;
    currentLocationAddressRef.current = null;
    currentLocationCoordinatesRef.current = null;
    popupRef.current?.close();
  }, [currentLocationActive, mapInitialized]);

  useEffect(() => {
    if (!mapInitialized || !currentLocation) return;
    renderCurrentLocationMarker(currentLocation.latitude, currentLocation.longitude);
  }, [currentLocation?.latitude, currentLocation?.longitude, mapInitialized, renderCurrentLocationMarker]);

  useEffect(() => {
    const map = mapRef.current;
    if (!mapInitialized || !map || !window.naver?.maps) return;
    if (!temporaryCurrentLocation) {
      temporaryLocationMarkerRef.current?.setMap(null);
      temporaryLocationMarkerRef.current = null;
      return;
    }

    const position = new window.naver.maps.LatLng(temporaryCurrentLocation.latitude, temporaryCurrentLocation.longitude);
    if (temporaryLocationMarkerRef.current) {
      temporaryLocationMarkerRef.current.setPosition(position);
      return;
    }

    temporaryLocationMarkerRef.current = new window.naver.maps.Marker({
      position,
      map,
      title: "검색 기준 현재 위치",
      icon: { content: '<div class="current-location-marker temporary-current-location-marker"><span></span></div>', anchor: new window.naver.maps.Point(11, 11) },
    });
  }, [temporaryCurrentLocation?.latitude, temporaryCurrentLocation?.longitude, mapInitialized]);

  useEffect(() => {
    const map = mapRef.current;
    if (!mapInitialized || !map || !window.naver?.maps) return;
    const updateSearchMarkerVisibility = () => {
      if (searchResults === undefined) {
        searchResultsVisibilityChangeRef.current?.(false);
        return;
      }
      const margin = { top: 18, right: 18, bottom: 18, left: 18 };
      searchResultsVisibilityChangeRef.current?.(searchResults.some((place) => isPlaceInsideVisibleMapArea(map, place, margin)));
    };
    searchMarkerVisibilityRef.current = updateSearchMarkerVisibility;
    updateSearchMarkerVisibility();
    const listener = window.naver.maps.Event.addListener(map, "idle", updateSearchMarkerVisibility);
    return () => {
      window.naver?.maps?.Event.removeListener(listener);
      searchMarkerVisibilityRef.current = () => {};
    };
  }, [searchResults, mapInitialized]);

  useEffect(() => {
    if (!window.matchMedia(SHEET_QUERY).matches) {
      searchViewportSettlingChangeRef.current?.(false);
      return;
    }
    searchViewportSettlingChangeRef.current?.(true);
    if (isSearchViewportAdjusting) return;
    const settleTimer = window.setTimeout(() => {
      searchViewportSettlingChangeRef.current?.(false);
      searchMarkerVisibilityRef.current();
    }, MOBILE_SHEET_SETTLE_DURATION_MS + 40);
    return () => window.clearTimeout(settleTimer);
  }, [searchViewportKey, isSearchViewportAdjusting, mapInitialized]);

  useEffect(() => {
    if (showSearchMapRetry) {
      setSearchRetryRendered(true);
      const frame = window.requestAnimationFrame(() => setSearchRetryVisible(true));
      return () => window.cancelAnimationFrame(frame);
    }

    setSearchRetryVisible(false);
    const removeTimer = window.setTimeout(() => setSearchRetryRendered(false), 200);
    return () => window.clearTimeout(removeTimer);
  }, [showSearchMapRetry]);

  useEffect(() => {
    if (!clientId || !nodeRef.current || mapRef.current) return;
    const createPopupContent = (candidates?: NearbyCandidate[], addressFallback?: MapPlace) => {
      const container = document.createElement("div");
      container.className = "nearby-place-popup";
      if (!candidates) { container.innerHTML = '<div class="nearby-place-loading"><span></span>주변 장소를 찾는 중</div>'; return container; }
      if (candidates.length === 0 && !addressFallback) { container.innerHTML = '<p class="nearby-place-empty">이 위치의 주소를 찾지 못했습니다.</p>'; return container; }
      const title = document.createElement("p"); title.className = "nearby-place-title"; title.textContent = "이 위치를 추가할까요?"; container.appendChild(title);
      candidates.forEach((candidate) => {
        const button = document.createElement("button"); button.type = "button"; button.className = "nearby-place-option";
        const name = document.createElement("strong"); name.textContent = candidate.name;
        const distance = document.createElement("span"); distance.textContent = `${candidate.distanceMeters}m`;
        button.append(name, distance);
        button.addEventListener("click", () => { selectRef.current(candidate); popupRef.current?.close(); popupOpenRef.current = false; });
        container.appendChild(button);
      });
      if (addressFallback) {
        const button = document.createElement("button"); button.type = "button"; button.className = "nearby-place-option nearby-address-option";
        const name = document.createElement("strong"); name.textContent = addressFallback.address || addressFallback.name;
        button.appendChild(name);
        button.addEventListener("click", () => { selectRef.current(addressFallback); popupRef.current?.close(); popupOpenRef.current = false; });
        container.appendChild(button);
      }
      return container;
    };
    let previousWidth = 0;
    let previousHeight = 0;
    let resizeTimer: number | undefined;
    let stopObservingGestures: (() => void) | undefined;
    let resizeObserver: ResizeObserver | null = null;
    let resizeFrame: number | null = null;
    let syncMapSize: (() => void) | null = null;
    let removePopupOutsideDismissal: (() => void) | null = null;
    const init = () => {
      if (!nodeRef.current || !window.naver?.maps || mapRef.current) return;
      const map = new window.naver.maps.Map(nodeRef.current, { center: new window.naver.maps.LatLng(CENTER.latitude, CENTER.longitude), zoom: window.matchMedia(SHEET_QUERY).matches ? 13 : 12, zoomControl: false });
      mapRef.current = map;
      lastFit.current = null;
      stopObservingGestures = observeMapGestures(map, nodeRef.current, markManual);
      setMapInitialized(true);
      syncMapSize = () => {
        if (resizeFrame !== null) window.cancelAnimationFrame(resizeFrame);
        resizeFrame = window.requestAnimationFrame(() => {
          const rect = viewRef.current?.getBoundingClientRect();
          if (!window.naver?.maps || !rect || rect.width <= 0 || rect.height <= 0) return;
          resizeFrame = null;
          const width = Math.round(rect.width);
          const height = Math.round(rect.height);
          if (width === previousWidth && height === previousHeight) return;
          previousWidth = width;
          previousHeight = height;
          map.setSize({ width, height });
          // Resize the SDK throughout a drag, but fit once after it settles.
          window.clearTimeout(resizeTimer);
          resizeTimer = window.setTimeout(() => setViewportRevision(n => n + 1), 80);
        });
      };
      resizeObserver = new ResizeObserver(syncMapSize);
      // NAVER SDK가 nodeRef의 인라인 크기를 직접 변경하므로, 안정적인 상위 뷰를 관찰한다.
      resizeObserver.observe(viewRef.current ?? nodeRef.current);
      window.addEventListener("resize", syncMapSize);
      syncMapSize();
      popupRef.current = new window.naver.maps.InfoWindow({ content: createPopupContent([]), maxWidth: 260, backgroundColor: "transparent", borderWidth: 0, disableAnchor: true, disableAutoPan: false, pixelOffset: new window.naver.maps.Point(0, -12), zIndex: 100 });
      let longPressTimer: number | null = null;
      let longPressTriggered = false;
      const cancelLongPress = () => {
        if (longPressTimer !== null) window.clearTimeout(longPressTimer);
        longPressTimer = null;
      };
      const findNearbyAt = async (coordinate: naver.maps.LatLng) => {
        const latitude = coordinate.lat();
        const longitude = coordinate.lng();
        const requestId = ++requestIdRef.current;
        popupMarkerKeyRef.current = null;
        popupRef.current?.setContent(createPopupContent());
        popupRef.current?.setPosition(coordinate);
        popupRef.current?.open(map, coordinate);
        popupOpenRef.current = true;
        try {
          const response = await fetch(`/api/places/nearby?lat=${latitude}&lng=${longitude}`);
          const body = await response.json() as { results?: NearbyCandidate[]; error?: { message?: string } };
          if (requestId !== requestIdRef.current) return;
          if (!response.ok) throw new Error(body.error?.message || "주변 장소를 찾지 못했습니다.");
          const candidates = body.results ?? [];
          let addressFallback: MapPlace | undefined;
          try {
            const reverseResponse = await fetch(`/api/maps/reverse-geocode?lat=${latitude}&lng=${longitude}`);
            const reverseBody = await reverseResponse.json() as { address?: string };
            if (requestId !== requestIdRef.current) return;
            if (reverseResponse.ok && reverseBody.address && reverseBody.address !== "주소 정보 없음") {
              addressFallback = { name: reverseBody.address, address: reverseBody.address, latitude, longitude };
            }
          } catch { /* 주소 선택지는 생략하고 주변 장소 후보를 계속 제공합니다. */ }
          popupRef.current?.setContent(createPopupContent(candidates, addressFallback));
        } catch (reason) {
          if (requestId !== requestIdRef.current) return;
          popupRef.current?.close();
          popupOpenRef.current = false;
          popupMarkerKeyRef.current = null;
          errorRef.current(reason instanceof Error ? reason.message : "주변 장소를 찾지 못했습니다.");
        }
      };
      const beginLongPress = (event: naver.maps.PointerEvent) => {
        cancelLongPress();
        longPressTriggered = false;
        const coordinate = event.coord as naver.maps.LatLng;
        longPressTimer = window.setTimeout(() => {
          longPressTimer = null;
          longPressTriggered = true;
          void findNearbyAt(coordinate);
        }, 550);
      };
      const cancelOnGesture = () => cancelLongPress();
      window.naver.maps.Event.addListener(map, "mousedown", beginLongPress);
      window.naver.maps.Event.addListener(map, "touchstart", beginLongPress);
      window.naver.maps.Event.addListener(map, "mouseup", cancelOnGesture);
      window.naver.maps.Event.addListener(map, "touchend", cancelOnGesture);
      window.naver.maps.Event.addListener(map, "dragstart", cancelOnGesture);
      window.naver.maps.Event.addListener(map, "pinchstart", cancelOnGesture);
      window.naver.maps.Event.addListener(map, "click", () => {
        if (longPressTriggered) {
          longPressTriggered = false;
          return;
        }
        if (popupOpenRef.current) {
          requestIdRef.current += 1;
          popupRef.current?.close();
          popupOpenRef.current = false;
          popupMarkerKeyRef.current = null;
        }
      });
      const dismissPopupOnOutsidePointerDown = (event: PointerEvent) => {
        if (!popupOpenRef.current) return;
        if (event.target instanceof Element && event.target.closest(".nearby-place-popup")) return;
        requestIdRef.current += 1;
        popupRef.current?.close();
        popupOpenRef.current = false;
        popupMarkerKeyRef.current = null;
      };
      document.addEventListener("pointerdown", dismissPopupOnOutsidePointerDown, true);
      removePopupOutsideDismissal = () => document.removeEventListener("pointerdown", dismissPopupOnOutsidePointerDown, true);
    };
    // Share the SDK with the read-only viewer. Removing a pending script during
    // Strict Mode remounts can load two SDKs and invalidate the first map.
    const scriptId = "routefit-naver-map-sdk";
    const existing = document.getElementById(scriptId);
    const script = existing ?? document.createElement("script");
    const sdkWindow = window as Window & { navermap_authFailure?: () => void };
    const previousAuthFailure = sdkWindow.navermap_authFailure;
    const failed = (reason: "auth" | "network") => {
      removePopupOutsideDismissal?.();
      setMapFailure(reason);
      setMapInitialized(false);
      mapRef.current = null;
      resizeObserver?.disconnect();
    };
    const authFailure = () => failed("auth");
    const networkFailure = () => { script.remove(); failed("network"); };
    sdkWindow.navermap_authFailure = authFailure;
    if (window.naver?.maps) init();
    else {
      script.addEventListener("load", init, { once: true });
      script.addEventListener("error", networkFailure, { once: true });
      if (!existing && script instanceof HTMLScriptElement) {
        script.id = scriptId;
        script.src = `https://oapi.map.naver.com/openapi/v3/maps.js?ncpKeyId=${encodeURIComponent(clientId)}`;
        script.async = true;
        document.head.appendChild(script);
      }
    }
    return () => {
      if (sdkWindow.navermap_authFailure === authFailure) sdkWindow.navermap_authFailure = previousAuthFailure;
      script.removeEventListener("load", init);
      script.removeEventListener("error", networkFailure);
      removePopupOutsideDismissal?.();
      stopObservingGestures?.();
      window.clearTimeout(resizeTimer);
      resizeObserver?.disconnect();
      if (syncMapSize) window.removeEventListener("resize", syncMapSize);
      if (resizeFrame !== null) window.cancelAnimationFrame(resizeFrame);
      if (!window.naver?.maps) return;
      popupRef.current?.close();
      currentLocationMarkerRef.current?.setMap(null);
      currentLocationMarkerRef.current = null;
      temporaryLocationMarkerRef.current?.setMap(null);
      temporaryLocationMarkerRef.current = null;
      popupRef.current = null;
      popupOpenRef.current = false;
      popupMarkerKeyRef.current = null;
      setMapInitialized(false);
      mapRef.current?.destroy();
      mapRef.current = null;
    };
  }, [clientId, markManual]);

  useEffect(() => {
    const map = mapRef.current; if (!map || !window.naver?.maps || !mapInitialized) return;
    overlays.current.forEach((overlay) => overlay.setMap(null)); overlays.current = [];
    const isSearchResults = searchResults !== undefined;
    const markerPlaces = searchResults ?? listPlaces ?? places.filter((place) => !place.isCurrentLocation);
    const markerScope = isSearchResults ? "search" : listPlaces ? `list:${listPlaces.map((place) => place.id).join("|")}` : "route";
    const isOptimized = !isSearchResults && !listPlaces && segments.length > 0;
    const visibleMarkerPopupKeys = new Set(markerPlaces.map((place) => markerPopupKey(markerScope, place)));
    if (popupMarkerKeyRef.current && !visibleMarkerPopupKeys.has(popupMarkerKeyRef.current)) {
      popupRef.current?.close();
      popupOpenRef.current = false;
      popupMarkerKeyRef.current = null;
    }
    markerPlaces.forEach((place, index) => {
      const position = new window.naver.maps.LatLng(place.latitude, place.longitude);
      const visitOrder = isSearchResults || listPlaces || !("id" in place)
        ? index + 1
        : places.findIndex((candidate) => candidate.id === place.id) + 1;
      const isStart = visitOrder === 1;
      const isDestination = !returnToStart && visitOrder === places.length;
      const roleClass = isStart ? "start" : isDestination ? "destination" : "waypoint";
      const label = String(visitOrder);
      const listColor = listPlaces?.[index]?.color;
      const markerStyle = listColor ? ` style="--marker-color:${listColor}"` : "";
      const markerClass = isSearchResults
        ? "search-result"
        : listPlaces
          ? "optimized"
          : `${!isOptimized && !isStart && !isDestination ? "route-place " : ""}${roleClass}`;
      const isOverviewListMarker = listMarkerMode === "overview";
      const markerContent = isOverviewListMarker
        ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s7-5.1 7-12a7 7 0 1 0-14 0c0 6.9 7 12 7 12Z"/><circle cx="12" cy="9" r="2.4"/></svg>'
        : !listPlaces && !isSearchResults && (isStart || isDestination)
          ? `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="${isStart ? "M21 3 3 10l8 3 3 8z" : "M5 21V4h8l1 3h6v9h-7l-1-3H5"}"/></svg>`
          : label;
      const marker = new window.naver.maps.Marker({ position, map, title: place.name, icon: { content: `<div class="map-marker ${markerClass}${isOverviewListMarker ? " list-place" : ""}"${markerStyle}>${markerContent}</div>`, anchor: new window.naver.maps.Point(18, 18) } });
      window.naver.maps.Event.addListener(marker, "click", () => {
        requestIdRef.current += 1;
        const popupPlace = { name: place.name, address: place.address, latitude: place.latitude, longitude: place.longitude };
        const popupKey = markerPopupKey(markerScope, place);
        const isAddedToRoute = Boolean(listPlaces && isListPlaceAddedRef.current?.(popupPlace));
        const stop = places[visitOrder - 1];
        const edit = isOptimized && onEditStay && stop && !isStart && !isDestination && !stop.isCurrentLocation
          ? {
            label: "체류 시간 변경",
            onClick: () => {
              popupRef.current?.close();
              popupOpenRef.current = false;
              popupMarkerKeyRef.current = null;
              onEditStay(stop.id);
            },
          } : undefined;
        const action = listPlaces
          ? isAddedToRoute
            ? {
              label: "방문 장소 제거",
              className: "map-place-popup-remove",
              onClick: () => {
                listRemoveRef.current?.(popupPlace);
                popupRef.current?.close();
                popupOpenRef.current = false;
                popupMarkerKeyRef.current = null;
              },
            }
            : {
              label: "방문 장소 추가",
              onClick: () => {
                listAddRef.current?.(popupPlace);
                popupRef.current?.close();
                popupOpenRef.current = false;
                popupMarkerKeyRef.current = null;
              },
            }
          : edit;
        popupRef.current?.setContent(createPlaceInfoContent(popupPlace, action));
        popupRef.current?.setPosition(position);
        popupRef.current?.open(map, position);
        popupOpenRef.current = true;
        popupMarkerKeyRef.current = popupKey;
      });
      overlays.current.push(marker);
    });
    if (!listPlaces && !isSearchResults) segments.forEach((segment, index) => {
      if (segment.path.length < 2) return;
      const path = segment.path.map(([longitude, latitude]) => new window.naver.maps.LatLng(latitude, longitude));
      const color = routeColor(index);
      const isHighlighted = highlightedSegmentIndex === index;
      const isDimmed = highlightedSegmentIndex !== null && !isHighlighted;
      const selectSegment = () => segmentSelectRef.current?.(index);
      const hitArea = new window.naver.maps.Polyline({ map, path, strokeColor: color, strokeWeight: 22, strokeOpacity: 0.01, clickable: true });
      const polyline = new window.naver.maps.Polyline({
        map,
        path,
        strokeColor: color,
        strokeWeight: isHighlighted ? 8 : 6,
        strokeOpacity: isDimmed ? 0.35 : 0.95,
        zIndex: isHighlighted ? 20 : 10,
        clickable: true,
      });
      window.naver.maps.Event.addListener(hitArea, "click", selectSegment);
      window.naver.maps.Event.addListener(polyline, "click", selectSegment);
      const outline = new window.naver.maps.Polyline({
        map, path, strokeColor: "#ffffff", strokeWeight: isHighlighted ? 12 : 10,
        strokeOpacity: isDimmed ? 0.45 : 0.95, zIndex: isHighlighted ? 19 : 9, clickable: false,
      });
      overlays.current.push(hitArea, outline, polyline);
    });
  }, [places, segments, returnToStart, onEditStay, highlightedSegmentIndex, listPlaces, listMarkerMode, searchResults, mapInitialized]);

  // One camera owner for route, segment, saved list and search. A resize must
  // never race an explicit point selection or refit on hover/stay edits.
  useEffect(() => {
    const map = mapRef.current;
    if (!mapInitialized || !map || !window.naver?.maps || isSearchViewportAdjusting) return;
    const mobile = window.matchMedia(SHEET_QUERY).matches;
    const segment = focusedSegmentIndex == null ? null : segments[focusedSegmentIndex];
    const point = searchResults ? focusedSearchResult ?? searchResults[0] : focusedPlace;
    const items = listPlaces ?? places;
    const single = point || (!segment && items.length === 1);
    let key: string;
    if (point) {
      const request = searchResults
        ? focusedSearchResult ? focusedSearchResultRequestId : searchResultsFocusRequestId
        : focusedPlaceRequestId;
      key = `${searchResults ? "search" : listPlaces ? "saved" : "stop"}:${point.latitude}:${point.longitude}:${request}`;
    } else if (searchResults) {
      return;
    } else if (segment) {
      key = `segment:${fitRouteRequestId}:${focusedSegmentIndex}`;
    } else {
      if (!items.length) { lastFit.current = null; return; }
      const group = listPlaces ? "list" : segments.length ? "result" : "planner";
      key = `${group}:${fitRouteRequestId}:${items.map(p => [p.id, p.latitude, p.longitude].join(":")).join("|")}`;
    }

    const fit = () => {
      if (mapRef.current !== map || !window.naver?.maps || document.documentElement.hasAttribute("data-mobile-keyboard-open")) return;
      const size = map.getSize();
      if (!needsFit(lastFit.current, key, size)) return;
      // Expanded sheets leave just a sliver of map. Preserve the current zoom
      // until the user reveals the map, rather than fitting into that strip.
      if (mobile && searchViewportKey === "expanded" && !single) return;
      const path: [number, number][] = [];
      if (point) path.push([point.longitude, point.latitude]);
      else if (segment) {
        for (const coordinate of segment.path) path.push(coordinate);
      } else {
        for (const place of items) path.push([place.longitude, place.latitude]);
        if (!listPlaces) {
          for (const leg of segments) for (const coordinate of leg.path) path.push(coordinate);
        }
      }
      if (!path.length) return;
      const zoom = single ? Math.max(map.getZoom(), mobile ? 15 : 16) : undefined;
      const target = getPathFocusTarget(map, path, zoom);
      const transition = { duration: motionDuration(), easing: "easeOutCubic" } as naver.maps.TransitionOptions;
      lastFit.current = { key, width: size.width, height: size.height, manual: false };
      if (map.getZoom() === target.zoom) map.panTo(target.center, transition);
      else map.morph(target.center, target.zoom, transition);
    };

    const timer = window.setTimeout(fit, mobile && !lastFit.current ? MOBILE_SHEET_SETTLE_DURATION_MS : 32);
    return () => window.clearTimeout(timer);
  }, [
    mapInitialized, viewportRevision, isSearchViewportAdjusting, searchViewportKey,
    places, segments, listPlaces, fitRouteRequestId, focusedSegmentIndex, focusedPlace, focusedPlaceRequestId,
    searchResults, searchResultsFocusRequestId, focusedSearchResult, focusedSearchResultRequestId,
  ]);

  if (mapFailure || !clientId) {
    const auth = mapFailure === "auth";
    return <div role="status" className="map-placeholder">
      <div>
        <MapPinOff size={32} aria-hidden="true" />
        <strong>{auth ? "네이버 지도 인증에 실패했어요" : !clientId ? "지도가 설정되지 않았어요" : "지도를 불러오지 못했어요"}</strong>
        <p>장소나 주소를 검색해 동선을 만들 수 있어요.</p>
        {mapFailure === "network" && <p>네트워크 연결을 확인한 뒤 새로고침해 주세요.</p>}
        {process.env.NODE_ENV === "development" && auth && <small>개발용 지도 설정에 현재 호스트가 등록되어 있는지 확인하세요.</small>}
      </div>
    </div>;
  }

  return (
    <div ref={viewRef} className="map-view">
      <div ref={nodeRef} className="map-canvas" aria-label={"NAVER 지도"} />
      {isSearchRetryRendered && <button type="button" className={`map-search-retry${isSearchRetryVisible ? " visible" : ""}`} onClick={onSearchMapRetry}>이 지도에서 다시 검색</button>}
      {mapInitialized && <div className="map-zoom-control" aria-label={"지도 확대 및 축소"}>
        <button type="button" aria-label={"지도 확대"} onClick={() => zoomBy(1)}>
          +
        </button>
        <span aria-hidden="true" />
        <button type="button" aria-label={"지도 축소"} onClick={() => zoomBy(-1)}>
          −
        </button>
      </div>}
    </div>
  );
}
