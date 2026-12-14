import { haversineMeters } from "./haversine-heuristic";
import { MAX_SHARED_PATH_POINTS, sharedSegmentSchema } from "@/lib/validation/shared-route.schema";
import type { FixedVisitOrder, Place, RouteSegment } from "../types/route.types";

// Count distinct lookups, including cache hits, to bound Redis work as well.
const MAX_EXTRA_LOOKUPS = 8;
const MAX_CONCURRENT_REQUESTS = 3;
const SEARCH_TIMEOUT_MS = 3_000;

type Leg = { from: Place; to: Place; meters: number; segment?: RouteSegment };
type Candidate = { added: Leg[]; removed: Leg[]; inWindow: boolean; nearby: boolean };
type MeasuredRoute = { legs: Leg[]; time: number };
type RoadRoute = { orderedPlaces: Place[]; segments: RouteSegment[] };
type GetRoute = (from: Place, to: Place, signal: AbortSignal, checkDeadline: () => void) => Promise<RouteSegment>;

function median(values: number[]) {
  const sorted = values.sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// Record only edges changed by an exchange or a rotation of adjacent blocks.
// The latter also covers moving a single stop across the entire itinerary.
function buildCandidates(matrix: Leg[][], initial: Leg[], fixed: Set<number>, window?: number) {
  const candidates: Candidate[] = [];
  for (let first = 1; first < initial.length - 1; first++) {
    if (fixed.has(first)) continue;
    let canRotate = true;
    for (let last = first + 1; last < initial.length; last++) {
      if (fixed.has(last)) {
        canRotate = false;
        continue;
      }
      const record = (links: [number, number][]) => candidates.push({
        added: links.map(([from, to]) => matrix[from][to]),
        removed: links.map(([from]) => initial[from]),
        inWindow: window !== undefined && first >= window && last < window + 3,
        nearby: last - first < 3,
      });
      // A swap can jump over locked positions. Adjacent swaps are rotations.
      if (last > first + 1) {
        record([[first - 1, last], [last, first + 1], [last - 1, first], [first, last + 1]]);
      }
      if (!canRotate) continue;
      for (let cut = first + 1; cut <= last; cut++) {
        record([[first - 1, cut], [last, first], [cut - 1, last + 1]]);
      }
    }
  }
  return candidates;
}

function isUsable(segments: RouteSegment[], validated: Set<RouteSegment>) {
  const distance = segments.reduce((total, segment) => total + segment.distanceMeters, 0);
  const tollFare = segments.reduce((total, segment) => total + (segment.tollFare ?? 0), 0);
  // The response omits the first coordinate of each subsequent leg.
  const pathPoints = segments.reduce((count, segment) => count + segment.path.length - 1, 1);
  if (![distance, tollFare].every((total) => Number.isFinite(total) && total >= 0)
    || pathPoints > MAX_SHARED_PATH_POINTS) return false;

  // Existing baseline legs may be displayable but too large for sharing.
  return segments.every((segment) => {
    if (validated.has(segment)) return true;
    if (!sharedSegmentSchema.safeParse(segment).success) return false;
    validated.add(segment);
    return true;
  });
}

function knownDuration(legs: Leg[]) {
  return legs.reduce((sum, leg) => sum + (leg.segment?.durationMilliseconds ?? 0), 0);
}

function directDistance(legs: Leg[]) {
  return legs.reduce((sum, leg) => sum + leg.meters, 0);
}

// Time share by itself overstates the risk on short routes. Compare detour
// and pace against the other legs, so evenly slow routes don't trigger probes.
function baselineModel(legs: Leg[], threshold: number) {
  const pace = median(legs.map((leg) => leg.segment!.durationMilliseconds / leg.meters));
  const stretch = median(legs.map((leg) => leg.segment!.distanceMeters / leg.meters));
  const anomalies = legs.filter(({ segment, meters }) => {
    const { durationMilliseconds: time, distanceMeters: distance } = segment!;
    const detour = distance >= 2.5 * meters && distance > 1.25 * stretch * meters;
    const slow = distance * 3_600 < 12 * time && time > 1.25 * pace * meters;
    return time >= threshold && (detour || slow);
  });
  return { pace, anomalies };
}

// With few observations, preserve the three-stop window near the strongest
// delay. All five local permutations together need at most eight directions.
function localWindow(legs: Leg[], initialTime: number, fixed: Set<number>) {
  if (legs.length > 5) return undefined;
  const start = legs[0].from;
  const outbound = legs[legs.length - 1].to.id === start.id ? legs.slice(0, -1) : legs;
  if (directDistance(outbound) <= 1.01 * haversineMeters(start, outbound[outbound.length - 1].to)) return undefined;
  const [risk] = legs.map(({ meters, segment }, index) => {
    const { durationMilliseconds: time, distanceMeters: distance } = segment!;
    const signals = Number(distance >= 2.5 * meters) + Number(distance * 3_600 < 12 * time)
      + Number(time >= initialTime * 0.25);
    return { index, signals, time };
  }).sort((a, b) => b.signals - a.signals || b.time - a.time);
  const starts = Array.from({ length: Math.max(1, legs.length - 3) }, (_, i) => i + 1);
  return starts.filter((start) => [start, start + 1, start + 2].filter((i) => !fixed.has(i)).length >= 2)
    .sort((a, b) => Math.abs(a - risk.index + 0.5) - Math.abs(b - risk.index + 0.5))[0];
}

// Each complete route is determined by a subset of at most eight extra
// directions. Combine independent gains without making any further lookups.
function bestMeasuredRoute(matrix: Leg[][], fixed: Set<number>, validated: Set<RouteSegment>,
  best: MeasuredRoute, checkDeadline: () => void) {
  const path: Leg[] = [];
  function visit(from: number, seen: number, time: number) {
    const position = path.length + 1;
    if (position === matrix.length) {
      checkDeadline();
      if (isUsable(path.map((leg) => leg.segment!), validated)) best = { legs: path.slice(), time };
      return;
    }
    for (let to = 1; to < matrix.length; to++) {
      if (seen & (1 << to)) continue;
      if (to !== position && (fixed.has(position) || fixed.has(to))) continue;
      const leg = matrix[from][to];
      if (!leg.segment) continue;
      const total = time + leg.segment.durationMilliseconds;
      if (!Number.isFinite(total) || total >= best.time) continue;
      path.push(leg);
      visit(to, seen | (1 << to), total);
      path.pop();
    }
  }
  visit(0, 1, 0);
  return best;
}

async function search(
  baseline: RoadRoute,
  fixedVisitOrders: FixedVisitOrder[],
  getRoute: GetRoute,
  signal: AbortSignal,
  checkDeadline: () => void,
): Promise<RoadRoute> {
  const places = baseline.orderedPlaces;
  const fixed = new Set(fixedVisitOrders.map(({ visitOrder }) => visitOrder - 1));
  fixed.add(places.length - 1);
  // Each direction owns its own result. Geometry is local, no matrix API calls.
  const matrix: Leg[][] = places.map((from) => places.map((to) => ({
    from, to, meters: haversineMeters(from, to),
  })));
  const initial = baseline.segments.map((segment, i) => {
    const leg = matrix[i][i + 1];
    leg.segment = segment;
    return leg;
  });
  const initialTime = knownDuration(initial);
  if (!Number.isFinite(initialTime) || initialTime <= 0) return baseline;
  const threshold = Math.min(120_000, initialTime * 0.03);
  const { pace, anomalies } = baselineModel(initial, threshold);
  const window = localWindow(initial, initialTime, fixed);

  // Preserve the initial alternatives even after an early improvement.
  const candidates = buildCandidates(matrix, initial, fixed, window);
  let best = { legs: initial, time: initialTime };
  let remaining = MAX_EXTRA_LOOKUPS;
  let missPerLeg = 0;
  const validated = new Set<RouteSegment>();
  while (remaining > 0) {
    checkDeadline();
    let next: { candidate: Candidate; missing: Leg[]; limit: number } | undefined;
    let priority = -Infinity;
    for (const candidate of candidates) {
      const { added, removed, inWindow } = candidate;
      const missing = added.filter((leg) => !leg.segment);
      if (!missing.length || missing.length > remaining) continue;
      const independent = removed.every((leg) => best.legs.includes(leg));
      const savings = initialTime - best.time;
      // Independent moves can build on the current best. A competing
      // alternative still needs to beat it on the original route.
      const available = knownDuration(removed) - (independent ? 0 : savings);
      const limit = available - Math.max(0, threshold - savings);
      const known = knownDuration(added);
      if (!Number.isFinite(known) || known > limit || known >= available) continue;

      const meters = directDistance(missing);
      const gain = available - known - pace * meters;
      // After an overly optimistic estimate, screen weak follow-ups. Cap
      // the penalty so one poor direction cannot veto a promising alternative.
      const margin = Math.max(threshold, Math.min(threshold, missPerLeg / 2) * missing.length);
      if (!inWindow && gain < margin) {
        if (remaining !== MAX_EXTRA_LOOKUPS || !removed.some((leg) => anomalies.includes(leg))) continue;
        if (meters > 2 * directDistance(removed) + 1) continue;
      }
      // When long-range forecasts disappoint, prefer a comparable local
      // alternative. A nearby move still has to earn its own positive gain.
      const value = gain > 0 ? gain / missing.length : gain * missing.length;
      const bonus = candidate.nearby && value > 0 ? Math.min(value, missPerLeg / 2) : 0;
      const score = value + bonus;
      if (!next || (inWindow !== next.candidate.inWindow ? inWindow : score > priority + 1)) {
        priority = score;
        next = { candidate, missing, limit };
      }
    }
    if (!next) break;
    const { candidate, missing, limit } = next;
    for (let i = 0; i < missing.length; i += MAX_CONCURRENT_REQUESTS) {
      // A four-leg swap may already be impossible after the first three calls.
      if (knownDuration(candidate.added) > limit) break;
      const batch = missing.slice(i, i + MAX_CONCURRENT_REQUESTS);
      remaining -= batch.length;
      await Promise.all(batch.map(async (leg) => {
        checkDeadline();
        leg.segment = await getRoute(leg.from, leg.to, signal, checkDeadline);
        checkDeadline();
      }));
    }
    const measured = missing.filter((leg) => leg.segment);
    const error = (knownDuration(measured) - pace * directDistance(measured)) / measured.length;
    missPerLeg = Math.max(0, error);
    best = bestMeasuredRoute(matrix, fixed, validated, best, checkDeadline);
  }
  if (initialTime - best.time < threshold) return baseline;
  return { orderedPlaces: [places[0], ...best.legs.map((leg) => leg.to)], segments: best.legs.map((leg) => leg.segment!) };
}

export async function refineRoadTimeRoute(
  baseline: RoadRoute,
  fixedVisitOrders: FixedVisitOrder[],
  getRoute: GetRoute,
): Promise<RoadRoute> {
  if (baseline.orderedPlaces.length < 4) return baseline;
  const controller = new AbortController();
  // Promise continuations can run before an overdue timer gets its turn.
  const deadlineAt = performance.now() + SEARCH_TIMEOUT_MS;
  const checkDeadline = () => {
    controller.signal.throwIfAborted();
    if (performance.now() >= deadlineAt) throw new Error("Road time search timed out");
  };
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => reject(new Error("Road time search timed out")), SEARCH_TIMEOUT_MS);
  });

  try {
    const result = await Promise.race([
      search(baseline, fixedVisitOrders, getRoute, controller.signal, checkDeadline), deadline,
    ]);
    checkDeadline();
    return result;
  } catch {
    return baseline;
  } finally {
    clearTimeout(timeout);
    controller.abort();
  }
}
