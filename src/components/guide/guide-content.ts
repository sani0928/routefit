import { Coffee, Landmark, Trees } from "lucide-react";
import type { OptimizationResponse } from "@/features/route-optimization/types/route.types";

export const station = { id: "station", name: "중앙역", x: 61, y: 190 } as const;

// The demo runs west to east. Each pair follows a street in GuideMap's 400 × 260 viewBox.
export const destinations = [
  { id: "art", name: "시립미술관", x: 94, y: 84, icon: Landmark },
  { id: "park", name: "숲길공원", x: 245, y: 72, icon: Trees },
  { id: "cafe", name: "강변카페", x: 326, y: 181, icon: Coffee },
] as const;

export type Destination = (typeof destinations)[number];
export type Stop = typeof station | Destination;

type Road = { minutes: number; km: number; path: string };

const roads: Record<string, Road> = {
  "station-art": { minutes: 12, km: 3.2, path: "M61 190 H95 Q101 190 101 184 V140 Q101 134 95 134 H94 V84" },
  "station-park": { minutes: 18, km: 5.6, path: "M61 190 H95 Q101 190 101 184 V140 Q101 134 107 134 H152 Q158 134 158 128 V88 Q158 82 164 81 L245 72" },
  "art-park": { minutes: 9, km: 2.4, path: "M94 84 H134 L245 72" },
  "art-cafe": { minutes: 16, km: 4.8, path: "M94 84 V128 Q94 134 100 134 H247 Q254 134 259 138 L304 177 Q309 181 316 181 H326" },
  "park-cafe": { minutes: 11, km: 3.5, path: "M245 72 V128 Q245 134 251 134 Q254 134 259 138 L304 177 Q309 181 316 181 H326" },
};

export type Stays = Partial<Record<Destination["id"], number>>;

// Only the planner's local schedule and carousel consume this fixture. No geographic path is requested.
export function guideResult(places: Destination[], stays: Stays) {
  const stops = [station, ...places];
  const legs = places.map((to, index) => {
    const from = stops[index];
    return { from, to, ...roads[`${from.id}-${to.id}`] };
  });
  const orderedPlaces: OptimizationResponse["orderedPlaces"] = stops.map(({ id, name }, index) => ({
    id, name, latitude: 0, longitude: 0,
    type: !index ? "START" : index === places.length ? "DESTINATION" : "WAYPOINT",
    stayDurationMinutes: id === "station" || index === places.length ? 0 : stays[id] ?? 0,
  }));
  const segments: OptimizationResponse["segments"] = legs.map(({ from, to, minutes, km }, index) => ({
    fromId: from.id, toId: to.id, path: [],
    durationMilliseconds: minutes * 60000, distanceMeters: km * 1000,
    trafficSections: [{ pointIndex: 0, pointCount: 2, distanceMeters: km * 1000, congestion: index === 1 ? 2 : 1 }],
  }));
  const result: OptimizationResponse = {
    orderedPlaces, segments, path: [],
    summary: {
      totalDistanceMeters: segments.reduce((sum, leg) => sum + leg.distanceMeters, 0),
      totalDurationMilliseconds: segments.reduce((sum, leg) => sum + leg.durationMilliseconds, 0),
      totalStayDurationMinutes: orderedPlaces.reduce((sum, place) => sum + (place.stayDurationMinutes ?? 0), 0),
      totalTollFare: 0, calculatedAt: "2026-01-01T10:00:00+09:00",
      calculationDurationMilliseconds: 0, optimizationMethod: "HAVERSINE_SINGLE",
    },
  };
  return { legs, result };
}

export type GuideSchedule = ReturnType<typeof guideResult>;
