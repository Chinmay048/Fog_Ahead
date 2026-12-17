import type { Place, Position } from "@fogahead/contracts";
import { haversineDistanceM, type NormalizedRoute } from "@fogahead/engine";
import { isAbortOrTimeoutError, RoutingAdapterError } from "./types.js";

interface OsrmResponse {
  code?: string;
  routes?: Array<{
    distance?: number;
    duration?: number;
    geometry?: {
      type?: string;
      coordinates?: number[][];
    };
  }>;
}

export async function fetchOsrmRoute(args: {
  origin: Place;
  destination: Place;
  baseUrl?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}): Promise<{ route: NormalizedRoute; raw: OsrmResponse }> {
  const baseUrl = args.baseUrl ?? process.env.ROUTING_OSRM_URL;
  if (!baseUrl || baseUrl.trim().length === 0) {
    throw new RoutingAdapterError("ROUTING_UNAVAILABLE", "ROUTING_OSRM_URL is not configured.", false);
  }

  const fetchFn = args.fetchFn ?? fetch;
  const timeoutMs = args.timeoutMs ?? 10_000;
  const [lon1, lat1] = args.origin.position;
  const [lon2, lat2] = args.destination.position;
  const url = `${baseUrl.replace(/\/$/, "")}/route/v1/driving/${lon1},${lat1};${lon2},${lat2}?overview=full&geometries=geojson`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let resp: Response;
  try {
    resp = await fetchFn(url, { signal: controller.signal });
  } catch (err) {
    if (isAbortOrTimeoutError(err)) {
      throw new RoutingAdapterError("UPSTREAM_TIMEOUT", "OSRM routing request timed out.");
    }
    throw new RoutingAdapterError(
      "ROUTING_UNAVAILABLE",
      `OSRM request failed: ${err instanceof Error ? err.message : String(err)}`
    );
  } finally {
    clearTimeout(timer);
  }

  if (!resp.ok) {
    throw new RoutingAdapterError("ROUTING_UNAVAILABLE", `OSRM returned HTTP ${resp.status}.`);
  }

  let data: OsrmResponse;
  try {
    data = (await resp.json()) as OsrmResponse;
  } catch {
    throw new RoutingAdapterError("ROUTING_UNAVAILABLE", "OSRM returned malformed JSON.");
  }

  const r0 = data.routes?.[0];
  const rawCoords = r0?.geometry?.coordinates;
  if (!r0 || !Array.isArray(rawCoords) || rawCoords.length < 2) {
    throw new RoutingAdapterError(
      "ROUTING_UNAVAILABLE",
      "OSRM returned fewer than 2 geometry coordinates."
    );
  }

  const coordinates: Position[] = rawCoords
    .filter((pt) => Array.isArray(pt) && pt.length >= 2)
    .map((pt) => [pt[0], pt[1]] as Position);

  if (coordinates.length < 2) {
    throw new RoutingAdapterError("ROUTING_UNAVAILABLE", "OSRM returned invalid coordinates.");
  }

  let haversineTotal = 0;
  for (let i = 1; i < coordinates.length; i++) {
    haversineTotal += haversineDistanceM(coordinates[i - 1], coordinates[i]);
  }
  if (haversineTotal <= 0) {
    throw new RoutingAdapterError("ROUTING_UNAVAILABLE", "OSRM returned a zero-length route.");
  }

  const distanceM = typeof r0.distance === "number" && r0.distance > 0 ? r0.distance : null;
  const durationS = typeof r0.duration === "number" && r0.duration >= 0 ? r0.duration : 0;

  return {
    route: {
      routeId: `${args.origin.id}-to-${args.destination.id}`,
      source: "osrm",
      coordinates,
      totalDistanceM: distanceM,
      totalDurationS: durationS,
    },
    raw: data,
  };
}
