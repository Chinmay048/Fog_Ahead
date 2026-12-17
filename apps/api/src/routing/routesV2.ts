import {
  CalculateRoutesCommand,
  GeoRoutesClient,
  type CalculateRoutesCommandOutput,
} from "@aws-sdk/client-geo-routes";
import type { Place, Position } from "@fogahead/contracts";
import { haversineDistanceM, type NormalizedRoute } from "@fogahead/engine";
import { isAbortOrTimeoutError, RoutingAdapterError } from "./types.js";

export interface GeoRoutesClientLike {
  send(
    command: CalculateRoutesCommand,
    options?: { abortSignal?: AbortSignal }
  ): Promise<CalculateRoutesCommandOutput>;
}

export async function fetchRoutesV2(args: {
  origin: Place;
  destination: Place;
  region?: string;
  client?: GeoRoutesClientLike;
  timeoutMs?: number;
}): Promise<{ route: NormalizedRoute; raw: CalculateRoutesCommandOutput }> {
  const region =
    args.region ?? process.env.TARGET_AWS_REGION ?? process.env.AWS_REGION ?? "ap-south-1";
  const timeoutMs = args.timeoutMs ?? 10_000;
  const client: GeoRoutesClientLike = args.client ?? new GeoRoutesClient({ region });

  const command = new CalculateRoutesCommand({
    Origin: args.origin.position,
    Destination: args.destination.position,
    TravelMode: "Car",
    LegGeometryFormat: "Simple",
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response: CalculateRoutesCommandOutput;
  try {
    response = await client.send(command, { abortSignal: controller.signal });
  } catch (err) {
    if (isAbortOrTimeoutError(err)) {
      throw new RoutingAdapterError("UPSTREAM_TIMEOUT", "Amazon Location Routes v2 timed out.");
    }
    throw new RoutingAdapterError(
      "ROUTING_UNAVAILABLE",
      `Amazon Location Routes v2 failed: ${err instanceof Error ? err.message : String(err)}`
    );
  } finally {
    clearTimeout(timer);
  }

  const firstRoute = response.Routes?.[0];
  if (!firstRoute || !firstRoute.Legs || firstRoute.Legs.length === 0) {
    throw new RoutingAdapterError("ROUTING_UNAVAILABLE", "Routes v2 returned no route legs.");
  }

  const coordinates: Position[] = [];
  for (const leg of firstRoute.Legs) {
    const line = leg.Geometry?.LineString;
    if (!Array.isArray(line)) continue;
    for (const pt of line) {
      if (!Array.isArray(pt) || pt.length < 2) continue;
      const pos: Position = [pt[0], pt[1]];
      const prev = coordinates[coordinates.length - 1];
      if (!prev || prev[0] !== pos[0] || prev[1] !== pos[1]) {
        coordinates.push(pos);
      }
    }
  }

  if (coordinates.length < 2) {
    throw new RoutingAdapterError(
      "ROUTING_UNAVAILABLE",
      "Routes v2 returned fewer than 2 geometry coordinates."
    );
  }

  let haversineTotal = 0;
  for (let i = 1; i < coordinates.length; i++) {
    haversineTotal += haversineDistanceM(coordinates[i - 1], coordinates[i]);
  }
  if (haversineTotal <= 0) {
    throw new RoutingAdapterError("ROUTING_UNAVAILABLE", "Routes v2 returned a zero-length route.");
  }

  const distanceM = firstRoute.Summary?.Distance ?? null;
  const durationS = firstRoute.Summary?.Duration ?? 0;
  if (distanceM !== null && (!Number.isFinite(distanceM) || distanceM <= 0)) {
    throw new RoutingAdapterError("ROUTING_UNAVAILABLE", "Routes v2 returned non-positive distance.");
  }

  // Extract spans if VehicleLegDetails.Spans are present across legs
  const spans: { startM: number; endM: number; durationS: number }[] = [];
  let cursorM = 0;
  for (const leg of firstRoute.Legs) {
    const legSpans = leg.VehicleLegDetails?.Spans;
    if (!Array.isArray(legSpans) || legSpans.length === 0) {
      spans.length = 0;
      break;
    }
    for (const sp of legSpans) {
      const d = sp.Distance ?? 0;
      const dur = sp.Duration ?? 0;
      if (d > 0 || dur > 0) {
        spans.push({ startM: cursorM, endM: cursorM + d, durationS: dur });
        cursorM += d;
      }
    }
  }

  return {
    route: {
      routeId: `${args.origin.id}-to-${args.destination.id}`,
      source: "amazon-location-routes-v2",
      coordinates,
      totalDistanceM: distanceM,
      totalDurationS: durationS,
      ...(spans.length > 0 ? { spans } : {}),
    },
    raw: response,
  };
}
