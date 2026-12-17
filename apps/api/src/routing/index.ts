import type { IsoUtc, Place, Warning } from "@fogahead/contracts";
import { fetchOsrmRoute } from "./osrm.js";
import { loadPredefinedRoute } from "./predefined.js";
import { fetchRoutesV2, type GeoRoutesClientLike } from "./routesV2.js";
import { RoutingAdapterError, type RoutingResult } from "./types.js";

export interface ResolveRouteDeps {
  region?: string;
  routesV2Client?: GeoRoutesClientLike;
  osrmBaseUrl?: string;
  fetchFn?: typeof fetch;
  predefinedPath?: string;
  nowUtc?: IsoUtc;
  timeoutMs?: number;
}

export async function resolveRoute(
  origin: Place,
  destination: Place,
  deps: ResolveRouteDeps = {}
): Promise<RoutingResult> {
  const errors: string[] = [];
  let sawTimeout = false;

  // 1. Amazon Location Routes v2
  try {
    const res = await fetchRoutesV2({
      origin,
      destination,
      region: deps.region,
      client: deps.routesV2Client,
      timeoutMs: deps.timeoutMs,
    });
    return {
      ok: true,
      route: res.route,
      sourceLabel: "Amazon Location Service Routes (CalculateRoutes)",
      attribution: "Amazon Location Service",
      calculatedAtUtc: deps.nowUtc ?? null,
      warnings: [],
      raw: res.raw,
    };
  } catch (err) {
    if (err instanceof RoutingAdapterError && err.code === "UPSTREAM_TIMEOUT") {
      sawTimeout = true;
    }
    errors.push(`routes-v2: ${err instanceof Error ? err.message : String(err)}`);
  }

  // 2. OSRM (only if ROUTING_OSRM_URL is configured)
  const osrmUrl = deps.osrmBaseUrl ?? process.env.ROUTING_OSRM_URL;
  if (osrmUrl && osrmUrl.trim().length > 0) {
    try {
      const res = await fetchOsrmRoute({
        origin,
        destination,
        baseUrl: osrmUrl,
        fetchFn: deps.fetchFn,
        timeoutMs: deps.timeoutMs,
      });
      return {
        ok: true,
        route: res.route,
        sourceLabel: "OSRM driving route",
        attribution: "OpenStreetMap contributors / OSRM",
        calculatedAtUtc: deps.nowUtc ?? null,
        warnings: [],
        raw: res.raw,
      };
    } catch (err) {
      if (err instanceof RoutingAdapterError && err.code === "UPSTREAM_TIMEOUT") {
        sawTimeout = true;
      }
      errors.push(`osrm: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // 3. Predefined route file
  try {
    const res = loadPredefinedRoute({
      originId: origin.id,
      destinationId: destination.id,
      filePath: deps.predefinedPath,
    });
    const warnings: Warning[] = [
      {
        code: "ROUTE_PREDEFINED",
        message: "Using predefined route geometry.",
      },
    ];
    return {
      ok: true,
      route: res.route,
      sourceLabel: "Predefined route, sourced and attributed in docs/PROVIDERS.md",
      attribution: res.attribution,
      calculatedAtUtc: null,
      warnings,
    };
  } catch (err) {
    errors.push(`predefined: ${err instanceof Error ? err.message : String(err)}`);
  }

  return {
    ok: false,
    code: sawTimeout ? "UPSTREAM_TIMEOUT" : "ROUTING_UNAVAILABLE",
    message: errors.join("; "),
    retryable: true,
  };
}
