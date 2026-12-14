import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SharedRouteView } from "@/components/shared-routes/SharedRouteView";
import { describe, expect, it } from "vitest";
import type { OptimizationResponse, Place } from "@/features/route-optimization/types/route.types";
import { sharedRouteCreateSchema } from "./validation/shared-route.schema";
import { canStay, clockTime, parseDeparture, parseStay, roadKey, routeSchedule, syncStays } from "./route-schedule";

const places: Place[] = Array.from({ length: 15 }, (_, i) => ({
  id: String(i), name: "지점 " + i, type: i ? "WAYPOINT" : "START",
  latitude: 37 + i / 100, longitude: 127, stayDurationMinutes: (i + 1) * 10,
}));

function route(orderedPlaces: Place[], duration = 600_000): OptimizationResponse {
  const path: [number, number][] = [[127, 37], [127, 37.1]];
  const segments = orderedPlaces.slice(1).map((place, i) => ({
    fromId: orderedPlaces[i].id, toId: place.id, durationMilliseconds: duration,
    distanceMeters: 1000, trafficSections: [], path,
  }));
  return {
    orderedPlaces, segments, path,
    summary: {
      totalDistanceMeters: segments.length * 1000, totalDurationMilliseconds: segments.length * duration,
      totalStayDurationMinutes: 0, totalTollFare: 300, calculatedAt: "2026-12-13T14:50:59.000Z",
      calculationDurationMilliseconds: 350, optimizationMethod: "HAVERSINE_SINGLE",
    },
  };
}

describe("route schedules", () => {
  it("matches stays by id after optimization and preserves the original route for cancel", () => {
    const result = route([places[0], places[2], places[1], places[3]]);
    const next = syncStays(result, places);
    expect(next.orderedPlaces.map(p => p.stayDurationMinutes)).toEqual([0, 30, 20, 0]);
    expect(next.segments).toBe(result.segments);
    expect(next.path).toBe(result.path);
    expect(next.summary).toEqual({ ...result.summary, totalStayDurationMinutes: 50 });
    expect(result.summary.totalStayDurationMinutes).toBe(0);
    expect(result.orderedPlaces[0].stayDurationMinutes).toBe(10);
    const schedule = routeSchedule(next, null);
    expect(schedule.arrivals.map(clockTime)).toEqual(["23:50", "+1일 00:00", "+1일 00:40", "+1일 01:10"]);
    expect(schedule.legs.map(leg => clockTime(leg.from))).toEqual(["23:50", "+1일 00:30", "+1일 01:00"]);
    expect(schedule.total).toBe(80);
    expect(clockTime(routeSchedule(next, "00:00").end)).toBe("01:20");
  });

  it("supports 15 stops and a repeated start, including full-day stays in the shared snapshot", () => {
    const all = places.map(p => ({ ...p, stayDurationMinutes: 1440 }));
    const next = syncStays(route([...all, all[0]]), all);
    expect(next.summary.totalStayDurationMinutes).toBe(14 * 1440);
    expect(clockTime(routeSchedule(next, "23:30").end)).toBe("+15일 02:00");
    expect(sharedRouteCreateSchema.safeParse({ version: 1, returnToStart: true, result: next }).success).toBe(true);
    expect(syncStays(next, all.map(p => ({ ...p, stayDurationMinutes: 0 }))).summary.totalStayDurationMinutes).toBe(0);
  });

  it("rounds only cumulative time and excludes current location and endpoints", () => {
    const stops = [places[0], { ...places[1], isCurrentLocation: true }, places[2]];
    expect(canStay(stops, false, "0")).toBe(false);
    expect(canStay(stops, false, "1")).toBe(false);
    expect(canStay(stops, false, "2")).toBe(false);
    expect(canStay(stops, true, "2")).toBe(true);
    const schedule = routeSchedule(syncStays(route(stops, 29_999), stops), "23:59");
    expect(schedule.total).toBe(1);
    expect(clockTime(schedule.end)).toBe("+1일 00:00");
  });

  it("invalidates changed roads but tolerates membership and stay updates", () => {
    const input = { places, returnToStart: true, fixedVisitOrders: [{ placeId: "1", visitOrder: 2 }] };
    const original = roadKey(input);
    expect(roadKey({ ...input, places: places.map(p => ({ ...p, stayDurationMinutes: 0, savedListIds: ["a"] })) })).toBe(original);
    for (const change of [
      { places: places.slice(1) }, { places: [...places].reverse() }, { fixedVisitOrders: [] },
      { places: places.map(p => ({ ...p, longitude: p.longitude + 0.001 })) },
      { places: places.map(p => ({ ...p, id: p.id + "x" })) }, { returnToStart: false },
    ]) expect(roadKey({ ...input, ...change })).not.toBe(original);
  });

  it("renders the shared schedule without any stay or departure controls", () => {
    const result = syncStays(route(places.slice(0, 3)), places);
    const html = renderToStaticMarkup(createElement(SharedRouteView, {
      snapshot: { version: 1, returnToStart: false, result },
      expiresAt: "2027-01-01T00:00:00.000Z",
    }));
    expect(html).toContain("23:50 출발");
    expect(html).toContain("+1일 00:30 도착 예정");
    expect(html).toContain("20분");
    expect(html).not.toMatch(/<input|체류 설정|체류 시간 변경|출발 시각 변경/);
  });

  it("validates minutes and shared departures", () => {
    expect(["0", "5", "1440", "", "1441", "-1", "1.5", "1e2"].map(parseStay)).toEqual([0, 5, 1440, null, null, null, null, null]);
    expect(["00:00", "23:59", "24:00", "00:60", "a", null].map(parseDeparture)).toEqual(["00:00", "23:59", null, null, null, null]);
  });
});
