"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { ArrowLeft, Bookmark, ChevronUp, CircleHelp, LocateFixed, Route, Waypoints } from "lucide-react";
import { MapView } from "@/components/map/MapView";
import { MemberHeader } from "@/components/member/MemberHeader";
import { LoginIntroDialog } from "@/components/member/LoginIntroDialog";
import { SavePlaceDialog } from "@/components/member/SavePlaceDialog";
import { SavedPlacesPanel } from "@/components/member/SavedPlacesPanel";
import { LocationSearch } from "@/components/route-planner/LocationSearch";
import { SearchResultsSheet } from "@/components/route-planner/SearchResultsSheet";
import { PlaceList } from "@/components/route-planner/PlaceList";
import { StayDialog } from "@/components/route-planner/StayDialog";
import { SHEET_QUERY } from "@/lib/mobile-sheet";
import { changePlaceLists } from "@/lib/member/change-place-lists";
import { canStay, roadKey, routeSchedule, syncStays } from "@/lib/route-schedule";
import { CalculationStatus, RouteSummary } from "@/components/route-planner/RouteSummary";
import type { MemberPlaceList, MemberState, SavedPlace } from "@/features/member/types";
import type { FixedVisitOrder, OptimizationResponse, Place } from "@/features/route-optimization/types/route.types";
import { notify } from "@/lib/notify";
import { requestCurrentLocationCoordinates } from "@/lib/current-location";
import { useMobileSheetController } from "@/hooks/useMobileSheetController";
import { usePlaceLists, type SavePlaceInput } from "@/hooks/usePlaceLists";
import { usePlaceSearch, type SearchResultSort } from "@/hooks/usePlaceSearch";
import { useRoutePlanner, type RouteResultSnapshot } from "@/hooks/useRoutePlanner";
import { useRouteSharing } from "@/hooks/useRouteSharing";
import type { PlaceSearchResult } from "@/features/place-search/types";

type PlaceInput = Omit<Place, "id" | "type">;
type AddPlaceResult = { added: boolean; message?: string };

type LocationCoordinates = Pick<Place, "latitude" | "longitude">;
const CURRENT_LOCATION_RECALCULATE_DISTANCE_METERS = 150;
const newId = () => crypto.randomUUID();
const NO_SEGMENTS: OptimizationResponse["segments"] = [];
const GUEST_WORKSPACE_KEY = "routefit-guest-workspace";

type WorkspaceSnapshot = {
  returnToStart: boolean;
  places: Place[];
  fixedVisitOrders: FixedVisitOrder[];
};

