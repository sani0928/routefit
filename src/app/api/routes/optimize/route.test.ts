import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FixedVisitOrder, OptimizationResponse, Place, RouteSegment } from "@/features/route-optimization/types/route.types";
import { getCachedRoute, routeCacheKey, setCachedRoute } from "@/lib/cache/route-cache";
import { recordDirectionsUsage } from "@/lib/admin/repository";
import { sharedRouteCreateSchema } from "@/lib/validation/shared-route.schema";
import { POST as routeCost } from "@/app/api/maps/route-cost/route";
import { POST } from "./route";

vi.mock("@/lib/cache/route-cache", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/cache/route-cache")>(),
  getCachedRoute: vi.fn(),
  setCachedRoute: vi.fn(),
}));
vi.mock("@/lib/admin/repository", () => ({ recordDirectionsUsage: vi.fn() }));
vi.mock("@/lib/member/api", () => ({ getSessionUser: vi.fn(async () => ({ id: "member" })) }));

const point = (index: number, id = `p${index}`): Place => ({
  id, latitude: Number((37 + index * 0.01).toFixed(2)), longitude: 127,
  name: "방문 장소", address: `${index}번 장소`, type: "WAYPOINT", stayDurationMinutes: index,
});
const points = [point(0, "s"), point(1, "a"), point(2, "b"), point(3, "d")];
const initialPairs = ["s>a", "a>b", "b>d"];
const swappedPairs = ["s>b", "b>a", "a>d"];
const coordinates = (place: Place): [number, number] => [place.longitude, place.latitude];
const cache = new Map<string, RouteSegment>();

type Leg = {
  pair: string;
  from: Place;
  to: Place;
  signal: AbortSignal;
};
type Options = { returnToStart?: boolean; openEnd?: boolean; fixedVisitOrders?: FixedVisitOrder[] };

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((complete) => { resolve = complete; });
  return { promise, resolve };
}

function mapsResponse(from: Place, to: Place, duration = 120_000, distance?: number) {
  const distanceMeters = distance ?? Math.round(Math.abs(from.latitude - to.latitude) * 112_000);
  const tollFare = (from.stayDurationMinutes ?? 0) * 100 + (to.stayDurationMinutes ?? 0);
  const path = [coordinates(from), [127.0001, (from.latitude + to.latitude) / 2], coordinates(to)];
  return Response.json({ code: 0, route: { traoptimal: [{
    summary: { distance: distanceMeters, duration, tollFare },
    path,
    section: [{ pointIndex: 1, pointCount: 2, distance: distanceMeters, congestion: 2, speed: 24 }],
  }] } });
}

// Keep the failure, threshold and deadline tests on the optional search path.
// Uniform time shares alone no longer trigger a search.
function detourResponse(from: Place, to: Place, duration = 120_000) {
  const detour = from.latitude === points[1].latitude && to.latitude === points[2].latitude;
  return mapsResponse(from, to, duration, detour ? 3_000 : undefined);
}

function mockDirections(places: Place[], serve: (leg: Leg) => Response | Promise<Response>) {
  const locations = new Map(places.map((place) => [coordinates(place).join(","), place]));
  const calls: string[] = [];
  let inFlight = 0;
  let peak = 0;
  vi.stubGlobal("fetch", vi.fn(async (input: string, init: RequestInit) => {
    const url = new URL(input);
    expect(url.pathname).toBe("/map-direction/v1/driving");
    expect(url.searchParams.get("option")).toBe("traoptimal");
    const from = locations.get(url.searchParams.get("start") ?? "")!;
    const to = locations.get(url.searchParams.get("goal") ?? "")!;
    const pair = `${from.id}>${to.id}`;
    calls.push(pair);
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    try {
      return await serve({ pair, from, to, signal: init.signal! });
    } finally {
      inFlight -= 1;
    }
  }));
  return { calls, get peak() { return peak; } };
}

function requestRoute(places: Place[], { returnToStart = false, openEnd = false, fixedVisitOrders = [] }: Options = {}) {
  const hasDestination = !returnToStart && !openEnd && places.length > 1;
  return POST(new NextRequest("http://localhost/api/routes/optimize", {
    method: "POST",
    body: JSON.stringify({
      start: places[0], waypoints: places.slice(1, hasDestination ? -1 : undefined),
      destination: hasDestination ? places.at(-1) : null, returnToStart, fixedVisitOrders,
    }),
  }));
}

async function calculate(places: Place[], options?: Options): Promise<OptimizationResponse> {
  const response = await requestRoute(places, options);
  expect(response.status).toBe(200);
  return response.json();
}

const orderOf = (result: OptimizationResponse) => result.orderedPlaces.map(({ id }) => id);

