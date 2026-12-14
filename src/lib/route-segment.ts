import type { RouteTrafficSection } from "@/features/route-optimization/types/route.types";

export function formatDistance(meters: number) {
  return meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${Math.round(meters)} m`;
}

const traffic = [
  { label: "교통 정보 없음", tone: "unknown" },
  { label: "원활", tone: "smooth" },
  { label: "서행", tone: "slow" },
  { label: "혼잡", tone: "congested" },
] as const;

export function segmentTraffic(sections: RouteTrafficSection[]) {
  let distance = 0;
  let weighted = 0;
  for (const section of sections) {
    const length = Math.max(1, section.distanceMeters);
    distance += length;
    weighted += length * section.congestion;
  }
  return traffic[distance ? Math.round(weighted / distance) : 0];
}

// A diagonal sheet gesture must never advance a leg, even if the finger
// travels farther than the horizontal threshold by the time it lifts.
export function swipeStep(dx: number, dy: number) {
  if (Math.abs(dx) < 44 || Math.abs(dx) <= Math.abs(dy) * 1.35) return 0;
  return dx < 0 ? 1 : -1;
}
