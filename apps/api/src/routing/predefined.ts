import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Position } from "@fogahead/contracts";
import { haversineDistanceM, type NormalizedRoute } from "@fogahead/engine";
import { RoutingAdapterError } from "./types.js";

interface PredefinedRouteFile {
  routeId?: string;
  coordinates?: Position[];
  totalDistanceM?: number | null;
  totalDurationS?: number;
  attribution?: string;
}

export function loadPredefinedRoute(args: {
  originId: string;
  destinationId: string;
  filePath?: string;
}): { route: NormalizedRoute; attribution: string } {
  const filePath =
    args.filePath ?? resolve(process.cwd(), "fixtures/raw/predefined-route.json");

  if (!existsSync(filePath)) {
    throw new RoutingAdapterError("ROUTING_UNAVAILABLE", "predefined route file missing", false);
  }

  let parsed: PredefinedRouteFile;
  try {
    parsed = JSON.parse(readFileSync(filePath, "utf8")) as PredefinedRouteFile;
  } catch {
    throw new RoutingAdapterError("ROUTING_UNAVAILABLE", "Predefined route file is invalid JSON.", false);
  }

  if (!Array.isArray(parsed.coordinates) || parsed.coordinates.length < 2) {
    throw new RoutingAdapterError(
      "ROUTING_UNAVAILABLE",
      "Predefined route file has fewer than 2 coordinates.",
      false
    );
  }

  let haversineTotal = 0;
  for (let i = 1; i < parsed.coordinates.length; i++) {
    haversineTotal += haversineDistanceM(parsed.coordinates[i - 1], parsed.coordinates[i]);
  }
  if (haversineTotal <= 0) {
    throw new RoutingAdapterError("ROUTING_UNAVAILABLE", "Predefined route has zero length.", false);
  }

  return {
    route: {
      routeId: parsed.routeId ?? `${args.originId}-to-${args.destinationId}`,
      source: "predefined",
      coordinates: parsed.coordinates,
      totalDistanceM: parsed.totalDistanceM ?? null,
      totalDurationS: parsed.totalDurationS ?? 0,
    },
    attribution:
      parsed.attribution ?? "Predefined route, sourced and attributed in docs/PROVIDERS.md",
  };
}
