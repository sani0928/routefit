import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SegmentCarousel } from "@/components/route-planner/SegmentCarousel";
import type { OptimizationResponse, TrafficCongestion } from "@/features/route-optimization/types/route.types";
import { routeColor } from "./route-colors";
import { routeSchedule } from "./route-schedule";
import { formatDistance, segmentTraffic, swipeStep } from "./route-segment";

const traffic = (congestion: TrafficCongestion, distanceMeters: number) =>
  ({ congestion, distanceMeters, pointIndex: 0, pointCount: 2 });

describe("route segment selection", () => {
  it("ignores taps, short and diagonal sheet drags", () => {
    expect([swipeStep(0, 0), swipeStep(-43, 0), swipeStep(60, -65), swipeStep(50, 40)]).toEqual([0, 0, 0, 0]);
    expect(swipeStep(-44, 5)).toBe(1);
    expect(swipeStep(80, -10)).toBe(-1);
  });

  it("weights traffic by distance, including missing and zero-length data", () => {
    expect(segmentTraffic([]).tone).toBe("unknown");
    expect(segmentTraffic([traffic(0, 0)]).tone).toBe("unknown");
    expect(segmentTraffic([traffic(1, 100), traffic(3, 900)]).tone).toBe("congested");
    expect(segmentTraffic([traffic(1, 100), traffic(3, 100)]).tone).toBe("slow");
    expect(segmentTraffic([traffic(1, 900), traffic(3, 100)]).tone).toBe("smooth");
    expect([formatDistance(800), formatDistance(1000)]).toEqual(["800 m", "1.0 km"]);
  });

  it("pairs repeated stops with their own times and previews, preserving zero and unknown tolls", () => {
    const orderedPlaces: OptimizationResponse["orderedPlaces"] = ["출발", "경유", "출발"].map((name, i) => ({
      id: name, name, type: i === 1 ? "WAYPOINT" : "START", latitude: 37, longitude: 127,
      stayDurationMinutes: i === 1 ? 1440 : 0,
    }));
    const result: OptimizationResponse = {
      orderedPlaces, path: [],
      segments: orderedPlaces.slice(1).map((stop, i) => ({
        fromId: orderedPlaces[i].id, toId: stop.id, path: [], trafficSections: [traffic(1, 1000)],
        durationMilliseconds: 600000, distanceMeters: 1000, tollFare: i === 0 ? 0 : undefined,
      })),
      summary: {
        totalDurationMilliseconds: 1200000, totalStayDurationMinutes: 1440, totalDistanceMeters: 2000,
        totalTollFare: 0, calculatedAt: "2026-01-01T00:00:00Z", calculationDurationMilliseconds: 100,
        optimizationMethod: "HAVERSINE_SINGLE",
      },
    };
    const render = (index: number) => renderToStaticMarkup(createElement(SegmentCarousel, {
      result, schedule: routeSchedule(result, "23:50"), index, onSelect: () => {},
    }));
    const first = render(0);
    expect(first).toContain("첫 구간");
    expect(first).toContain("다음 구간 · 출발");
    expect(first).toContain("통행료 0원");
    expect(first).toContain("+1일");
    const last = render(1);
    expect(last).toContain("마지막 구간");
    expect(last).toContain("이전 구간 · 출발");
    expect(last).toContain("--leg:" + routeColor(1));
    expect(last).toContain("+2일");
    expect(last).toContain("00:10");
    expect(last).not.toMatch(/통행료|<input|체류 설정|동선 편집/);
  });
});
