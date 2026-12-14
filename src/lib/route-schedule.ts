import type { FixedVisitOrder, OptimizationResponse, Place } from "@/features/route-optimization/types/route.types";

type RouteInput = { places: Place[]; returnToStart: boolean; fixedVisitOrders: FixedVisitOrder[] };

// The solver may permute waypoints. Compare against the original request order,
// never the displayed order. List membership and stay times do not change roads.
export function roadKey({ places, returnToStart, fixedVisitOrders }: RouteInput) {
  return JSON.stringify([
    returnToStart,
    places.map(p => [p.id, p.latitude, p.longitude, !!p.isCurrentLocation]),
    fixedVisitOrders.map(f => [f.placeId, f.visitOrder]).sort((a, b) => Number(a[1]) - Number(b[1])),
  ]);
}

export function canStay(places: Place[], returnToStart: boolean, id: string) {
  const index = places.findIndex(place => place.id === id);
  return index > 0 && (returnToStart || index < places.length - 1) && !places[index].isCurrentLocation;
}

export function parseStay(value: string) {
  return /^\d{1,4}$/.test(value) && Number(value) <= 1440 ? Number(value) : null;
}

export function syncStays(result: OptimizationResponse, places: Place[]): OptimizationResponse {
  const byId = new Map(places.map(p => [p.id, p]));
  let totalStayDurationMinutes = 0;
  const orderedPlaces = result.orderedPlaces.map((stop, index) => {
    const input = byId.get(stop.id);
    const isCurrentLocation = input?.isCurrentLocation;
    const stayDurationMinutes = index && index < result.orderedPlaces.length - 1 && !isCurrentLocation
      ? input?.stayDurationMinutes ?? 0 : 0;
    totalStayDurationMinutes += stayDurationMinutes;
    return { ...stop, stayDurationMinutes, ...(isCurrentLocation && { isCurrentLocation }) };
  });
  return { ...result, orderedPlaces, summary: { ...result.summary, totalStayDurationMinutes } };
}

export function formatMinutes(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours ? `${hours}시간${rest ? ` ${rest}분` : ""}` : `${rest}분`;
}

const minute = 60_000;
const day = 1440;
const pad = (n: number) => String(n).padStart(2, "0");

export function clockTime(minutes: number) {
  const days = Math.floor(minutes / day);
  return `${days ? `+${days}일 ` : ""}${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)}`;
}

export function parseDeparture(value: string | null) {
  return value && /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : null;
}

// Round only cumulative elapsed time. Rounding each leg independently drifts
// from the summary, especially when many stops are just a short drive apart.
export function routeSchedule(result: OptimizationResponse, departure: string | null) {
  const kst = new Date(Date.parse(result.summary.calculatedAt) + 9 * 60 * minute);
  const time = parseDeparture(departure);
  const start = time
    ? Number(time.slice(0, 2)) * 60 + Number(time.slice(3))
    : kst.getUTCHours() * 60 + kst.getUTCMinutes();
  let elapsed = 0;
  const arrivals = [start];
  const legs = result.segments.map((segment, index) => {
    if (index) elapsed += (result.orderedPlaces[index].stayDurationMinutes ?? 0) * minute;
    const from = start + Math.round(elapsed / minute);
    elapsed += segment.durationMilliseconds;
    const to = start + Math.round(elapsed / minute);
    arrivals.push(to);
    return { from, to };
  });
  return { arrivals, legs, start, end: arrivals[arrivals.length - 1], total: Math.round(elapsed / minute) };
}
