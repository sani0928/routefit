"use client";

import { useEffect, useRef, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { isSharedCurrentLocation, type SharedRouteSnapshot } from "@/features/shared-routes/types";
import { fitMargins, needsFit, observeMapGestures, type ViewportFit } from "@/lib/naver-maps/viewport";
import { routeColor } from "@/lib/route-colors";

type Props = {
  snapshot: SharedRouteSnapshot;
  highlightedSegmentIndex: number | null;
  focusedPlaceIndex: number | null;
  onSegmentSelect: (index: number) => void;
};

const DEFAULT_CENTER = { latitude: 36.3504, longitude: 127.3845 };

function createSharedPlacePopup(place: SharedRouteSnapshot["result"]["orderedPlaces"][number]) {
  const container = document.createElement("div");
  container.className = "nearby-place-popup map-place-popup";

  const name = document.createElement("strong");
  name.className = "map-place-popup-name";
  name.textContent = isSharedCurrentLocation(place) ? "현재 위치" : place.name;

  const address = document.createElement("p");
  address.className = "map-place-popup-address";
  address.textContent = place.address || (isSharedCurrentLocation(place)
    ? "위치정보법에 따라 상세 주소 미표시"
    : `${place.latitude.toFixed(5)}, ${place.longitude.toFixed(5)}`);

  container.append(name, address);
  return container;
}

export function SharedRouteMap({ snapshot, highlightedSegmentIndex, focusedPlaceIndex, onSegmentSelect }: Props) {
  const nodeRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<naver.maps.Map | null>(null);
  const overlaysRef = useRef<naver.maps.OverlayView[]>([]);
  const popupRef = useRef<naver.maps.InfoWindow | null>(null);
  const selectRef = useRef(onSegmentSelect);
  const lastFit = useRef<ViewportFit | null>(null);
  const [sizeRevision, setSizeRevision] = useState(0);
  const clientId = process.env.NEXT_PUBLIC_NAVER_MAP_CLIENT_ID;
  const [mapReady, setMapReady] = useState(false);

  function markManual() {
    if (lastFit.current) lastFit.current.manual = true;
  }

  useEffect(() => { selectRef.current = onSegmentSelect; }, [onSegmentSelect]);

  useEffect(() => {
    if (!clientId || !nodeRef.current || mapRef.current) return;
    let map: naver.maps.Map | null = null;
    let observer: ResizeObserver | null = null;
    let resizeFrame: number | null = null;
    let mounted = true;
    let stopObservingGestures: (() => void) | undefined;

    const initialize = () => {
      if (!mounted || !nodeRef.current || !window.naver || mapRef.current) return;
      map = new window.naver.maps.Map(nodeRef.current, {
        center: new window.naver.maps.LatLng(DEFAULT_CENTER.latitude, DEFAULT_CENTER.longitude),
        zoom: 12,
        zoomControl: false,
      });
      mapRef.current = map;
      lastFit.current = null;
      stopObservingGestures = observeMapGestures(map, nodeRef.current, markManual);
      popupRef.current = new window.naver.maps.InfoWindow({
        content: "",
        maxWidth: 260,
        backgroundColor: "transparent",
        borderWidth: 0,
        disableAnchor: true,
        disableAutoPan: false,
        pixelOffset: new window.naver.maps.Point(0, -12),
        zIndex: 100,
      });
      setMapReady(true);
      const shell = nodeRef.current.parentElement!;
      observer = new ResizeObserver(() => {
        if (resizeFrame !== null) window.cancelAnimationFrame(resizeFrame);
        resizeFrame = window.requestAnimationFrame(() => {
          const rect = shell.getBoundingClientRect();
          if (mounted && map && rect.width && rect.height) {
            map.setSize({ width: Math.round(rect.width), height: Math.round(rect.height) });
            setSizeRevision(n => n + 1);
          }
          resizeFrame = null;
        });
      });
      observer.observe(shell);
    };

    if (window.naver?.maps) initialize();
    else {
      const scriptId = "routefit-naver-map-sdk";
      const existing = document.getElementById(scriptId) as HTMLScriptElement | null;
      if (existing) existing.addEventListener("load", initialize, { once: true });
      else {
        const script = document.createElement("script");
        script.id = scriptId;
        script.src = `https://oapi.map.naver.com/openapi/v3/maps.js?ncpKeyId=${encodeURIComponent(clientId)}`;
        script.async = true;
        script.addEventListener("load", initialize, { once: true });
        document.head.appendChild(script);
      }
    }

    return () => {
      mounted = false;
      observer?.disconnect();
      stopObservingGestures?.();
      if (resizeFrame !== null) window.cancelAnimationFrame(resizeFrame);
      overlaysRef.current.forEach((overlay) => overlay.setMap(null));
      overlaysRef.current = [];
      popupRef.current?.close();
      popupRef.current = null;
      mapRef.current = null;
      setMapReady(false);
    };
  }, [clientId]);

  useEffect(() => {
    if (!mapReady) return;
    const dismissPopupOnOutsidePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest(".nearby-place-popup")) return;
      popupRef.current?.close();
    };
    document.addEventListener("pointerdown", dismissPopupOnOutsidePointerDown, true);
    return () => document.removeEventListener("pointerdown", dismissPopupOnOutsidePointerDown, true);
  }, [mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !window.naver) return;
    popupRef.current?.close();
    overlaysRef.current.forEach((overlay) => overlay.setMap(null));
    overlaysRef.current = [];

    const places = snapshot.result.orderedPlaces;
    places.forEach((place, index) => {
      const position = new window.naver.maps.LatLng(place.latitude, place.longitude);
      const isReturnToStart = snapshot.returnToStart && index === places.length - 1 && isSharedCurrentLocation(place);
      const markerNumber = isReturnToStart ? 1 : index + 1;
      const markerColor = isReturnToStart ? routeColor(0) : routeColor(index);
      const marker = new window.naver.maps.Marker({
        position,
        map,
        title: isSharedCurrentLocation(place) ? "현재 위치" : place.name,
        icon: {
          content: `<div class="map-marker optimized" style="--marker-color:${markerColor}">${markerNumber}</div>`,
          anchor: new window.naver.maps.Point(15, 15),
        },
      });
      window.naver.maps.Event.addListener(marker, "click", () => {
        popupRef.current?.setContent(createSharedPlacePopup(place));
        popupRef.current?.setPosition(position);
        popupRef.current?.open(map, position);
      });
      overlaysRef.current.push(marker);
    });

    snapshot.result.segments.forEach((segment, index) => {
      const path = segment.path.map(([longitude, latitude]) => new window.naver.maps.LatLng(latitude, longitude));
      const selected = highlightedSegmentIndex === index;
      const dimmed = highlightedSegmentIndex !== null && !selected;
      const select = () => selectRef.current(index);
      const hitArea = new window.naver.maps.Polyline({ map, path, strokeColor: routeColor(index), strokeWeight: 20, strokeOpacity: 0.01, clickable: true });
      const line = new window.naver.maps.Polyline({
        map,
        path,
        strokeColor: routeColor(index),
        strokeWeight: selected ? 8 : 4,
        strokeOpacity: dimmed ? 0.3 : (selected ? 1 : 0.8),
        zIndex: selected ? 20 : 10,
        clickable: true,
      });
      window.naver.maps.Event.addListener(hitArea, "click", select);
      window.naver.maps.Event.addListener(line, "click", select);
      overlaysRef.current.push(hitArea, line);
    });

  }, [snapshot, focusedPlaceIndex, highlightedSegmentIndex, mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map || !window.naver?.maps) return;
    const { orderedPlaces, segments, summary } = snapshot.result;
    const key = `${summary.calculatedAt}:${focusedPlaceIndex}:${highlightedSegmentIndex}`;
    const size = map.getSize();
    if (!needsFit(lastFit.current, key, size)) return;
    lastFit.current = { key, width: size.width, height: size.height, manual: false };
    const place = focusedPlaceIndex === null ? null : orderedPlaces[focusedPlaceIndex];
    if (place) {
      map.setZoom(15);
      map.panTo(new window.naver.maps.LatLng(place.latitude, place.longitude));
      return;
    }
    const selected = highlightedSegmentIndex === null ? null : segments[highlightedSegmentIndex];
    const points = selected ? selected.path : snapshot.result.path;
    const [lng, lat] = points[0] ?? [orderedPlaces[0].longitude, orderedPlaces[0].latitude];
    const first = new window.naver.maps.LatLng(lat, lng);
    const bounds = new window.naver.maps.LatLngBounds(first, first);
    for (const [x, y] of points) bounds.extend(new window.naver.maps.LatLng(y, x));
    if (!selected) {
      for (const stop of orderedPlaces) bounds.extend(new window.naver.maps.LatLng(stop.latitude, stop.longitude));
    }
    map.fitBounds(bounds, fitMargins(size));
  }, [focusedPlaceIndex, highlightedSegmentIndex, mapReady, snapshot, sizeRevision]);

  const changeZoom = (amount: number) => {
    const map = mapRef.current;
    if (!map) return;
    markManual();
    map.setZoom(Math.min(21, Math.max(1, map.getZoom() + amount)), true);
  };

  if (!clientId) return <div className="shared-route-map-placeholder">지도를 불러올 수 없습니다.</div>;
  return <div className="shared-route-map-shell" aria-label="공유 동선 지도">
    <div ref={nodeRef} className="shared-route-map" />
    <div className="shared-route-map-controls" aria-label="지도 확대 및 축소">
      <button type="button" onClick={() => changeZoom(1)} aria-label="지도 확대"><Plus aria-hidden="true" /></button>
      <span aria-hidden="true" />
      <button type="button" onClick={() => changeZoom(-1)} aria-label="지도 축소"><Minus aria-hidden="true" /></button>
    </div>
  </div>;
}