beforeEach(() => {
  cache.clear();
  vi.clearAllMocks();
  vi.stubEnv("NAVER_MAP_API_KEY_ID", "test-id");
  vi.stubEnv("NAVER_MAP_API_KEY_SECRET", "test-secret");
  vi.mocked(getCachedRoute).mockImplementation(async (key) => cache.get(key));
  vi.mocked(setCachedRoute).mockImplementation(async (key, segment) => { cache.set(key, segment); });
  vi.spyOn(console, "info").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("hybrid route optimization API", () => {
  it("uses directional times and returns the winning route's places, coordinates, traffic, totals and share payload", async () => {
    const durations = new Map([["s>a", 180_000], ["a>b", 420_000], ["b>d", 180_000],
      ["s>b", 160_000], ["b>a", 90_000], ["a>d", 190_000]]);
    const { calls } = mockDirections(points, ({ pair, from, to }) => mapsResponse(from, to, durations.get(pair)));
    const result = await calculate(points);

    expect(orderOf(result)).toEqual(["s", "b", "a", "d"]);
    expect(result.orderedPlaces.map(({ address, type }) => [address, type])).toEqual([
      ["0번 장소", "START"], ["2번 장소", "WAYPOINT"], ["1번 장소", "WAYPOINT"], ["3번 장소", "DESTINATION"],
    ]);
    expect(result.segments.map(({ fromId, toId }) => `${fromId}>${toId}`)).toEqual(swappedPairs);
    expect(result.segments.map(({ durationMilliseconds }) => durationMilliseconds)).toEqual([160_000, 90_000, 190_000]);
    for (const [index, segment] of result.segments.entries()) {
      const from = result.orderedPlaces[index];
      const to = result.orderedPlaces[index + 1];
      expect(segment.path).toEqual([coordinates(from), [127.0001, (from.latitude + to.latitude) / 2], coordinates(to)]);
      expect(segment.trafficSections).toEqual([{ pointIndex: 1, pointCount: 2, distanceMeters: segment.distanceMeters, congestion: 2, speedKph: 24 }]);
    }
    expect(result.path).toEqual(result.segments.flatMap(({ path }, index) => index === 0 ? path : path.slice(1)));
    expect(result.summary).toMatchObject({
      totalDistanceMeters: 5_600, totalDurationMilliseconds: 440_000, totalTollFare: 306,
      totalStayDurationMinutes: 3, optimizationMethod: "HAVERSINE_SINGLE",
    });
    expect(sharedRouteCreateSchema.safeParse({ version: 1, returnToStart: false, result }).success).toBe(true);
    expect(calls.slice(0, 3)).toEqual(initialPairs);
    expect(calls.slice(3).sort()).toEqual([...swappedPairs].sort());
    expect(recordDirectionsUsage).toHaveBeenLastCalledWith({ userId: "member", routeCalculations: 1, externalDirectionsRequests: 6, cacheHits: 0, failedRequests: 0 });

    const warmed = await calculate(points);
    expect(orderOf(warmed)).toEqual(orderOf(result));
    expect(warmed.segments).toEqual(result.segments);
    expect(calls).toHaveLength(6);
    expect(recordDirectionsUsage).toHaveBeenLastCalledWith({ userId: "member", routeCalculations: 1, externalDirectionsRequests: 0, cacheHits: 6, failedRequests: 0 });
  });

  it.each([
    { name: "slower", base: 200_000, saved: -20_000, adopted: false },
    { name: "tied", base: 200_000, saved: 0, adopted: false },
    { name: "under 3% and two minutes", base: 200_000, saved: 17_999, adopted: false },
    { name: "exactly 3%", base: 200_000, saved: 18_000, adopted: true },
    { name: "just under two minutes", base: 2_000_000, saved: 119_999, adopted: false },
    { name: "exactly two minutes with under 3%", base: 2_000_000, saved: 120_000, adopted: true },
  ])("treats a $name time difference according to the full-route threshold", async ({ base, saved, adopted }) => {
    const { calls } = mockDirections(points, ({ pair, from, to }) => detourResponse(from, to, pair === "s>b" ? base - saved : base));
    const result = await calculate(points);

    expect(orderOf(result)).toEqual(adopted ? ["s", "b", "a", "d"] : ["s", "a", "b", "d"]);
    expect(result.summary.totalDurationMilliseconds).toBe(3 * base - (adopted ? saved : 0));
    expect(calls).toHaveLength(6);
  });

  it("prevents forbidden lookups while swapping two places around a locked middle place", async () => {
    const places = Array.from({ length: 5 }, (_, index) => point(index));
    const { calls } = mockDirections(places, ({ pair, from, to }) => mapsResponse(from, to, pair === "p1>p2" ? 900_000 : 120_000));
    const result = await calculate(places, { fixedVisitOrders: [{ placeId: "p2", visitOrder: 3 }] });

    expect(orderOf(result)).toEqual(["p0", "p3", "p2", "p1", "p4"]);
    expect(calls.slice(4).sort()).toEqual(["p0>p3", "p1>p4", "p2>p1", "p3>p2"]);
  });

  it("skips the fourth lookup when the first three measured legs already rule out the swap", async () => {
    const places = Array.from({ length: 5 }, (_, i) => point(i));
    const { calls } = mockDirections(places, ({ pair, from, to }) => {
      const duration = pair === "p1>p2" ? 900_000 : pair === "p0>p3" ? 1_500_000 : 120_000;
      return mapsResponse(from, to, duration);
    });
    const result = await calculate(places, { fixedVisitOrders: [{ placeId: "p2", visitOrder: 3 }] });

    expect(orderOf(result)).toEqual(places.map(({ id }) => id));
    expect(calls.slice(4)).toEqual(["p0>p3", "p3>p2", "p2>p1"]);
    expect(getCachedRoute).toHaveBeenCalledTimes(7);
    expect(getCachedRoute).not.toHaveBeenCalledWith(routeCacheKey(places[1], places[4]));
  });

  it("rejects 14 waypoints plus both endpoints before route lookups or usage accounting", async () => {
    const places = Array.from({ length: 16 }, (_, index) => point(index));
    const { calls } = mockDirections(places, ({ from, to }) => mapsResponse(from, to));
    const response = await requestRoute(places);

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "VALIDATION_ERROR", message: "방문 장소는 최대 15곳까지 추가할 수 있습니다." } });
    expect(calls).toHaveLength(0);
    expect(getCachedRoute).not.toHaveBeenCalled();
    expect(recordDirectionsUsage).not.toHaveBeenCalled();
  });

  it.each([
    { returnToStart: false, openEnd: false },
    { returnToStart: false, openEnd: true },
    { returnToStart: true, openEnd: false },
  ])("bounds 15-place searches with returnToStart=$returnToStart and openEnd=$openEnd", async ({ returnToStart, openEnd }) => {
    const places = Array.from({ length: 15 }, (_, index) => point(index));
    const basePairs = places.slice(1).map(({ id }, index) => `${places[index].id}>${id}`);
    if (returnToStart) basePairs.push("p14>p0");
    const winningExtras = ["p4>p6", "p6>p5", "p5>p7"];
    const stats = mockDirections(places, async ({ pair, from, to }) => {
      if (basePairs.includes(pair)) return mapsResponse(from, to, pair === "p6>p7" ? 900_000 : 120_000);
      await new Promise((resolve) => setTimeout(resolve, 5));
      return mapsResponse(from, to, winningExtras.includes(pair) ? 120_000 : 1_000_000);
    });
    const result = await calculate(places, { returnToStart, openEnd });

    const expected = places.map(({ id }) => id);
    [expected[5], expected[6]] = [expected[6], expected[5]];
    if (returnToStart) expected.push("p0");
    expect(orderOf(result)).toEqual(expected);
    expect(sharedRouteCreateSchema.safeParse({ version: 1, returnToStart, result }).success).toBe(true);
    expect(result.segments.map(({ fromId, toId }) => `${fromId}>${toId}`)).toEqual(expected.slice(1).map((to, index) => `${expected[index]}>${to}`));
    expect(result.summary.totalDurationMilliseconds).toBe(basePairs.length * 120_000);
    expect(stats.calls.slice(0, basePairs.length)).toEqual(basePairs);
    expect(stats.calls.slice(basePairs.length).sort()).toEqual(winningExtras.sort());
    expect(getCachedRoute).toHaveBeenCalledTimes(stats.calls.length);
    expect(new Set(stats.calls).size).toBe(stats.calls.length);
    expect(stats.peak).toBe(3);
    expect(recordDirectionsUsage).toHaveBeenLastCalledWith(expect.objectContaining({ externalDirectionsRequests: stats.calls.length, cacheHits: 0, failedRequests: 0 }));
  });

  it.each([
    { count: 4, returnToStart: false, openEnd: false },
    { count: 5, returnToStart: false, openEnd: true },
    { count: 5, returnToStart: true, openEnd: false },
    { count: 15, returnToStart: true, openEnd: false },
  ])("skips even cache probes on a regular line of $count places with returnToStart=$returnToStart", async ({ count, returnToStart, openEnd }) => {
    const places = Array.from({ length: count }, (_, index) => point(index));
    const { calls } = mockDirections(places, ({ from, to }) => {
      const steps = Math.round(Math.abs(from.latitude - to.latitude) * 100);
      return mapsResponse(from, to, steps * 100_000);
    });
    const result = await calculate(places, { returnToStart, openEnd });
    expect(calls).toHaveLength(count - 1 + Number(returnToStart));
    expect(getCachedRoute).toHaveBeenCalledTimes(calls.length);
    expect(orderOf(result)).toEqual([...places.map((p) => p.id), ...(returnToStart ? ["p0"] : [])]);
  });

  it("keeps the 15-place baseline when a one-minute saving exceeds 3% only on the changed legs", async () => {
    const places = Array.from({ length: 15 }, (_, i) => point(i));
    const initial = places.slice(1).map((to, i) => `${places[i].id}>${to.id}`);
    const replacement = ["p4>p6", "p6>p5", "p5>p7"];
    const { calls } = mockDirections(places, ({ pair, from, to }) => {
      if (initial.includes(pair)) return mapsResponse(from, to, pair === "p6>p7" ? 900_000 : 120_000);
      return mapsResponse(from, to, replacement.includes(pair) ? 360_000 : 4_000_000);
    });
    const result = await calculate(places);
    expect(calls.slice(14, 17)).toEqual(replacement);
    expect(orderOf(result)).toEqual(places.map(({ id }) => id));
    expect(result.summary.totalDurationMilliseconds).toBe(2_460_000);
    expect(calls.length).toBeLessThanOrEqual(22);
  });

  it.each([
    { returnToStart: false, openEnd: false },
    { returnToStart: false, openEnd: true },
    { returnToStart: true, openEnd: false },
  ])("reinserts a distant stop on a 15-place hairpin with returnToStart=$returnToStart and openEnd=$openEnd", async ({ returnToStart, openEnd }) => {
    const places = Array.from({ length: 15 }, (_, i) => i <= 7 ? point(i) : {
      ...point(i), latitude: point(15 - i).latitude, longitude: 127.014,
    });
    const base = places.map(({ id }) => id);
    if (returnToStart) base.push("p0");
    const initial = base.slice(1).map((to, i) => `${base[i]}>${to}`);
    const delayed = ["p3>p4", "p4>p5", "p10>p11"];
    const replacement = ["p3>p5", "p10>p4", "p4>p11"];
    const stats = mockDirections(places, ({ pair, from, to }) => {
      const duration = delayed.includes(pair) ? 900_000 : initial.includes(pair) ? 120_000
        : replacement.includes(pair) ? 180_000 : 4_000_000;
      return mapsResponse(from, to, duration, 1_400);
    });
    const expected = base.slice();
    expected.splice(4, 1);
    expected.splice(10, 0, "p4");
    const result = await calculate(places, { returnToStart, openEnd });
    expect(stats.calls.slice(0, initial.length)).toEqual(initial);
    expect(stats.calls.slice(initial.length, initial.length + 3)).toEqual(replacement);
    expect(orderOf(result)).toEqual(expected);
    expect(result.summary.totalDurationMilliseconds).toBe((initial.length - 3) * 120_000 + 540_000);
    expect(sharedRouteCreateSchema.safeParse({ version: 1, returnToStart, result }).success).toBe(true);
    expect(new Set(stats.calls).size).toBe(stats.calls.length);
    expect(stats.calls.length).toBeLessThanOrEqual(initial.length + 8);
    expect(getCachedRoute).toHaveBeenCalledTimes(stats.calls.length);
  });

  it.each([
    { returnToStart: false, newTime: 120_000, adopted: true },
    { returnToStart: true, newTime: 120_000, adopted: true },
    // Each swap removes 2,040 seconds. The two swaps jointly save 140,
    // 120 or 118 seconds, while neither alone reaches the full-route threshold.
    { returnToStart: false, newTime: 492_500, adopted: true },
    { returnToStart: true, newTime: 495_000, adopted: true },
    { returnToStart: false, newTime: 495_250, adopted: false },
  ])("combines measured swaps across fixed stops with returnToStart=$returnToStart and leg time $newTime", async ({ returnToStart, newTime, adopted }) => {
    const places = Array.from({ length: 15 }, (_, i) => point(i));
    const fixedVisitOrders = places.flatMap(({ id }, i) =>
      i > 0 && i < 14 && ![2, 5, 9, 12].includes(i) ? [{ placeId: id, visitOrder: i + 1 }] : []);
    if (returnToStart) fixedVisitOrders.push({ placeId: "p14", visitOrder: 15 });
    const base = places.map(({ id }) => id);
    if (returnToStart) base.push("p0");
    const expected = base.slice();
    [expected[2], expected[5]] = [expected[5], expected[2]];
    [expected[9], expected[12]] = [expected[12], expected[9]];
    const initial = base.slice(1).map((to, i) => `${base[i]}>${to}`);
    const target = expected.slice(1).map((to, i) => `${expected[i]}>${to}`);
    const delayed = ["p1>p2", "p4>p5", "p8>p9", "p11>p12"];
    const stats = mockDirections(places, async ({ pair, from, to }) => {
      if (!initial.includes(pair)) await new Promise((resolve) => setTimeout(resolve, 1));
      if (initial.includes(pair)) return mapsResponse(from, to, delayed.includes(pair) ? 900_000 : 120_000);
      const duration = target.includes(pair) ? newTime : 4_000_000;
      return mapsResponse(from, to, duration);
    });
    const result = await calculate(places, { returnToStart, fixedVisitOrders });
    const unchanged = (initial.length - 8) * 120_000;
    expect(orderOf(result)).toEqual(adopted ? expected : base);
    expect(result.summary.totalDurationMilliseconds).toBe(unchanged + (adopted ? 8 * newTime : 4_080_000));
    expect(stats.calls.slice(initial.length).sort()).toEqual(target.filter((pair) => !initial.includes(pair)).sort());
    expect(sharedRouteCreateSchema.safeParse({ version: 1, returnToStart, result }).success).toBe(true);
    expect(stats.calls).toHaveLength(returnToStart ? 23 : 22);
    expect(new Set(stats.calls).size).toBe(stats.calls.length);
    expect(stats.peak).toBe(3);
    expect(getCachedRoute).toHaveBeenCalledTimes(stats.calls.length);
    expect(recordDirectionsUsage).toHaveBeenLastCalledWith(expect.objectContaining({
      externalDirectionsRequests: stats.calls.length, cacheHits: 0, failedRequests: 0,
    }));
    const warmed = await calculate(places, { returnToStart, fixedVisitOrders });
    expect(orderOf(warmed)).toEqual(orderOf(result));
    expect(getCachedRoute).toHaveBeenCalledTimes(2 * stats.calls.length);
    expect(recordDirectionsUsage).toHaveBeenLastCalledWith(expect.objectContaining({
      externalDirectionsRequests: 0, cacheHits: stats.calls.length, failedRequests: 0,
    }));
  });

  it("retains an alternative to the original order after a smaller overlapping improvement", async () => {
    const places = Array.from({ length: 10 }, (_, i) => point(i));
    const initial = places.slice(1).map((to, i) => `${places[i].id}>${to.id}`);
    const first = ["p0>p2", "p2>p1", "p1>p3"];
    const better = ["p2>p4", "p4>p3", "p3>p5"];
    const { calls } = mockDirections(places, ({ pair, from, to }) => {
      if (initial.includes(pair)) return mapsResponse(from, to, pair === "p2>p3" ? 900_000 : 120_000);
      if (first.includes(pair)) return mapsResponse(from, to, pair === "p1>p3" ? 760_000 : 60_000);
      return mapsResponse(from, to, better.includes(pair) ? 100_000 : 4_000_000);
    });
    const result = await calculate(places, { openEnd: true });
    expect(calls.slice(initial.length, initial.length + 3)).toEqual(first);
    expect(calls).toEqual(expect.arrayContaining(better));
    expect(orderOf(result)).toEqual(["p0", "p1", "p2", "p4", "p3", "p5", "p6", "p7", "p8", "p9"]);
    expect(result.summary.totalDurationMilliseconds).toBe(1_020_000);
    expect(calls.length).toBeLessThanOrEqual(initial.length + 8);
  });

  it("checks a winding short route even when the local geometry predicts no improvement", async () => {
    const places = Array.from({ length: 5 }, (_, i) => ({ ...point(i), longitude: 127 + 0.002 * i * i }));
    const faster = ["p1>p3", "p3>p2", "p2>p4"];
    const { calls } = mockDirections(places, ({ pair, from, to }) =>
      mapsResponse(from, to, faster.includes(pair) ? 60_000 : 120_000, 1_500));
    const result = await calculate(places);
    expect(orderOf(result)).toEqual(["p0", "p1", "p3", "p2", "p4"]);
    expect(result.summary.totalDurationMilliseconds).toBe(300_000);
    expect(new Set(calls).size).toBe(calls.length);
    expect(calls.length).toBeLessThanOrEqual(12);
  });

  it("moves the local search window when locked stops block the slow return on a short trip", async () => {
    const places = Array.from({ length: 5 }, (_, i) => ({ ...point(i), longitude: 127 + 0.002 * i * i }));
    const faster = ["p0>p2", "p2>p1", "p1>p3"];
    const { calls } = mockDirections(places, ({ pair, from, to }) => {
      if (pair === "p4>p0") return mapsResponse(from, to, 600_000, 6_600);
      return mapsResponse(from, to, faster.includes(pair) ? 70_000 : 120_000, 1_500);
    });
    const result = await calculate(places, {
      returnToStart: true,
      fixedVisitOrders: [{ placeId: "p3", visitOrder: 4 }, { placeId: "p4", visitOrder: 5 }],
    });
    expect(calls.slice(5)).toEqual(faster);
    expect(orderOf(result)).toEqual(["p0", "p2", "p1", "p3", "p4", "p0"]);
    expect(result.summary.totalDurationMilliseconds).toBe(930_000);
  });

  it("stops probing weak alternatives after a large forecast miss", async () => {
    const places = Array.from({ length: 15 }, (_, i) => point(i));
    const initial = places.slice(1).map((to, i) => `${places[i].id}>${to.id}`);
    const { calls } = mockDirections(places, ({ pair, from, to }) => {
      if (initial.includes(pair)) return mapsResponse(from, to, pair === "p2>p3" ? 470_000 : 120_000);
      return mapsResponse(from, to, 900_000);
    });
    const result = await calculate(places);
    expect(orderOf(result)).toEqual(places.map(({ id }) => id));
    expect(calls).toHaveLength(initial.length + 3);
    expect(getCachedRoute).toHaveBeenCalledTimes(calls.length);
  });

  it.each(["detour", "slow", "ordinary"])("uses the individual %s leg signal when the time share is below 25%%", async (kind) => {
    const places = Array.from({ length: 12 }, (_, index) => point(index));
    const { calls } = mockDirections(places, ({ pair, from, to }) => {
      if (pair === "p5>p6" && kind === "detour") return mapsResponse(from, to, 120_000, 3_000);
      if (pair === "p5>p6" && kind === "slow") return mapsResponse(from, to, 350_000);
      return mapsResponse(from, to);
    });
    await calculate(places);

    expect(calls).toHaveLength(kind === "ordinary" ? 11 : 14);
  });

  it("keeps the open route's final waypoint and still compares its two interior places", async () => {
    const { calls } = mockDirections(points, ({ pair, from, to }) => mapsResponse(from, to, pair === "a>b" ? 900_000 : 120_000));
    const result = await calculate(points, { openEnd: true });

    expect(orderOf(result)).toEqual(["s", "b", "a", "d"]);
    expect(result.orderedPlaces.at(-1)?.type).toBe("WAYPOINT");
    expect(calls).toHaveLength(6);
  });

  it.each([
    { name: "start only", places: points.slice(0, 1), options: {}, order: ["s"], count: 0 },
    { name: "two places", places: points.slice(0, 2), options: {}, order: ["s", "a"], count: 1 },
    { name: "one round-trip waypoint", places: points.slice(0, 2), options: { returnToStart: true }, order: ["s", "a", "s"], count: 2 },
    { name: "one open-route interior place", places: points.slice(0, 3), options: { openEnd: true }, order: ["s", "a", "b"], count: 2 },
    { name: "locked places", places: points, options: { fixedVisitOrders: [{ placeId: "b", visitOrder: 2 }, { placeId: "a", visitOrder: 3 }] }, order: ["s", "b", "a", "d"], count: 3 },
  ])("skips optional fetches with $name", async ({ places, options, order, count }) => {
    const { calls } = mockDirections(places, ({ from, to }) => mapsResponse(from, to));
    expect(orderOf(await calculate(places, options))).toEqual(order);
    expect(calls).toHaveLength(count);
  });

  it.each(["optimize", "route-cost"])("caches a valid 10,001-point baseline for %s", async (endpoint) => {
    const places = points.slice(0, 2);
    const [origin, destination] = places;
    const path = Array(10_001).fill(coordinates(origin));
    path[path.length - 1] = coordinates(destination);
    const { calls } = mockDirections(places, () => Response.json({
      code: 0, route: { traoptimal: [{ summary: { distance: 1_120, duration: 120_000 }, path }] },
    }));

    async function readSegment(): Promise<RouteSegment> {
      if (endpoint === "optimize") return (await calculate(places)).segments[0];
      const response = await routeCost(new NextRequest("http://localhost/api/maps/route-cost", {
        method: "POST", body: JSON.stringify({ origin, destination }),
      }));
      expect(response.status).toBe(200);
      return response.json();
    }

    const fresh = await readSegment();
    expect(fresh.path).toEqual(path);
    expect(setCachedRoute).toHaveBeenCalledTimes(1);
    expect(recordDirectionsUsage).toHaveBeenLastCalledWith(expect.objectContaining({
      externalDirectionsRequests: 1, cacheHits: 0, failedRequests: 0,
    }));
    expect(await readSegment()).toEqual(fresh);
    expect(calls).toEqual(["s>a"]);
    expect(setCachedRoute).toHaveBeenCalledTimes(1);
    expect(recordDirectionsUsage).toHaveBeenLastCalledWith(expect.objectContaining({
      externalDirectionsRequests: 0, cacheHits: 1, failedRequests: 0,
    }));
  });

  it.each(["distance", "tollFare", "duration"])("rejects overflowing %s totals on both fresh and cached routes", async (field) => {
    const places = Array.from({ length: 5 }, (_, index) => point(index));
    const base = ["p0>p1", "p1>p2", "p2>p3", "p3>p4"];
    const { calls } = mockDirections(places, ({ from, to, pair }) => {
      if (base.includes(pair)) return mapsResponse(from, to, pair === "p2>p3" ? 900_000 : 150_000);
      const summary = { distance: 1_000, duration: 80_000, tollFare: 0, [field]: 1e308 };
      const path = [coordinates(from), coordinates(to)];
      return Response.json({ code: 0, route: { traoptimal: [{ summary, path }] } });
    });

    for (const warmed of [false, true]) {
      const result = await calculate(places);
      expect(orderOf(result)).toEqual(places.map(({ id }) => id));
      expect(result.summary).toMatchObject({
        totalDistanceMeters: 4_480, totalDurationMilliseconds: 1_350_000, totalTollFare: 610,
      });
      expect(sharedRouteCreateSchema.safeParse({ version: 1, returnToStart: false, result }).success).toBe(true);
      expect(calls.length).toBeGreaterThanOrEqual(7);
      expect(calls.length).toBeLessThanOrEqual(12);
      expect(cache.size).toBe(calls.length);
      expect(recordDirectionsUsage).toHaveBeenLastCalledWith(expect.objectContaining({
        externalDirectionsRequests: warmed ? 0 : calls.length, cacheHits: warmed ? calls.length : 0, failedRequests: 0,
      }));
    }
  });

  describe.each(["external", "cache"])("malformed extra segments from %s", (source) => {
    const invalidCases: { name: string; fields: Partial<RouteSegment> }[] = [
      { name: "missing path", fields: { path: undefined } },
      { name: "single coordinate", fields: { path: [[127, 37]] } },
      { name: "10,001 coordinates", fields: { path: Array(10_001).fill([127, 37]) } },
      { name: "invalid longitude", fields: { path: [[181, 37], [127, 37]] } },
      { name: "invalid latitude", fields: { path: [[127, 91], [127, 37]] } },
      { name: "non-finite coordinate", fields: { path: [[127, NaN], [127, 37]] } },
      { name: "negative duration", fields: { durationMilliseconds: -100_000 } },
      { name: "non-finite duration", fields: { durationMilliseconds: Infinity } },
      { name: "negative distance", fields: { distanceMeters: -1 } },
      { name: "non-finite distance", fields: { distanceMeters: Infinity } },
      { name: "negative toll", fields: { tollFare: -1 } },
    ];

    it.each(invalidCases)("retains the shareable 1,350-second route for $name", async ({ fields }) => {
      const places = Array.from({ length: 5 }, (_, index) => point(index));
      const base = ["p0>p1", "p1>p2", "p2>p3", "p3>p4"];
      function extra(from: Place, to: Place): RouteSegment {
        return {
          fromId: from.id, toId: to.id, durationMilliseconds: 80_000, distanceMeters: 1_000,
          path: [coordinates(from), coordinates(to)], trafficSections: [], ...fields,
        };
      }
      if (source === "cache") {
        for (const from of places) {
          for (const to of places) {
            if (from !== to && !base.includes(`${from.id}>${to.id}`)) {
              cache.set(routeCacheKey(from, to), extra(from, to));
            }
          }
        }
      }
      const { calls } = mockDirections(places, ({ from, to, pair }) => {
        if (base.includes(pair)) return mapsResponse(from, to, pair === "p2>p3" ? 900_000 : 150_000);
        const segment = extra(from, to);
        const summary = { duration: segment.durationMilliseconds, distance: segment.distanceMeters, tollFare: segment.tollFare };
        return Response.json({ code: 0, route: { traoptimal: [{ summary, path: segment.path }] } });
      });
      const result = await calculate(places);

      expect(orderOf(result)).toEqual(places.map(({ id }) => id));
      expect(result.summary.totalDurationMilliseconds).toBe(1_350_000);
      expect(sharedRouteCreateSchema.safeParse({ version: 1, returnToStart: false, result }).success).toBe(true);
      expect(setCachedRoute).toHaveBeenCalledTimes(4);
      expect(calls).toHaveLength(source === "cache" ? 4 : 7);
      expect(recordDirectionsUsage).toHaveBeenCalledWith(expect.objectContaining({
        externalDirectionsRequests: calls.length, cacheHits: source === "cache" ? 3 : 0, failedRequests: 0,
      }));
    });
  });

  it("keeps a shareable baseline when individually valid legs exceed the combined path limit", async () => {
    const places = Array.from({ length: 12 }, (_, index) => point(index));
    const { calls } = mockDirections(places, ({ from, to, pair }) => {
      const consecutive = Number(to.id.slice(1)) === Number(from.id.slice(1)) + 1;
      const duration = pair === "p5>p6" ? 900_000 : 120_000;
      const path = Array(consecutive ? 9_000 : 10_000).fill(coordinates(from));
      path[path.length - 1] = coordinates(to);
      return Response.json({ code: 0, route: { traoptimal: [{ summary: { distance: 1_120, duration }, path }] } });
    });
    const result = await calculate(places);

    expect(calls.length).toBeGreaterThanOrEqual(14);
    expect(calls.length).toBeLessThanOrEqual(19);
    expect(cache.size).toBe(calls.length);
    expect(orderOf(result)).toEqual(places.map(({ id }) => id));
    expect(result.path).toHaveLength(98_990);
    expect(sharedRouteCreateSchema.safeParse({ version: 1, returnToStart: false, result }).success).toBe(true);
  });

  it("keeps the successful baseline when optional Directions returns an error", async () => {
    const { calls } = mockDirections(points, ({ pair, from, to }) => initialPairs.includes(pair)
      ? detourResponse(from, to)
      : Response.json({ code: 2 }));
    const result = await calculate(points);

    expect(orderOf(result)).toEqual(["s", "a", "b", "d"]);
    expect(result.segments.map(({ fromId, toId }) => `${fromId}>${toId}`)).toEqual(initialPairs);
    expect(calls).toHaveLength(6);
    expect(recordDirectionsUsage).toHaveBeenLastCalledWith(expect.objectContaining({ externalDirectionsRequests: 6, failedRequests: 0 }));
  });

  it("retains initial Directions errors and calculation-failure accounting", async () => {
    const { calls } = mockDirections(points, () => Response.json({ code: 2 }));
    const response = await requestRoute(points);

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: { code: "ROUTE_NOT_FOUND" } });
    expect(calls).toEqual(["s>a"]);
    expect(recordDirectionsUsage).toHaveBeenLastCalledWith(expect.objectContaining({ externalDirectionsRequests: 1, failedRequests: 1 }));
  });

  it.each([
    { elapsed: 2_999, adopted: true },
    { elapsed: 3_000, adopted: false },
    { elapsed: 3_229, adopted: false },
  ])("checks elapsed time at $elapsed ms even before the timeout callback runs", async ({ elapsed, adopted }) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let now = 50_000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const { calls } = mockDirections(points, ({ pair, from, to }) => {
      if (initialPairs.includes(pair)) return detourResponse(from, to);
      if (pair === "a>d") now += elapsed;
      return mapsResponse(from, to, 30_000);
    });

    const result = await calculate(points);
    expect(calls).toHaveLength(6);
    expect(orderOf(result)).toEqual(adopted ? ["s", "b", "a", "d"] : ["s", "a", "b", "d"]);
    expect(result.summary.totalDurationMilliseconds).toBe(adopted ? 90_000 : 360_000);
  });

  it("stops the remaining queue when the monotonic clock reaches the deadline before the timer fires", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let now = 10_000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const places = Array.from({ length: 5 }, (_, index) => point(index));
    const base = ["p0>p1", "p1>p2", "p2>p3", "p3>p4"];
    let started = 0;
    const { calls } = mockDirections(places, ({ pair, from, to }) => {
      if (base.includes(pair)) return detourResponse(from, to);
      started += 1;
      if (started === 3) now += 3_000;
      return mapsResponse(from, to, 30_000);
    });

    expect(orderOf(await calculate(places))).toEqual(places.map(({ id }) => id));
    expect(getCachedRoute).toHaveBeenCalledTimes(7);
    expect(calls).toHaveLength(7);
  });

  it("discards an earlier improvement if a second move reaches the original deadline", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let now = 50_000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const places = Array.from({ length: 15 }, (_, i) => point(i));
    const initial = places.slice(1).map((to, i) => `${places[i].id}>${to.id}`);
    let extra = 0;
    const { calls } = mockDirections(places, ({ pair, from, to }) => {
      if (initial.includes(pair)) return mapsResponse(from, to, ["p2>p3", "p10>p11"].includes(pair) ? 900_000 : 120_000);
      extra++;
      if (extra === 3) now += 2_000;
      if (extra === 4) now += 1_000;
      return mapsResponse(from, to);
    });
    const result = await calculate(places);
    expect(extra).toBe(4);
    expect(calls).toHaveLength(18);
    expect(orderOf(result)).toEqual(places.map(({ id }) => id));
    expect(result.summary.totalDurationMilliseconds).toBe(3_240_000);
    expect(recordDirectionsUsage).toHaveBeenLastCalledWith(expect.objectContaining({
      externalDirectionsRequests: 18, cacheHits: 0, failedRequests: 0,
    }));
  });

  it("prevents external calls after an overdue cache miss while the timeout callback is delayed", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let now = 5_000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    vi.mocked(getCachedRoute).mockImplementation(async (key) => {
      if (key === routeCacheKey(points[0], points[2])) now += 3_229;
      return undefined;
    });
    const { calls } = mockDirections(points, ({ from, to }) => detourResponse(from, to));

    expect(orderOf(await calculate(points))).toEqual(["s", "a", "b", "d"]);
    expect(getCachedRoute).toHaveBeenCalledWith(routeCacheKey(points[0], points[2]));
    expect(calls).toEqual(initialPairs);
    expect(recordDirectionsUsage).toHaveBeenLastCalledWith(expect.objectContaining({
      externalDirectionsRequests: 3, cacheHits: 0, failedRequests: 0,
    }));
  });

  it("aborts extra fetches at the deadline and never starts the remaining queue", async () => {
    vi.useFakeTimers();
    const places = Array.from({ length: 5 }, (_, index) => point(index));
    const base = ["p0>p1", "p1>p2", "p2>p3", "p3>p4"];
    const aborted: string[] = [];
    const starter = deferred();
    let started = 0;
    const { calls } = mockDirections(places, ({ pair, from, to, signal }) => {
      if (base.includes(pair)) return detourResponse(from, to);
      started += 1;
      if (started === 3) starter.resolve();
      return new Promise((_, reject) => signal.addEventListener("abort", () => {
        aborted.push(pair);
        reject(signal.reason);
      }, { once: true }));
    });
    const result = calculate(places);
    await starter.promise;
    await vi.advanceTimersByTimeAsync(3_000);

    expect(orderOf(await result)).toEqual(places.map(({ id }) => id));
    expect(calls).toHaveLength(7);
    expect(aborted).toEqual(calls.slice(4));
    expect(recordDirectionsUsage).toHaveBeenLastCalledWith(expect.objectContaining({ externalDirectionsRequests: 7, failedRequests: 0 }));
  });

  it("falls back when the cache stalls and prevents Directions calls from late cache misses", async () => {
    vi.useFakeTimers();
    const pendingCache = deferred();
    const starter = deferred();
    let reads = 0;
    vi.mocked(getCachedRoute).mockImplementation(async () => {
      reads += 1;
      if (reads <= initialPairs.length) return undefined;
      starter.resolve();
      await pendingCache.promise;
      return undefined;
    });
    const { calls } = mockDirections(points, ({ from, to }) => detourResponse(from, to));
    const result = calculate(points);
    await starter.promise;
    await vi.advanceTimersByTimeAsync(3_000);

    expect(orderOf(await result)).toEqual(["s", "a", "b", "d"]);
    pendingCache.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual(initialPairs);
    expect(recordDirectionsUsage).toHaveBeenLastCalledWith(expect.objectContaining({ externalDirectionsRequests: 3, cacheHits: 0, failedRequests: 0 }));
  });
});
