import { NextRequest, NextResponse } from "next/server";
import { apiError, AppError } from "@/lib/errors";
import { optimizeSchema } from "@/lib/validation/route.schema";
import { optimizeHaversineRoute } from "@/features/route-optimization/algorithms/haversine-heuristic";
import { refineRoadTimeRoute } from "@/features/route-optimization/algorithms/road-time-refinement";
import { drivingRoute, type DirectionsRequestSource } from "@/lib/naver-maps/directions";
import { recordDirectionsUsage } from "@/lib/admin/repository";
import { getSessionUser } from "@/lib/member/api";
import type { Place, RouteSegment } from "@/features/route-optimization/types/route.types";

export async function POST(request: NextRequest) {
  let directionsExternalRequests = 0;
  let directionsCacheHits = 0;
  let debugNodeCount = 0;
  let calculationStarted = false;
  let calculationFailed = false;
  let userId: string | null = null;
  try {
    const input = optimizeSchema.parse(await request.json());
    userId = (await getSessionUser().catch(() => null))?.id ?? null;
    calculationStarted = true;
    const calculationStartedAt = Date.now();
    const start: Place = { ...input.start, type: "START" };
    const waypoints: Place[] = input.waypoints.map((place) => ({ ...place, type: "WAYPOINT" }));
    const destination: Place | null = input.destination ? { ...input.destination, type: "DESTINATION" } : null;
    const nodes = [start, ...waypoints, ...(destination ? [destination] : [])];
    debugNodeCount = nodes.length;
    const countRequest = (source: DirectionsRequestSource) => {
      if (source === "external") directionsExternalRequests += 1;
      else directionsCacheHits += 1;
    };
    const optimized = optimizeHaversineRoute({ start, waypoints, destination, returnToStart: input.returnToStart, fixedVisitOrders: input.fixedVisitOrders });
    const byId = new Map(nodes.map((place) => [place.id, place]));
    const initialPlaces = optimized.orderedPlaceIds.map((id) => {
      const place = byId.get(id);
      if (!place) throw new AppError("장소 정보를 찾을 수 없습니다.", 422, "INVALID_ROUTE");
      return place;
    });
    const initialSegments: RouteSegment[] = [];
    for (let i = 1; i < initialPlaces.length; i += 1) {
      const from = initialPlaces[i - 1];
      const to = initialPlaces[i];
      if (from.id !== to.id) initialSegments.push(await drivingRoute(from, to, countRequest));
    }
    const { orderedPlaces, segments } = await refineRoadTimeRoute({
      orderedPlaces: initialPlaces,
      segments: initialSegments,
    }, input.fixedVisitOrders, (from, to, signal, checkDeadline) => drivingRoute(from, to, countRequest, {
      signal, checkDeadline, requireShareable: true,
    }));
    const visitPlaces = orderedPlaces.slice(1, -1);
    const totalStayDurationMinutes = visitPlaces.reduce((sum, place) => sum + (place.stayDurationMinutes ?? 0), 0);
    return NextResponse.json({
      orderedPlaces, segments,
      summary: {
        totalDistanceMeters: segments.reduce((sum, segment) => sum + segment.distanceMeters, 0),
        totalDurationMilliseconds: segments.reduce((sum, segment) => sum + segment.durationMilliseconds, 0),
        totalTollFare: segments.reduce((sum, segment) => sum + (segment.tollFare ?? 0), 0),
        totalStayDurationMinutes,
        calculatedAt: new Date().toISOString(),
        calculationDurationMilliseconds: Date.now() - calculationStartedAt,
        optimizationMethod: "HAVERSINE_SINGLE",
      },
      path: segments.flatMap((segment, index) => index === 0 ? segment.path : segment.path.slice(1)),
    });
  } catch (error) {
    calculationFailed = calculationStarted;
    return apiError(error);
  }
  finally {
    if (calculationStarted) {
      try {
        await recordDirectionsUsage({
          userId,
          routeCalculations: 1,
          externalDirectionsRequests: directionsExternalRequests,
          cacheHits: directionsCacheHits,
          failedRequests: calculationFailed ? 1 : 0,
        });
      } catch (error) {
        console.error("[RouteFit] Directions usage could not be recorded", error);
      }
    }
    console.info("[RouteFit] Directions API requests", {
      strategy: "haversine-road-time",
      nodeCount: debugNodeCount,
      requests: directionsExternalRequests,
      cacheHits: directionsCacheHits,
    });
  }
}
