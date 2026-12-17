import type {
  Comparison,
  DepartureResult,
  EtaMethod,
  IsoUtc,
  Position,
  RouteSegment,
  RouteSource,
  VisibilityBand,
  Warning
} from "@fogahead/contracts";

export interface EngineConfig {
  sampleIntervalM: number;        // default 10_000; clamp to [2_000, 25_000]
  maxSamples: number;             // default 60
  toleranceM: number;             // default 1
  matchToleranceMin: number;      // default 30
  staleAfterMin: number;          // default 360
  modelRunStaleAfterMin: number;  // default 1440
  bandsM: Record<VisibilityBand, [number, number | null]>;
  minCoverage: number;            // 0.8
  maxCoverageGap: number;         // 0.10
  minLowerDeltaM: number;         // 5_000
  minLowerDeltaFraction: number;  // 0.10
}

export interface NormalizedRoute {
  routeId: string;
  source: RouteSource;
  coordinates: Position[];                    // [lon,lat], >= 2 points
  totalDistanceM: number | null;              // if null, engine uses haversine sum
  totalDurationS: number;
  spans?: { startM: number; endM: number; durationS: number }[];  // from routing, if any
}

export interface PlanSamplesResult {
  segments: RouteSegment[];                   // ids, bounds, midpoints (stable, non-overlapping, cover whole route)
  etaMethod: EtaMethod;
  warnings: Warning[];
}

export function planSamples(_route: NormalizedRoute, _cfg: EngineConfig): PlanSamplesResult {
  throw new Error("NotImplemented");
}

export interface ForecastPoint {
  segmentId: string;
  requested: Position;
  grid: Position | null;
  series: { validUtc: IsoUtc; visibilityM: number | null | undefined }[];   // hourly; unusable values stay null/undefined
}

export interface ForecastTable {
  fetchedAtUtc: IsoUtc;
  modelRunTimeUtc: IsoUtc | null;
  points: ForecastPoint[];
}

export function evaluate(_args: {
  route: NormalizedRoute;
  plan: ReturnType<typeof planSamples>;
  departures: [IsoUtc, IsoUtc];
  forecast: ForecastTable;
  nowUtc: IsoUtc;                             // injected, so tests are deterministic
  cfg: EngineConfig;
}): { departures: [DepartureResult, DepartureResult]; comparison: Comparison; warnings: Warning[] } {
  throw new Error("NotImplemented");
}