function readGuestWorkspace(): WorkspaceSnapshot | null {
  try {
    const raw = window.sessionStorage.getItem(GUEST_WORKSPACE_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<WorkspaceSnapshot>;
    if (typeof value.returnToStart !== "boolean" || !Array.isArray(value.places) || !Array.isArray(value.fixedVisitOrders)) return null;
    return { returnToStart: value.returnToStart, places: value.places, fixedVisitOrders: value.fixedVisitOrders };
  } catch {
    return null;
  }
}
const normalizePlaceRoles = (items: Place[]) => {
  return items.map((place, index) => ({
    ...place,
    ...(place.isCurrentLocation ? { isCurrentLocation: true, stayDurationMinutes: 0 } : {}),
    type: index === 0 ? "START" as const : "WAYPOINT" as const,
  }));
};
function distanceInMeters(first: LocationCoordinates, second: LocationCoordinates) {
  const earthRadiusMeters = 6_371_000;
  const toRadians = (degrees: number) => degrees * Math.PI / 180;
  const latitudeDelta = toRadians(second.latitude - first.latitude);
  const longitudeDelta = toRadians(second.longitude - first.longitude);
  const a = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(toRadians(first.latitude)) * Math.cos(toRadians(second.latitude)) * Math.sin(longitudeDelta / 2) ** 2;

  return 2 * earthRadiusMeters * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function resolveCurrentLocationAddress({ latitude, longitude }: LocationCoordinates) {
  try {
    const response = await fetch(`/api/maps/reverse-geocode?lat=${latitude}&lng=${longitude}`);
    const body = await response.json() as { address?: string };
    if (response.ok && body.address?.trim()) return body.address;
  } catch {
    // Route calculation can continue when a human-readable address is unavailable.
  }

  return "현재 위치";
}

function isFixedOrderValid(fixed: FixedVisitOrder, items: Place[]) {
  const index = items.findIndex((place) => place.id === fixed.placeId);
  return index > 0 && fixed.visitOrder >= 2 && fixed.visitOrder <= items.length;
}

type MobileSheetHandleProps = {
  expanded: boolean;
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => void;
  onStep: (direction: "up" | "down") => void;
};

function MobileSheetHandle({ expanded, onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onStep }: MobileSheetHandleProps) {
  return <button
    type="button"
    className="rf-handle"
    aria-label="콘텐츠 패널 높이 조절"
    aria-expanded={expanded}
    onPointerDown={(event) => { event.stopPropagation(); onPointerDown(event); }}
    onPointerMove={(event) => { event.stopPropagation(); onPointerMove(event); }}
    onPointerUp={(event) => { event.stopPropagation(); onPointerUp(event); }}
    onPointerCancel={(event) => { event.stopPropagation(); onPointerCancel(event); }}
    onKeyDown={(event) => {
      if (event.key === "ArrowUp") { event.preventDefault(); onStep("up"); }
      if (event.key === "ArrowDown") { event.preventDefault(); onStep("down"); }
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onStep(expanded ? "down" : "up"); }
    }}
  >
    <span aria-hidden="true" />
  </button>;
}

export function RouteFitPlanner() {
  const { places, setPlaces, returnToStart, setReturnToStart, fixedVisitOrders, setFixedVisitOrders, result, setResult, resultSnapshot, setResultSnapshot, routeNeedsRecalculation, setRouteNeedsRecalculation, status, setStatus, hoveredSegmentIndex, setHoveredSegmentIndex, selectedSegmentIndex, setSelectedSegmentIndex } = useRoutePlanner();
  const { isSharingRoute, setIsSharingRoute, shareDialogUrl, setShareDialogUrl } = useRouteSharing();
  const { member, setMember, memberStateReady, setMemberStateReady, workspaceRestored, setWorkspaceRestored, listManagerOpen, setListManagerOpen, selectedListId, setSelectedListId, focusedSavedPlace, setFocusedSavedPlace, focusedSavedPlaceRequest, setFocusedSavedPlaceRequest, savedPlacesByListId, setSavedPlacesByListId, saveTarget, setSaveTarget } = usePlaceLists();
  const { searchQuery, setSearchQuery, searchMapResults, setSearchMapResults, searchResultSort, setSearchResultSort, searchCurrentLocation, setSearchCurrentLocation, searchCurrentLocationLocating, setSearchCurrentLocationLocating, mapCenter, setMapCenter, searchMapCenter, setSearchMapCenter, searchMapCenterRequest, setSearchMapCenterRequest, hasVisibleSearchResult, setHasVisibleSearchResult, isSearchResultsLoading, setSearchResultsLoading, isSearchViewportSettling, setSearchViewportSettling, searchResultsFocusRequest, setSearchResultsFocusRequest, focusedSearchResult, setFocusedSearchResult, focusedSearchResultRequest, setFocusedSearchResultRequest, searchCurrentLocationRequestRef } = usePlaceSearch();
  const [mapReady, setMapReady] = useState(false);
  const shareDialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (shareDialogUrl) shareDialogRef.current?.showModal(); }, [shareDialogUrl]);
  const [stayId, setStayId] = useState<string | null>(null);
  const [searchReset, setSearchReset] = useState(0);
  const [departure, setDeparture] = useState<string | null>(null);
  const [currentLocationLocating, setCurrentLocationLocating] = useState(false);
  const [focusedRoutePlace, setFocusedRoutePlace] = useState<LocationCoordinates | null>(null);
  const [focusedRoutePlaceRequest, setFocusedRoutePlaceRequest] = useState(0);
  const [fitRouteRequest, setFitRouteRequest] = useState(0);
  const [savedListIdsByProviderId, setSavedListIdsByProviderId] = useState<Record<string, string[]>>({});
  const [isLoginIntroOpen, setIsLoginIntroOpen] = useState(false);
  const quickSearchMatchesAbortRef = useRef<AbortController | null>(null);
  const workspaceRestoredRef = useRef(false);
  const calculatedCurrentLocationRef = useRef<LocationCoordinates | null>(null);
  const routeInputVersionRef = useRef(0);
  const {
    mobileTab,
    mobileSheetState,
    mobileSheetDragging,
    setMobileTab,
    setMobileSheetState,
    prepareSearchFocus,
    stepMobileSheet,
    sheetGestureHandlers,
    handlePointerHandlers,
  } = useMobileSheetController();
  const returnExpanded = useRef(false);

  const start = places[0];
  const currentLocation = places.find((place) => place.isCurrentLocation) ?? null;
  const currentLocationActive = currentLocation !== null;
  const isRouteCalculationInProgress = ["LOCATING_CURRENT_LOCATION", "BUILDING_MATRIX", "OPTIMIZING", "FETCHING_FINAL_ROUTE"].includes(status);
  const showSearchResultMarkers = searchQuery !== null && mobileTab === "places" && !listManagerOpen;
  const activeList = member.placeLists.find((list) => list.id === selectedListId) ?? null;
  const savedListPlaces = selectedListId ? savedPlacesByListId[selectedListId] ?? [] : [];
  const mapListPlaces = useMemo(() => {
    if (!listManagerOpen) return undefined;
    if (activeList) return savedListPlaces.map((place) => ({ ...place, color: activeList.color }));
    return member.placeLists.flatMap((list) => (savedPlacesByListId[list.id] ?? []).map((place) => ({ ...place, color: list.color })));
  }, [activeList, listManagerOpen, member.placeLists, savedListPlaces, savedPlacesByListId]);
  const isWorkspaceLoading = !memberStateReady || (member.authenticated && !workspaceRestored);
  const isPlaceListLoading = Boolean(selectedListId && !Object.prototype.hasOwnProperty.call(savedPlacesByListId, selectedListId));
  const resultReturnToStart = resultSnapshot?.returnToStart ?? returnToStart;
  const resultFixedVisitOrders = resultSnapshot?.fixedVisitOrders ?? fixedVisitOrders;
  const savedListIdsForSaveTarget = useMemo(() => {
    if (!saveTarget) return [];
    if (saveTarget.savedListIds) return saveTarget.savedListIds;
    return member.placeLists.filter((list) => (savedPlacesByListId[list.id] ?? []).some((place) => place.providerId === saveTarget.providerId)).map((list) => list.id);
  }, [member.placeLists, saveTarget, savedPlacesByListId]);
  const fresh = Boolean(result && !routeNeedsRecalculation &&
    resultSnapshot?.roadKey === roadKey({ places, returnToStart, fixedVisitOrders }));
  const showResult = mobileTab === "results" && !!result && !isRouteCalculationInProgress;
  const stayPlace = stayId && canStay(places, returnToStart, stayId) && (!showResult || fresh)
    ? places.find(place => place.id === stayId) : undefined;

  const loadMember = useCallback(async () => {
    try {
      const response = await fetch("/api/member/state", { cache: "no-store" });
      if (!response.ok) return;
      const nextMember = await response.json() as MemberState;
      setMember(nextMember);
      if (!nextMember.authenticated) {
        workspaceRestoredRef.current = false;
        setWorkspaceRestored(true);
        return;
      }
      if (workspaceRestoredRef.current) return;
      const guestWorkspace = readGuestWorkspace();
      const workspace = nextMember.workspace ?? guestWorkspace;
      if (workspace) {
        const restoredPlaces = normalizePlaceRoles(workspace.places);
        setPlaces(restoredPlaces);
        setReturnToStart(workspace.returnToStart);
        setFixedVisitOrders(workspace.fixedVisitOrders);
      }
      if (guestWorkspace) window.sessionStorage.removeItem(GUEST_WORKSPACE_KEY);
      workspaceRestoredRef.current = true;
      setWorkspaceRestored(true);
    } catch {
      setWorkspaceRestored(true);
    } finally {
      setMemberStateReady(true);
    }
  }, []);
  useEffect(() => { void loadMember(); }, [loadMember]);

  const persistWorkspace = useCallback(async (workspace: WorkspaceSnapshot) => {
    await fetch("/api/member/workspace", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(workspace),
    });
  }, []);
  useEffect(() => {
    if (!memberStateReady || member.authenticated) return;
    try {
      window.sessionStorage.setItem(GUEST_WORKSPACE_KEY, JSON.stringify({ returnToStart, places, fixedVisitOrders }));
    } catch { /* Storage can be unavailable in private browser contexts. */ }
  }, [memberStateReady, member.authenticated, returnToStart, places, fixedVisitOrders]);
  useEffect(() => {
    if (!memberStateReady || !member.authenticated || !workspaceRestored) return;
    const workspace = { returnToStart, places, fixedVisitOrders };
    const timer = window.setTimeout(() => { void persistWorkspace(workspace); }, 700);
    return () => window.clearTimeout(timer);
  }, [memberStateReady, member.authenticated, workspaceRestored, returnToStart, places, fixedVisitOrders, persistWorkspace]);
  useEffect(() => {
    if (!memberStateReady || !member.authenticated || !workspaceRestored) return;
    const matchPlaces = places.filter((place) => !place.isCurrentLocation).map(({ id, providerId, name, latitude, longitude }) => ({ id, providerId, name, latitude, longitude }));
    if (matchPlaces.length === 0) {
      setSavedListIdsByProviderId({});
      return;
    }

    const controller = new AbortController();
    void fetch("/api/place-lists/matches", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ places: matchPlaces }),
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("place-list-match-failed");
        return (await response.json() as { matches?: Record<string, { providerId: string; listIds: string[] }> }).matches ?? {};
      })
      .then((matches) => {
        if (controller.signal.aborted) return;
        const nextMatchesByProviderId = Object.values(matches).reduce<Record<string, string[]>>((current, match) => {
          current[match.providerId] = [...new Set([...(current[match.providerId] ?? []), ...match.listIds])];
          return current;
        }, {});
        const requestedProviderIds = new Set(matchPlaces.flatMap((place) => place.providerId ? [place.providerId] : []));
        setSavedListIdsByProviderId((current) => {
          const next = { ...current };
          requestedProviderIds.forEach((providerId) => {
            const listIds = nextMatchesByProviderId[providerId] ?? [];
            if (listIds.length > 0) next[providerId] = listIds;
            else delete next[providerId];
          });
          return next;
        });
        setPlaces((current) => {
          let changed = false;
          const next = current.map((place) => {
            const match = matches[place.id];
            if (!match) {
              if (!place.providerId || (place.savedListIds?.length ?? 0) === 0) return place;
              changed = true;
              return { ...place, savedListIds: [] };
            }
            const savedListIds = match.listIds;
            if (place.providerId === match.providerId && JSON.stringify(place.savedListIds ?? []) === JSON.stringify(savedListIds)) return place;
            changed = true;
            return { ...place, providerId: match.providerId, savedListIds };
          });
          return changed ? next : current;
        });
      })
      .catch((error) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
      });
    return () => controller.abort();
  }, [memberStateReady, member.authenticated, workspaceRestored, places]);
  useEffect(() => () => quickSearchMatchesAbortRef.current?.abort(), []);

  const refreshQuickSearchMembership = useCallback((quickResults: PlaceSearchResult[]) => {
    quickSearchMatchesAbortRef.current?.abort();
    if (!memberStateReady || !member.authenticated || !workspaceRestored) return;

    const matchPlaces = quickResults
      .filter((place): place is PlaceSearchResult & { providerId: string } => Boolean(place.providerId))
      .slice(0, 15)
      .map(({ providerId, name, latitude, longitude }) => ({ id: `quick:${providerId}`, providerId, name, latitude, longitude }));
    if (matchPlaces.length === 0) return;

    const controller = new AbortController();
    quickSearchMatchesAbortRef.current = controller;
    void fetch("/api/place-lists/matches", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ places: matchPlaces }),
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("place-list-match-failed");
        return (await response.json() as { matches?: Record<string, { providerId: string; listIds: string[] }> }).matches ?? {};
      })
      .then((matches) => {
        if (controller.signal.aborted) return;
        const matchedListIdsByProviderId = Object.values(matches).reduce<Record<string, string[]>>((current, match) => {
          current[match.providerId] = [...new Set([...(current[match.providerId] ?? []), ...match.listIds])];
          return current;
        }, {});
        setSavedListIdsByProviderId((current) => {
          const next = { ...current };
          matchPlaces.forEach(({ providerId }) => {
            const listIds = matchedListIdsByProviderId[providerId] ?? [];
            if (listIds.length > 0) next[providerId] = listIds;
            else delete next[providerId];
          });
          return next;
        });
      })
      .catch((error) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
      });
  }, [memberStateReady, member.authenticated, workspaceRestored]);
  useEffect(() => {
    if (!memberStateReady || !member.authenticated || !workspaceRestored) return;
    const workspace = { returnToStart, places, fixedVisitOrders };
    const flushWorkspace = () => {
      if (document.visibilityState === "hidden") void persistWorkspace(workspace);
    };
    document.addEventListener("visibilitychange", flushWorkspace);
    return () => document.removeEventListener("visibilitychange", flushWorkspace);
  }, [memberStateReady, member.authenticated, workspaceRestored, returnToStart, places, fixedVisitOrders, persistWorkspace]);
  useEffect(() => {
    const next = fixedVisitOrders.flatMap((fixed) => isFixedOrderValid(fixed, places) && (returnToStart || places.at(-1)?.id !== fixed.placeId)
      ? [{ ...fixed, visitOrder: places.findIndex((place) => place.id === fixed.placeId) + 1 }]
      : []);

    // 동선 배치가 실제로 변한 경우에만 순서 보장 상태를 갱신한다.
    // 위치 추적과 함께 같은 상태를 다시 설정하면 React의 effect 갱신이
    // 연쇄될 수 있으므로, 동일한 상태에는 setter를 호출하지 않는다.
    if (JSON.stringify(next) !== JSON.stringify(fixedVisitOrders)) {
      setFixedVisitOrders(next);
    }
  }, [places, fixedVisitOrders, returnToStart]);
  useEffect(() => {
    if (!listManagerOpen || !selectedListId || savedPlacesByListId[selectedListId]) return;
    let cancelled = false;
    void fetch(`/api/place-lists/${selectedListId}/places`)
      .then(async (response) => response.ok ? (await response.json() as { places: SavedPlace[] }).places : [])
      .then((listPlaces) => { if (!cancelled) setSavedPlacesByListId((current) => ({ ...current, [selectedListId]: listPlaces })); })
      .catch(() => { if (!cancelled) setSavedPlacesByListId((current) => ({ ...current, [selectedListId]: [] })); });
    return () => { cancelled = true; };
  }, [listManagerOpen, selectedListId, savedPlacesByListId]);
  useEffect(() => {
    if (!listManagerOpen || selectedListId || !member.authenticated) return;
    const missingListIds = member.placeLists
      .filter((list) => !Object.prototype.hasOwnProperty.call(savedPlacesByListId, list.id))
      .map((list) => list.id);
    if (missingListIds.length === 0) return;
    let cancelled = false;
    void Promise.all(missingListIds.map(async (listId) => {
      const response = await fetch(`/api/place-lists/${listId}/places`);
      if (response.status === 404) return { listId, places: [], missing: true };
      if (!response.ok) throw new Error("saved-place-list-load-failed");
      const places = (await response.json() as { places: SavedPlace[] }).places;
      return { listId, places, missing: false };
    })).then((entries) => {
      if (cancelled) return;
      const missingListIdSet = new Set(entries.filter((entry) => entry.missing).map((entry) => entry.listId));
      setSavedPlacesByListId((current) => ({ ...current, ...Object.fromEntries(entries.map(({ listId, places }) => [listId, places])) }));
      if (missingListIdSet.size > 0) {
        setMember((current) => ({ ...current, placeLists: current.placeLists.filter((list) => !missingListIdSet.has(list.id)) }));
      }
    }).catch(() => {
      if (!cancelled) notify.error("장소 리스트를 불러오지 못했습니다.");
    });
    return () => { cancelled = true; };
  }, [listManagerOpen, member.authenticated, member.placeLists, savedPlacesByListId, selectedListId]);
  useEffect(() => {
    if (!saveTarget || !member.authenticated) return;
    const missingListIds = member.placeLists.filter((list) => !Object.prototype.hasOwnProperty.call(savedPlacesByListId, list.id)).map((list) => list.id);
    if (missingListIds.length === 0) return;
    let cancelled = false;
    void Promise.all(missingListIds.map(async (listId) => {
      const response = await fetch(`/api/place-lists/${listId}/places`);
      const places = response.ok ? (await response.json() as { places: SavedPlace[] }).places : [];
      return [listId, places] as const;
    })).then((entries) => {
      if (cancelled) return;
      setSavedPlacesByListId((current) => {
        const next = { ...current };
        for (const [listId, listPlaces] of entries) if (!Object.prototype.hasOwnProperty.call(next, listId)) next[listId] = listPlaces;
        return next;
      });
    });
    return () => { cancelled = true; };
  }, [member.authenticated, member.placeLists, saveTarget, savedPlacesByListId]);
  useEffect(() => {
    if (result) return;
    calculatedCurrentLocationRef.current = null;
    setFocusedRoutePlace(null);
    setResultSnapshot(null);
    setRouteNeedsRecalculation(false);
  }, [result]);
  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("dialog[open], [aria-modal=true]")) return;
      if (selectedSegmentIndex !== null) selectSegment(null);
      else if (window.matchMedia(SHEET_QUERY).matches) closeMobileSheet();
      else if (listManagerOpen) closeListManager();
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [listManagerOpen, selectedSegmentIndex]);
  const mapPlaces = useMemo(() => {
    if (!result || !showResult) return places;
    const ordered = result.orderedPlaces;
    return ordered.length > 1 && ordered[0].id === ordered.at(-1)?.id ? ordered.slice(0, -1) : ordered;
  }, [places, result, showResult]);
  const focusedMapPlace = listManagerOpen ? focusedSavedPlace : showResult ? focusedRoutePlace : null;
  const focusedMapPlaceRequest = listManagerOpen ? focusedSavedPlaceRequest : focusedRoutePlaceRequest;
  const markRouteStale = useCallback(() => {
    routeInputVersionRef.current += 1;
    if (!result) return;
    setRouteNeedsRecalculation(true);
    setHoveredSegmentIndex(null);
    setSelectedSegmentIndex(null);
  }, [result]);

  const addPlace = useCallback((input: PlaceInput): AddPlaceResult => {
    const isDuplicate = places.some((place) => Math.abs(place.latitude - input.latitude) < 0.000001 && Math.abs(place.longitude - input.longitude) < 0.000001);
    if (isDuplicate) {
      const message = "해당 장소는 이미 방문 장소에 있습니다.";
      notify.info(message);
      return { added: false, message };
    }
    if (places.length >= 15) {
      const message = "방문 장소는 15곳까지 추가할 수 있습니다.";
      notify.info(message);
      return { added: false, message };
    }
    if (showResult || mobileSheetState === "collapsed") {
      setMobileTab("places");
      setMobileSheetState("peek");
    }
    setPlaces((current) => normalizePlaceRoles([...current, { ...input, id: newId(), type: "WAYPOINT", stayDurationMinutes: 0 }]));
    markRouteStale();
    return { added: true };
  }, [places, markRouteStale, showResult, mobileSheetState]);
  const updateCurrentLocation = useCallback((input: PlaceInput) => {
    const calculatedCurrentLocation = calculatedCurrentLocationRef.current;
    if (!calculatedCurrentLocation || distanceInMeters(calculatedCurrentLocation, input) >= CURRENT_LOCATION_RECALCULATE_DISTANCE_METERS) {
      markRouteStale();
    }

    setPlaces((current) => {
      const existing = current.find((place) => place.isCurrentLocation);
      const isAlreadyCurrent = existing
        && existing.name === input.name
        && existing.address === input.address
        && Math.abs(existing.latitude - input.latitude) < 0.000001
        && Math.abs(existing.longitude - input.longitude) < 0.000001
        && existing.stayDurationMinutes === 0;

      // 단발 위치 조회라도 역지오코딩 완료 전후로 같은 좌표가 전달될 수 있다.
      // 변경이 없으면 기존 배열을 유지해 불필요한 렌더링과 저장을 막는다.
      if (isAlreadyCurrent) return current;

      const nextCurrentLocation = {
        ...input,
        id: existing?.id ?? newId(),
        type: "START" as const,
        stayDurationMinutes: 0,
        isCurrentLocation: true,
      };

      return normalizePlaceRoles(existing
        ? current.map((place) => place.isCurrentLocation ? nextCurrentLocation : place)
        : [nextCurrentLocation, ...current]);
    });
  }, [markRouteStale]);


  const toggleCurrentLocation = useCallback((): boolean => {
    if (currentLocationLocating) return false;
    if (!navigator.geolocation) {
      notify.error("이 브라우저에서는 현재 위치를 지원하지 않습니다.");
      return false;
    }

    if (!places.some((place) => place.isCurrentLocation) && places.length >= 15) {
      notify.info("방문 장소는 최대 15개까지 추가할 수 있습니다.");
      return false;
    }

    setCurrentLocationLocating(true);
    void requestCurrentLocationCoordinates()
      .then((coordinates) => {
        updateCurrentLocation({
          name: "현재 위치",
          address: "현재 위치",
          latitude: coordinates.latitude,
          longitude: coordinates.longitude,
          stayDurationMinutes: 0,
          isCurrentLocation: true,
        });
      })
      .catch(() => notify.error("위치 권한을 확인해 주세요."))
      .finally(() => setCurrentLocationLocating(false));
    return true;
  }, [currentLocationLocating, places, updateCurrentLocation]);
  const requestSearchCurrentLocation = useCallback((): boolean => {
    if (searchCurrentLocationLocating) return false;
    if (!navigator.geolocation) {
      notify.error("이 브라우저에서는 현재 위치를 지원하지 않습니다.");
      return false;
    }

    const requestId = ++searchCurrentLocationRequestRef.current;
    setSearchCurrentLocationLocating(true);
    void requestCurrentLocationCoordinates()
      .then((coordinates) => {
        if (requestId !== searchCurrentLocationRequestRef.current) return;
        setSearchCurrentLocation(coordinates);
        setSearchCurrentLocationLocating(false);
      })
      .catch(() => {
        if (requestId !== searchCurrentLocationRequestRef.current) return;
        notify.error("위치 권한을 확인해 주세요.");
        setSearchCurrentLocationLocating(false);
      });
    return true;
  }, [searchCurrentLocationLocating]);
  const handleSearchSortChange = useCallback((sort: SearchResultSort, center?: LocationCoordinates | null) => {
    setSearchResultSort(sort);
    setSearchResultsLoading(true);
    if (sort === "accuracy") {
      searchCurrentLocationRequestRef.current += 1;
      setSearchCurrentLocation(null);
    }
    if (sort === "map-center-distance") setSearchMapCenter(center ?? mapCenter);
  }, [mapCenter]);
  const handleMapCenterChange = useCallback((nextCenter: LocationCoordinates) => {
    setMapCenter((current) => current
      && Math.abs(current.latitude - nextCenter.latitude) < 0.000001
      && Math.abs(current.longitude - nextCenter.longitude) < 0.000001
      ? current
      : nextCenter);
  }, []);
  const retrySearchNearMapCenter = useCallback(() => {
    if (!mapCenter) return;
    setSearchMapCenter(mapCenter);
    setSearchMapCenterRequest((current) => current + 1);
    setHasVisibleSearchResult(true);
    setSearchResultsLoading(true);
  }, [mapCenter]);
  function reorderPlace(id: string, destinationIndex: number) {
    setPlaces((current) => {
      const sourceIndex = current.findIndex((place) => place.id === id);
      if (sourceIndex < 0) return current;

      const next = [...current];
      const [moved] = next.splice(sourceIndex, 1);
      const insertionIndex = Math.max(0, Math.min(destinationIndex, next.length));

      if (sourceIndex === insertionIndex) return current;
      next.splice(insertionIndex, 0, moved);
      const normalized = normalizePlaceRoles(next);

      setFixedVisitOrders((currentFixedOrders) => currentFixedOrders.flatMap((fixed) => {
        const nextIndex = normalized.findIndex((place) => place.id === fixed.placeId);
        return nextIndex < 0 ? [] : [{ ...fixed, visitOrder: nextIndex + 1 }];
      }));

      return normalized;
    });
    markRouteStale();
  }
  function toggleFixedVisitOrder(placeId: string, visitOrder: number) {
    if (fixedVisitOrders.length >= 13 && !fixedVisitOrders.some(f => f.placeId === placeId)) {
      notify.info("방문 순서는 최대 13곳까지 고정할 수 있어요.");
      return;
    }
    setFixedVisitOrders((current) => current.some((fixed) => fixed.placeId === placeId) ? current.filter((fixed) => fixed.placeId !== placeId) : [...current.filter((fixed) => fixed.visitOrder !== visitOrder), { placeId, visitOrder }]);
    markRouteStale();
  }
  function setReturn(value: boolean) {
    if (returnToStart === value) return;
    setReturnToStart(value);
    markRouteStale();
  }
  function removePlace(id: string) { if (places.some((place) => place.id === id && place.isCurrentLocation)) setCurrentLocationLocating(false); setPlaces((current) => normalizePlaceRoles(current.filter((place) => place.id !== id))); markRouteStale(); }
  function applyStay(minutes: number) {
    if (!stayPlace || isRouteCalculationInProgress || isSharingRoute) return;
    const next = places.map(place => place.id === stayPlace.id ? { ...place, stayDurationMinutes: minutes } : place);
    setPlaces(next);
    if (fresh && result) setResult(syncStays(result, next));
    setStayId(null);
  }

  async function optimize() {
    if (places.length < 2 || !start || isRouteCalculationInProgress || currentLocationLocating) return;

    const calculationInputVersion = routeInputVersionRef.current;
    setMobileTab("places");
    setMobileSheetState("peek");
    hideListManager();
    closeSearchResults();

    let calculationPlaces = places;
    let currentLocationWasRefreshed = false;
    if (currentLocation) {
      setStatus("LOCATING_CURRENT_LOCATION");
      try {
        const coordinates = await requestCurrentLocationCoordinates();
        const address = await resolveCurrentLocationAddress(coordinates);
        if (routeInputVersionRef.current !== calculationInputVersion) {
          setStatus("IDLE");
          return;
        }
        const refreshedCurrentLocation: Place = {
          ...currentLocation,
          name: "현재 위치",
          address,
          latitude: coordinates.latitude,
          longitude: coordinates.longitude,
          stayDurationMinutes: currentLocation.stayDurationMinutes ?? 0,
          isCurrentLocation: true,
        };
        calculationPlaces = normalizePlaceRoles(places.map((place) => (
          place.isCurrentLocation ? refreshedCurrentLocation : place
        )));
        calculatedCurrentLocationRef.current = coordinates;
        currentLocationWasRefreshed = true;
        setPlaces(calculationPlaces);
      } catch {
        notify.error("현재 위치를 확인하지 못했습니다.");
        setStatus("IDLE");
        return;
      }
    }

    const calculationStart = calculationPlaces[0];
    if (!calculationStart) {
      setStatus("IDLE");
      return;
    }
    const coordinateKeys = new Set<string>();
    const hasDuplicatePlace = calculationPlaces.some((place) => {
      const key = `${place.latitude.toFixed(6)},${place.longitude.toFixed(6)}`;
      if (coordinateKeys.has(key)) return true;
      coordinateKeys.add(key);
      return false;
    });
    if (hasDuplicatePlace) {
      setStatus("IDLE");
      notify.info("동일한 장소는 중복 등록할 수 없습니다.");
      return;
    }
    setHoveredSegmentIndex(null);
    setSelectedSegmentIndex(null);
    const destination = returnToStart ? null : calculationPlaces.at(-1) ?? null;
    const waypoints = returnToStart ? calculationPlaces.slice(1) : calculationPlaces.slice(1, -1);
    const calculationCurrentLocationPlace = calculationPlaces.find((place) => place.isCurrentLocation);
    const calculationCurrentLocation = calculationCurrentLocationPlace
      ? { latitude: calculationCurrentLocationPlace.latitude, longitude: calculationCurrentLocationPlace.longitude }
      : null;
    const calculationSnapshot: RouteResultSnapshot = {
      roadKey: roadKey({ places: calculationPlaces, returnToStart, fixedVisitOrders }),
      returnToStart,
      fixedVisitOrders: fixedVisitOrders.map((fixed) => ({ ...fixed })),
    };
    setStatus("BUILDING_MATRIX");
    try {
      const response = await fetch("/api/routes/optimize", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ start: calculationStart, waypoints, destination, returnToStart, fixedVisitOrders }) });
      setStatus("OPTIMIZING");
      const body = await response.json() as OptimizationResponse & { error?: { message?: string } };
      if (!response.ok) throw new Error(body.error?.message || "동선 계산에 실패했습니다.");
      setStatus("FETCHING_FINAL_ROUTE");
      setDeparture(null);
      setResult(syncStays(body, calculationPlaces));
      setMobileTab("results");
      setMobileSheetState("peek");
      setFitRouteRequest(current => current + 1);
      setResultSnapshot(calculationSnapshot);
      calculatedCurrentLocationRef.current = calculationCurrentLocation;
      setRouteNeedsRecalculation(routeInputVersionRef.current !== calculationInputVersion);
      setStatus("SUCCESS");
    } catch (reason) {
      if (currentLocationWasRefreshed) markRouteStale();
      const message = reason instanceof Error ? reason.message : "동선 계산에 실패했습니다.";
      if (message.includes("동일한 장소는 중복 등록할 수 없습니다.")) {
        setStatus("IDLE");
        notify.info(message);
      } else {
        notify.error(message);
        setStatus("ERROR");
      }
    }
  }

  async function copySharedRouteLink(url: string, successMessage = "공유 링크를 복사했습니다.") {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard API is unavailable");
      await navigator.clipboard.writeText(url);
      setShareDialogUrl(null);
      notify.success(successMessage);
      return true;
    } catch {
      setShareDialogUrl(url);
      return false;
    }
  }

  async function shareRoute() {
    if (!result || !fresh || isSharingRoute) return;
    if (!member.authenticated) {
      setIsLoginIntroOpen(true);
      return;
    }
    setIsSharingRoute(true);
    try {
      const response = await fetch("/api/shared-routes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ version: 1, returnToStart: resultReturnToStart, result }),
      });
      const body = await response.json() as { url?: string; reused?: boolean; error?: { message?: string } };
      if (response.status === 401) {
        setIsLoginIntroOpen(true);
        return;
      }
      if (!response.ok || !body.url) throw new Error(body.error?.message || "공유 링크를 만들지 못했습니다.");

      await copySharedRouteLink(
        departure ? `${body.url}#departure=${departure}` : body.url,
        body.reused ? "기존 공유 링크를 다시 복사했습니다." : "공유 링크를 복사했습니다.",
      );
    } catch (error) {
      notify.error(error instanceof Error ? error.message : "공유 링크를 만들지 못했습니다.");
    } finally {
      setIsSharingRoute(false);
    }
  }

  function updateCachedPlaces(listId: string, updater: (current: SavedPlace[]) => SavedPlace[]) {
    setSavedPlacesByListId((current) => ({ ...current, [listId]: updater(current[listId] ?? []) }));
  }

  function updateListCount(listId: string, delta: number) {
    setMember((current) => ({ ...current, placeLists: current.placeLists.map((list) => list.id === listId ? { ...list, placeCount: Math.max(0, list.placeCount + delta), updatedAt: new Date().toISOString() } : list) }));
  }

  function updateVisitPlaceListMembership(providerId: string, listId: string, included: boolean) {
    const existingIds = savedListIdsByProviderId[providerId]
      ?? places.find((place) => place.providerId === providerId)?.savedListIds
      ?? [];
    const nextIds = included
      ? [...new Set([...existingIds, listId])]
      : existingIds.filter((id) => id !== listId);
    setSavedListIdsByProviderId((current) => ({ ...current, [providerId]: nextIds }));
    setPlaces((current) => current.map((place) => place.providerId === providerId ? { ...place, savedListIds: nextIds } : place));
  }

  function openSavePlaceDialog(place: SavePlaceInput) {
    setSaveTarget({ ...place, savedListIds: savedListIdsByProviderId[place.providerId] ?? place.savedListIds });
  }

  async function createList(name: string, color: string, openAfterCreate = true): Promise<string | undefined> {
    const optimisticId = `optimistic-${newId()}`;
    const now = new Date().toISOString();
    const optimisticList: MemberPlaceList = { id: optimisticId, name, color: color as MemberPlaceList["color"], createdAt: now, updatedAt: now, placeCount: 0 };
    if (openAfterCreate) setMember(current => ({ ...current, placeLists: [optimisticList, ...current.placeLists] }));
    try {
      const response = await fetch("/api/place-lists", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, color }) });
      const { list, error } = await response.json() as { list?: MemberPlaceList; error?: { message?: string } };
      if (response.ok && list) {
        setMember(current => ({
          ...current, placeLists: openAfterCreate
            ? current.placeLists.map(item => item.id === optimisticId ? list : item)
            : [list, ...current.placeLists],
        }));
        if (openAfterCreate) setSelectedListId(list.id);
        return list.id;
      }
      notify.error(error?.message || "장소 리스트를 만들지 못했습니다.");
    } catch {
      notify.error("장소 리스트를 만들지 못했습니다.");
    }
    if (openAfterCreate) setMember(current => ({ ...current, placeLists: current.placeLists.filter(item => item.id !== optimisticId) }));
  }

  async function updateList(id: string, name: string, color: string) {
    const previous = member.placeLists.find((list) => list.id === id);
    if (!previous) return;
    setMember((current) => ({ ...current, placeLists: current.placeLists.map((list) => list.id === id ? { ...list, name, color: color as MemberPlaceList["color"], updatedAt: new Date().toISOString() } : list) }));
    const response = await fetch(`/api/place-lists/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, color }) });
    if (!response.ok) {
      setMember((current) => ({ ...current, placeLists: current.placeLists.map((list) => list.id === id ? previous : list) }));
      notify.error("장소 리스트를 수정하지 못했습니다.");
    }
  }

  async function deleteList(id: string) {
    const previous = member.placeLists.find((list) => list.id === id);
    const previousPlaces = savedPlacesByListId[id];
    if (!previous) return;
    setMember((current) => ({ ...current, placeLists: current.placeLists.filter((list) => list.id !== id) }));
    setSavedPlacesByListId((current) => { const next = { ...current }; delete next[id]; return next; });
    setSelectedListId((current) => current === id ? null : current);
    const response = await fetch(`/api/place-lists/${id}`, { method: "DELETE" });
    if (!response.ok) {
      setMember((current) => ({ ...current, placeLists: [...current.placeLists, previous] }));
      if (previousPlaces) setSavedPlacesByListId((current) => ({ ...current, [id]: previousPlaces }));
      notify.error("장소 리스트를 삭제하지 못했습니다.");
      return;
    }
    setSavedListIdsByProviderId((current) => Object.fromEntries(Object.entries(current).map(([providerId, listIds]) => [providerId, listIds.filter((listId) => listId !== id)])));
    setPlaces((current) => current.map((place) => place.savedListIds?.includes(id) ? { ...place, savedListIds: place.savedListIds.filter((listId) => listId !== id) } : place));
  }

  async function deleteSavedPlace(id: string) {
    if (!activeList) return;
    const listId = activeList.id;
    const removed = (savedPlacesByListId[listId] ?? []).find((place) => place.id === id);
    if (!removed) return;
    updateCachedPlaces(listId, (current) => current.filter((place) => place.id !== id));
    updateListCount(listId, -1);
    const response = await fetch(`/api/place-lists/${listId}/places?placeId=${id}`, { method: "DELETE" });
    if (!response.ok) {
      updateCachedPlaces(listId, (current) => [...current, removed]);
      updateListCount(listId, 1);
      notify.error("저장한 장소를 삭제하지 못했습니다.");
      return;
    }
    updateVisitPlaceListMembership(removed.providerId, listId, false);
  }

  async function savePlace(selectedListIds: string[], initiallySelectedListIds: string[]) {
    if (!saveTarget) return;
    const target = saveTarget;
    const selectedListIdSet = new Set(selectedListIds);
    const initiallySelectedListIdSet = new Set(initiallySelectedListIds);
    const listIdsToCreate = selectedListIds.filter((listId) => !initiallySelectedListIdSet.has(listId));
    const listIdsToRemove = initiallySelectedListIds.filter((listId) => !selectedListIdSet.has(listId));
    if (listIdsToCreate.length === 0 && listIdsToRemove.length === 0) return;
    setSaveTarget(null);

    const changes = await changePlaceLists(listIdsToCreate, listIdsToRemove, async (listId) => {
      const optimisticId = `optimistic-${newId()}`;
      const cacheWasLoaded = Object.prototype.hasOwnProperty.call(savedPlacesByListId, listId);
      const optimisticPlace: SavedPlace = { id: optimisticId, placeListId: listId, name: target.name, address: target.address, latitude: target.latitude, longitude: target.longitude, providerId: target.providerId, createdAt: new Date().toISOString() };
      if (cacheWasLoaded) updateCachedPlaces(listId, (current) => [...current, optimisticPlace]);
      updateListCount(listId, 1);
      try {
        const response = await fetch(`/api/place-lists/${listId}/places`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(target) });
        const body = await response.json() as { saved?: { id: string; created: boolean }; error?: { message?: string } };
        if (!response.ok || !body.saved?.id || typeof body.saved.created !== "boolean") {
          throw new Error(body.error?.message || "장소를 저장하지 못했습니다.");
        }
        if (!body.saved.created) {
          if (cacheWasLoaded) updateCachedPlaces(listId, current => {
            const rest = current.filter(place => place.id !== optimisticId);
            return rest.some(place => place.providerId === target.providerId)
              ? rest : [...rest, { ...optimisticPlace, id: body.saved!.id }];
          });
          updateListCount(listId, -1);
          return "duplicate";
        }
        if (cacheWasLoaded) updateCachedPlaces(listId, (current) => current.map((place) => place.id === optimisticId ? { ...place, id: body.saved!.id } : place));
        return "created";
      } catch (error) {
        if (cacheWasLoaded) updateCachedPlaces(listId, (current) => current.filter((place) => place.id !== optimisticId));
        updateListCount(listId, -1);
        return { error: error instanceof Error ? error.message : "장소를 저장하지 못했습니다." };
      }
    }, async (listId) => {
      const savedPlace = (savedPlacesByListId[listId] ?? []).find((place) => place.providerId === target.providerId);
      if (!savedPlace) return { error: "저장한 장소를 찾지 못했습니다." };
      updateCachedPlaces(listId, (current) => current.filter((place) => place.id !== savedPlace.id));
      updateListCount(listId, -1);
      try {
        const response = await fetch(`/api/place-lists/${listId}/places?placeId=${savedPlace.id}`, { method: "DELETE" });
        if (!response.ok) throw new Error("저장한 장소를 삭제하지 못했습니다.");
        return "removed";
      } catch (error) {
        updateCachedPlaces(listId, (current) => [...current, savedPlace]);
        updateListCount(listId, 1);
        return { error: error instanceof Error ? error.message : "저장한 장소를 삭제하지 못했습니다." };
      }
    });

    const { createdCount, added, removed, error } = changes;
    const removedCount = removed.length;
    const completedActions = [createdCount > 0 && `${createdCount}개 장소 리스트에 저장`, removedCount > 0 && `${removedCount}개 장소 리스트에서 제거`].filter(Boolean).join("하고 ");
    if (added.length || removedCount) {
      const nextIds = new Set([...initiallySelectedListIds, ...added]);
      removed.forEach((listId) => nextIds.delete(listId));
      const nextSavedListIds = member.placeLists.filter((list) => nextIds.has(list.id)).map((list) => list.id);
      setSavedListIdsByProviderId((current) => ({ ...current, [target.providerId]: nextSavedListIds }));
      setPlaces((current) => current.map((place) => place.providerId === target.providerId ? { ...place, savedListIds: nextSavedListIds } : place));
    }
    if (changes.keptOriginals) {
      const saved = createdCount ? `${createdCount}개 리스트에 저장했습니다. ` : "";
      return notify.error(`${saved}${changes.failedCount}개 리스트에 저장하지 못해 기존 리스트에 남겨뒀습니다.`);
    }
    if (error) return notify.error(completedActions ? `${completedActions}했지만 일부는 반영하지 못했습니다.` : error);
    if (completedActions) return notify.success(`${completedActions}했습니다.`);
    if (added.length) notify.info("선택한 장소 리스트에 이미 저장되어 있습니다.");
  }
  function addSavedPlaceToRoute(place: SavedPlace): AddPlaceResult {
    const addResult = addPlace({ ...place, savedListIds: [place.placeListId] });
    if (addResult.added) notify.success("\uBC29\uBB38 \uC7A5\uC18C\uC5D0 \uCD94\uAC00\uB418\uC5C8\uC2B5\uB2C8\uB2E4.");
    return addResult;
  }

  function addSearchResultToRoute(place: PlaceSearchResult): AddPlaceResult {
    const addResult = addPlace(place);
    if (addResult.added) notify.success("\uBC29\uBB38 \uC7A5\uC18C\uC5D0 \uCD94\uAC00\uB418\uC5C8\uC2B5\uB2C8\uB2E4.");
    return addResult;
  }

  function isListPlaceAddedToRoute(place: PlaceInput) {
    return places.some((candidate) => !candidate.isCurrentLocation && Math.abs(candidate.latitude - place.latitude) < 0.000001 && Math.abs(candidate.longitude - place.longitude) < 0.000001);
  }

  function removeListPlaceFromRoute(place: PlaceInput) {
    const routePlace = places.find((candidate) => !candidate.isCurrentLocation && Math.abs(candidate.latitude - place.latitude) < 0.000001 && Math.abs(candidate.longitude - place.longitude) < 0.000001);
    if (!routePlace) return;
    removePlace(routePlace.id);
    notify.info("방문 장소에서 제거되었습니다.");
  }

  function removeSavedPlaceFromRoute(place: SavedPlace) {
    removeListPlaceFromRoute(place);
  }

  function removeSearchResultFromRoute(place: PlaceSearchResult) {
    const routePlace = places.find((candidate) => place.providerId
      ? candidate.providerId === place.providerId
      : Math.abs(candidate.latitude - place.latitude) < 0.000001 && Math.abs(candidate.longitude - place.longitude) < 0.000001,
    );
    if (!routePlace) return;
    removePlace(routePlace.id);
    notify.info("\uBC29\uBB38 \uC7A5\uC18C\uC5D0\uC11C \uC81C\uAC70\uB418\uC5C8\uC2B5\uB2C8\uB2E4.");
  }
  function hideListManager() { setListManagerOpen(false); setFocusedSavedPlace(null); }
  function closeListManager() { hideListManager(); setSelectedListId(null); }

  function openListManager() {
    if (!member.authenticated) {
      setIsLoginIntroOpen(true);
      return;
    }
    closeSearchResults();
    setMobileTab("places");
    setMobileSheetState("expanded");
    setSelectedSegmentIndex(null);
    setHoveredSegmentIndex(null);
    setListManagerOpen(true);
  }

  function openSearchResults(query: string) {
    setSearchQuery(query);
    setSearchMapResults([]);
    setSearchResultSort("accuracy");
    searchCurrentLocationRequestRef.current += 1;
    setSearchCurrentLocation(null);
    setSearchCurrentLocationLocating(false);
    setSearchMapCenter(null);
    setHasVisibleSearchResult(true);
    setSearchResultsLoading(true);
    setFocusedSearchResult(null);
    hideListManager();
    if (window.matchMedia(SHEET_QUERY).matches) {
      setMobileTab("places");
      setMobileSheetState("peek");
    }
  }

  function closeSearchResults({ preserveMobileSheetHeight = false }: { preserveMobileSheetHeight?: boolean } = {}) {
    setSearchQuery(null);
    setSearchMapResults([]);
    searchCurrentLocationRequestRef.current += 1;
    setSearchCurrentLocation(null);
    setSearchCurrentLocationLocating(false);
    setSearchMapCenter(null);
    setHasVisibleSearchResult(true);
    setSearchResultsLoading(false);
    setFocusedSearchResult(null);
    if (!preserveMobileSheetHeight && window.matchMedia(SHEET_QUERY).matches) setMobileSheetState("peek");
  }

  function isSearchResultAdded(place: PlaceSearchResult) {
    return places.some((candidate) => Math.abs(candidate.latitude - place.latitude) < 0.000001 && Math.abs(candidate.longitude - place.longitude) < 0.000001);
  }

  function focusSearchResult(place: PlaceSearchResult) {
    setFocusedSearchResult(place);
    setFocusedSearchResultRequest((current) => current + 1);
    if (window.matchMedia(SHEET_QUERY).matches) setMobileSheetState("peek");
  }

  function focusSavedPlace(place: SavedPlace) {
    setFocusedSavedPlace(place);
    setFocusedSavedPlaceRequest((current) => current + 1);
    if (window.matchMedia(SHEET_QUERY).matches) setMobileSheetState("peek");
  }

  function focusRoutePlaceOnMap(place: OptimizationResponse["orderedPlaces"][number]) {
    setSelectedSegmentIndex(null);
    setFocusedRoutePlace({ latitude: place.latitude, longitude: place.longitude });
    setFocusedRoutePlaceRequest((current) => current + 1);
    if (window.matchMedia(SHEET_QUERY).matches) {
      setMobileTab("results");
      setMobileSheetState("peek");
    }
  }

  function closeMobileSheet() {
    setMobileSheetState("collapsed");
    window.setTimeout(() => document.getElementById("mobile-map-focus")?.focus(), 0);
  }

  function openEditor() {
    setSearchReset(current => current + 1);
    closeListManager();
    closeSearchResults();
    setSelectedSegmentIndex(null);
    setHoveredSegmentIndex(null);
    setFocusedRoutePlace(null);
    setMobileTab("places");
    setMobileSheetState(places.length ? "expanded" : "peek");
  }

  function openResult() {
    closeListManager();
    closeSearchResults();
    setMobileTab("results");
    setMobileSheetState("peek");
    setFitRouteRequest(current => current + 1);
  }

  function resetPlanner() {
    setCurrentLocationLocating(false);
    setPlaces([]);
    setFixedVisitOrders([]);
    clearRouteResult();
  }

  function clearRouteResult() {
    openEditor();
    setDeparture(null);
    setHoveredSegmentIndex(null);
    setSelectedSegmentIndex(null);
    setFocusedRoutePlace(null);
    setResult(null);
    setResultSnapshot(null);
    setRouteNeedsRecalculation(false);
    setStatus("IDLE");
    calculatedCurrentLocationRef.current = null;
  }

  function selectSegment(index: number | null) {
    setFocusedRoutePlace(null);
    setHoveredSegmentIndex(null);
    setSelectedSegmentIndex(index);
    if (index !== null) {
      if (selectedSegmentIndex === null) returnExpanded.current = mobileSheetState === "expanded";
      setMobileSheetState("peek");
    } else {
      setMobileSheetState(returnExpanded.current ? "expanded" : "peek");
    }
  }

  function handleMapSegmentSelect(index: number) {
    selectSegment(selectedSegmentIndex === index ? null : index);
  }

  function browseSavedPlaces() {
    if (window.matchMedia(SHEET_QUERY).matches) {
      setMobileTab("places");
      setMobileSheetState("peek");
      hideListManager();
    } else {
      closeListManager();
    }
    window.setTimeout(() => document.getElementById("search")?.focus(), 0);
  }

  const busy = isRouteCalculationInProgress || isSharingRoute;
  const title = isRouteCalculationInProgress ? null : showResult ? "추천 동선"
    : listManagerOpen ? "저장한 장소" : searchQuery ? "검색 결과" : result ? "동선 편집" : null;
  const expanded = mobileSheetState === "expanded";

  return (
    <main className={`rf-planner rf-${mobileSheetState}${mobileSheetDragging ? " rf-moving" : ""}`}>
      <header className="rf-header">
        <img src="/icons/logo.png" alt="루트핏 RouteFit" />
        <nav aria-label="주요 메뉴">
          <button disabled={busy} aria-pressed={!listManagerOpen} onClick={openEditor}><Route size={18} />동선 만들기</button>
          <button disabled={busy || isWorkspaceLoading} aria-pressed={listManagerOpen} aria-label="저장한 장소"
            onClick={listManagerOpen ? openEditor : openListManager}><Bookmark size={18} /><span>저장한 장소</span></button>
        </nav>
        <a href="/guide" aria-label="이용 가이드"><CircleHelp size={18} /><span>이용 가이드</span></a>
        <MemberHeader authConfigured={member.authConfigured} isAdmin={member.isAdmin} onLoginIntroOpen={() => setIsLoginIntroOpen(true)} onSessionChange={loadMember} />
      </header>
      <aside id={showResult ? "mobile-results-panel" : listManagerOpen ? "mobile-lists-panel" : "mobile-places-panel"}
        className="rf-sheet" aria-label={isRouteCalculationInProgress ? "경로 탐색" : title ?? "방문 장소 설정"} {...sheetGestureHandlers}>
        <div className={title ? "rf-title" : "rf-title rf-handle-only"}>
          {(showResult || listManagerOpen) && <button className="rf-back" onClick={openEditor} disabled={busy} aria-label="동선 편집으로 돌아가기"><ArrowLeft size={20} /></button>}
          {title && <h1>{title}</h1>}
          {showResult && result && <span>{result.orderedPlaces.length - Number(resultReturnToStart)}곳 · {resultReturnToStart ? "왕복" : "편도"}</span>}
          <MobileSheetHandle expanded={expanded} {...handlePointerHandlers} onStep={stepMobileSheet} />
          <ChevronUp className="rf-chevron" size={18} />
        </div>
        {isRouteCalculationInProgress ? <CalculationStatus locating={status === "LOCATING_CURRENT_LOCATION"} count={places.length} />
          : showResult && result ? <RouteSummary
            result={result} fixedVisitOrders={resultFixedVisitOrders} isRouteStale={!fresh}
            isAuthenticated={member.authenticated} selectedSegmentIndex={selectedSegmentIndex}
            onSegmentHover={setHoveredSegmentIndex} onSegmentSelect={selectSegment} onPlaceSelect={mapReady ? focusRoutePlaceOnMap : undefined}
            onClearResult={clearRouteResult} onShare={() => void shareRoute()} isSharing={isSharingRoute}
            onEdit={openEditor} onStay={setStayId} departure={departure} onDeparture={setDeparture}
            onExpand={() => setMobileSheetState("expanded")} />
          : listManagerOpen ? <div className="rf-scroll rf-saved">
            <SavedPlacesPanel
              lists={member.placeLists}
              activeList={activeList}
              places={savedListPlaces}
              routePlaces={places}
              onBack={() => activeList ? setSelectedListId(null) : openEditor()}
              onSelect={(id) => { setFocusedSavedPlace(null); setSelectedListId(id); }}
              onCreate={(name, color) => void createList(name, color)}
              onUpdate={(id, name, color) => void updateList(id, name, color)}
              onDeleteList={(id) => void deleteList(id)}
              onDeletePlace={(id) => void deleteSavedPlace(id)}
              onAddToRoute={addSavedPlaceToRoute}
              onRemoveFromRoute={removeSavedPlaceFromRoute}
              onBrowsePlaces={browseSavedPlaces}
              onInputFocus={prepareSearchFocus}
              isPlacesLoading={isPlaceListLoading}
              onPlaceSelect={mapReady ? focusSavedPlace : undefined}
            />
          </div> : <>
            <div className="rf-scroll rf-editor">
              <LocationSearch
                key={searchReset}
                onAdd={addPlace}
                onSave={member.authenticated ? openSavePlaceDialog : undefined}
                placeLists={member.placeLists}
                savedListIdsByProviderId={savedListIdsByProviderId}
                isSaveDialogOpen={Boolean(saveTarget)}
                onSearchSubmit={openSearchResults}
                onSearchFocus={prepareSearchFocus}
                onSearchClear={() => closeSearchResults({ preserveMobileSheetHeight: true })}
                onResultsLoaded={refreshQuickSearchMembership}
                showClearAction={searchQuery !== null} />
              {searchQuery ? <SearchResultsSheet
                  query={searchQuery}
                  currentLocation={searchCurrentLocation}
                  mapCenter={mapReady ? mapCenter : null}
                  mapCenterFilter={searchMapCenter}
                  mapCenterRequestId={searchMapCenterRequest}
                  isCurrentLocationLocating={searchCurrentLocationLocating}
                  isPlaceAdded={isSearchResultAdded}
                  onAdd={addSearchResultToRoute}
                  onRemove={removeSearchResultFromRoute}
                  onSave={member.authenticated ? openSavePlaceDialog : undefined}
                  placeLists={member.placeLists}
                  savedListIdsByProviderId={savedListIdsByProviderId}
                  onResultsChange={setSearchMapResults}
                  onLoadingChange={setSearchResultsLoading}
                  onResultFocus={mapReady ? focusSearchResult : undefined}
                  onSearchContextChange={() => { setFocusedSearchResult(null); setSearchMapResults([]); setHasVisibleSearchResult(true); setSearchResultsLoading(true); setSearchResultsFocusRequest((current) => current + 1); }}
                  onSortChange={handleSearchSortChange}
                  onRequestCurrentLocation={requestSearchCurrentLocation} /> :
                <PlaceList
                  mapReady={mapReady}
                  places={places}
                  returnToStart={returnToStart}
                  fixedVisitOrders={fixedVisitOrders}
                  onFixedVisitOrderChange={toggleFixedVisitOrder}
                  onReturnChange={setReturn}
                  onReset={resetPlanner}
                  onRemove={removePlace}
                  onReorder={reorderPlace}
                  onStay={setStayId}
                  onSavePlace={member.authenticated ? openSavePlaceDialog : undefined}
                  placeLists={member.placeLists}
                  savedListIdsByProviderId={savedListIdsByProviderId}
                  currentLocationActive={currentLocationActive}
                  currentLocationLocating={currentLocationLocating}
                  onCurrentLocationToggle={toggleCurrentLocation}
                  isLoading={isWorkspaceLoading} />}
            </div>
            <div className="rf-actions">
              {searchQuery ? <button className="rf-primary" onClick={openEditor}>방문 장소 {places.length}곳 보기</button> : <>
                {result && <button onClick={openResult}>{fresh ? "결과 보기" : "이전 결과"}</button>}
                <button type="button" className="rf-bookmark" aria-label="저장한 장소" title="저장한 장소"
                  disabled={busy || isWorkspaceLoading} onClick={openListManager}><Bookmark size={20} /></button>
                <button className="rf-primary" onClick={optimize} disabled={places.length < 2 || currentLocationLocating || isWorkspaceLoading}>
                  <Waypoints size={19} />{result ? "동선 다시 계산" : "동선 계산"}
                  {!result && places.length < 2 && <small>{places.length ? "한 곳 더 추가" : "2~15곳"}</small>}
                </button>
              </>}
            </div>
          </>}
      </aside>
      <section id="mobile-map-focus" className="rf-map" tabIndex={-1} inert={busy}>
        <MapView
          onReadyChange={setMapReady}
          places={mapPlaces}
          segments={showResult && result ? result.segments : NO_SEGMENTS}
          onEditStay={showResult && fresh && !isSharingRoute ? setStayId : undefined}
          returnToStart={showResult && result ? resultReturnToStart : returnToStart}
          highlightedSegmentIndex={selectedSegmentIndex ?? hoveredSegmentIndex}
          focusedSegmentIndex={selectedSegmentIndex}
          onSegmentSelect={handleMapSegmentSelect}
          onMapPlaceSelect={addPlace}
          currentLocationActive={currentLocationActive}
          currentLocation={currentLocation}
          onCurrentLocationUpdate={updateCurrentLocation}
          onMapError={notify.error}
          listPlaces={mapListPlaces}
          listMarkerMode={listManagerOpen ? activeList ? "detail" : "overview" : undefined}
          onListPlaceAdd={addPlace}
          onListPlaceRemove={removeListPlaceFromRoute}
          isListPlaceAdded={isListPlaceAddedToRoute}
          focusedPlace={focusedMapPlace}
          focusedPlaceRequestId={focusedMapPlaceRequest}
          fitRouteRequestId={fitRouteRequest}
          searchResults={showSearchResultMarkers ? searchMapResults : undefined}
          temporaryCurrentLocation={showSearchResultMarkers && searchResultSort === "current-distance" ? searchCurrentLocation : null}
          searchResultsFocusRequestId={searchResultsFocusRequest}
          onMapCenterChange={handleMapCenterChange}
          onSearchResultsVisibilityChange={setHasVisibleSearchResult}
          onSearchViewportSettlingChange={setSearchViewportSettling}
          searchViewportKey={mobileSheetState}
          isSearchViewportAdjusting={mobileSheetDragging}
          showSearchMapRetry={showSearchResultMarkers && mobileSheetState !== "expanded" && searchResultSort === "map-center-distance" && !isSearchResultsLoading && !isSearchViewportSettling && (searchMapResults.length === 0 || !hasVisibleSearchResult)}
          onSearchMapRetry={retrySearchNearMapCenter}
          focusedSearchResult={focusedSearchResult}
          focusedSearchResultRequestId={focusedSearchResultRequest}
        />
        {places.length > 1 && !listManagerOpen && !searchQuery && mapReady &&
          <button className="rf-fit" aria-label="전체 동선 보기" onClick={() => {
            setMobileSheetState("peek");
            setSelectedSegmentIndex(null);
            setFocusedRoutePlace(null);
            setFitRouteRequest(current => current + 1);
          }}><LocateFixed size={20} /></button>}
      </section>
      {stayPlace && <StayDialog key={stayPlace.id} place={stayPlace}
        arrival={fresh && result ? routeSchedule(result, departure).end : undefined}
        onApply={applyStay} onClose={() => setStayId(null)} />}
      <SavePlaceDialog place={saveTarget} lists={member.placeLists}
        onCreateList={(name, color) => createList(name, color, false)}
        initialSelectedListIds={savedListIdsForSaveTarget} onSave={(selectedListIds, initiallySelectedListIds) => void savePlace(selectedListIds, initiallySelectedListIds)} onClose={() => setSaveTarget(null)} />
      <LoginIntroDialog open={isLoginIntroOpen} onClose={() => setIsLoginIntroOpen(false)} />
      {shareDialogUrl && <dialog className="rf-dialog" ref={shareDialogRef} aria-label="공유 링크 복사" onCancel={() => setShareDialogUrl(null)}>
        <form onSubmit={event => { event.preventDefault(); void copySharedRouteLink(shareDialogUrl); }}>
          <h2>공유 링크가 준비됐어요</h2>
          <p>자동 복사가 되지 않아 직접 복사해 주세요.</p>
          <input autoFocus value={shareDialogUrl} readOnly onFocus={event => event.currentTarget.select()} aria-label="공유 링크" />
          <div className="rf-actions">
            <button type="button" onClick={() => setShareDialogUrl(null)}>닫기</button>
            <button className="rf-primary">다시 복사</button>
          </div>
        </form>
      </dialog>}
    </main>
  );
}
