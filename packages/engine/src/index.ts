import type {
  Comparison,
  ComparisonVerdict,
  DepartureResult,
  DepartureTotals,
  EtaMethod,
  ForecastStatus,
  IsoUtc,
  Position,
  RouteSegment,
  RouteSource,
  SegmentAssessment,
  SegmentBand,
  VisibilityBand,
  Warning,
  WarningCode,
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

export const DEFAULT_ENGINE_CONFIG: EngineConfig = {
  sampleIntervalM: 10_000,
  maxSamples: 60,
  toleranceM: 1,
  matchToleranceMin: 30,
  staleAfterMin: 360,
  modelRunStaleAfterMin: 1440,
  bandsM: {
    lt200: [0, 200],
    m200_500: [200, 500],
    m500_1000: [500, 1000],
    m1000_5000: [1000, 5000],
    ge5000: [5000, null],
  },
  minCoverage: 0.8,
  maxCoverageGap: 0.1,
  minLowerDeltaM: 5_000,
  minLowerDeltaFraction: 0.1,
};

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
  totalDistanceM: number;
  haversineDistanceM: number;
  distanceDiscrepancyFraction: number;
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

export class EngineError extends Error {
  readonly code: "INVALID_REQUEST" | "INTERNAL";
  constructor(code: "INVALID_REQUEST" | "INTERNAL", message: string) {
    super(message);
    this.name = "EngineError";
    this.code = code;
  }
}

const EARTH_RADIUS_M = 6_371_000;
const IST_OFFSET_MS = 330 * 60_000;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineDistanceM(a: Position, b: Position): number {
  const [lon1, lat1] = a;
  const [lon2, lat2] = b;
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLon = Math.sin(dLon / 2);
  const h =
    sinDLat * sinDLat +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * sinDLon * sinDLon;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

function validatePosition(pos: unknown, index: number): asserts pos is Position {
  if (!Array.isArray(pos) || pos.length < 2) {
    throw new EngineError("INVALID_REQUEST", `Coordinate at index ${index} must be [lon, lat].`);
  }
  const [lon, lat] = pos;
  if (typeof lon !== "number" || typeof lat !== "number" || !Number.isFinite(lon) || !Number.isFinite(lat)) {
    throw new EngineError("INVALID_REQUEST", `Coordinate at index ${index} contains non-finite numbers.`);
  }
  if (lon < -180 || lon > 180 || lat < -90 || lat > 90) {
    throw new EngineError("INVALID_REQUEST", `Coordinate at index ${index} is out of range.`);
  }
  // Reject swapped-looking Indian coordinates: lon in [6, 38] and lat in [68, 98]
  if (lon >= 6 && lon <= 38 && lat >= 68 && lat <= 98) {
    throw new EngineError(
      "INVALID_REQUEST",
      `Coordinate at index ${index} appears swapped ([lat, lon] instead of [lon, lat]).`
    );
  }
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function interpolateAlongPolyline(
  coords: Position[],
  cumHav: number[],
  targetHavM: number
): { position: Position; segIdx: number } {
  const totalHav = cumHav[cumHav.length - 1];
  if (targetHavM <= 0) {
    return { position: [coords[0][0], coords[0][1]], segIdx: 0 };
  }
  if (targetHavM >= totalHav) {
    const last = coords[coords.length - 1];
    return { position: [last[0], last[1]], segIdx: coords.length - 2 };
  }
  for (let i = 0; i < cumHav.length - 1; i++) {
    const d0 = cumHav[i];
    const d1 = cumHav[i + 1];
    if (targetHavM >= d0 && targetHavM <= d1) {
      const span = d1 - d0;
      const t = span <= 0 ? 0 : (targetHavM - d0) / span;
      const lon = coords[i][0] + t * (coords[i + 1][0] - coords[i][0]);
      const lat = coords[i][1] + t * (coords[i + 1][1] - coords[i][1]);
      return { position: [lon, lat], segIdx: i };
    }
  }
  const last = coords[coords.length - 1];
  return { position: [last[0], last[1]], segIdx: coords.length - 2 };
}

function slicePolyline(
  coords: Position[],
  cumHav: number[],
  startHavM: number,
  endHavM: number
): Position[] {
  const start = interpolateAlongPolyline(coords, cumHav, startHavM);
  const end = interpolateAlongPolyline(coords, cumHav, endHavM);
  const result: Position[] = [start.position];
  for (let i = start.segIdx + 1; i <= end.segIdx; i++) {
    const pt: Position = [coords[i][0], coords[i][1]];
    const prev = result[result.length - 1];
    if (pt[0] !== prev[0] || pt[1] !== prev[1]) {
      result.push(pt);
    }
  }
  const prev = result[result.length - 1];
  if (end.position[0] !== prev[0] || end.position[1] !== prev[1] || result.length < 2) {
    result.push(end.position);
  }
  return result;
}

function spansCoverRoute(
  spans: { startM: number; endM: number; durationS: number }[] | undefined,
  totalDistanceM: number,
  toleranceM: number
): boolean {
  if (!spans || spans.length === 0) return false;
  if (Math.abs(spans[0].startM) > toleranceM) return false;
  let prevEnd = spans[0].startM;
  for (const s of spans) {
    if (!Number.isFinite(s.startM) || !Number.isFinite(s.endM) || !Number.isFinite(s.durationS)) {
      return false;
    }
    if (s.endM < s.startM || s.durationS < 0) return false;
    if (Math.abs(s.startM - prevEnd) > toleranceM) return false;
    prevEnd = s.endM;
  }
  return Math.abs(prevEnd - totalDistanceM) <= toleranceM;
}

export function planSamples(route: NormalizedRoute, cfg: EngineConfig): PlanSamplesResult {
  if (!Array.isArray(route.coordinates) || route.coordinates.length < 2) {
    throw new EngineError("INVALID_REQUEST", "Route must have at least 2 coordinates.");
  }
  for (let i = 0; i < route.coordinates.length; i++) {
    validatePosition(route.coordinates[i], i);
  }
  if (!Number.isFinite(route.totalDurationS) || route.totalDurationS < 0) {
    throw new EngineError("INVALID_REQUEST", "Route totalDurationS must be a non-negative finite number.");
  }

  const cumHav: number[] = [0];
  for (let i = 1; i < route.coordinates.length; i++) {
    const d = haversineDistanceM(route.coordinates[i - 1], route.coordinates[i]);
    cumHav.push(cumHav[i - 1] + d);
  }
  const haversineSum = cumHav[cumHav.length - 1];
  if (!Number.isFinite(haversineSum) || haversineSum <= 0) {
    throw new EngineError("INVALID_REQUEST", "Route has zero length.");
  }

  let totalDistanceM = haversineSum;
  let distanceDiscrepancyFraction = 0;
  if (route.totalDistanceM !== null) {
    if (!Number.isFinite(route.totalDistanceM) || route.totalDistanceM <= 0) {
      throw new EngineError("INVALID_REQUEST", "Route totalDistanceM must be positive when provided.");
    }
    distanceDiscrepancyFraction = Math.abs(route.totalDistanceM - haversineSum) / haversineSum;
    totalDistanceM = route.totalDistanceM;
  }

  const rawInterval = Number.isFinite(cfg.sampleIntervalM) ? cfg.sampleIntervalM : 10_000;
  const intervalM = clamp(rawInterval, 2_000, 25_000);
  const maxSamples = Math.max(1, Math.floor(cfg.maxSamples));
  const n = clamp(Math.ceil(totalDistanceM / intervalM), 1, maxSamples);
  const segLen = totalDistanceM / n;
  const scaleToHav = haversineSum / totalDistanceM;

  const segments: RouteSegment[] = [];
  for (let i = 0; i < n; i++) {
    const startM = i * segLen;
    const endM = i === n - 1 ? totalDistanceM : (i + 1) * segLen;
    const lengthM = endM - startM;
    const midpointM = (startM + endM) / 2;
    const mid = interpolateAlongPolyline(route.coordinates, cumHav, midpointM * scaleToHav);
    const geomCoords = slicePolyline(
      route.coordinates,
      cumHav,
      startM * scaleToHav,
      endM * scaleToHav
    );
    segments.push({
      id: `${route.routeId}-s${i.toString().padStart(3, "0")}`,
      index: i,
      startM,
      endM,
      lengthM,
      midpoint: mid.position,
      geometry: {
        type: "LineString",
        coordinates: geomCoords,
      },
    });
  }

  const warnings: Warning[] = [];
  const hasSpans = spansCoverRoute(route.spans, totalDistanceM, cfg.toleranceM);
  const etaMethod: EtaMethod = hasSpans ? "routing-spans" : "distance-proportional";
  if (!hasSpans) {
    warnings.push({
      code: "ETA_APPROXIMATED",
      message: "Arrival times are estimated from distance and total duration.",
    });
  }
  if (route.source === "predefined") {
    warnings.push({
      code: "ROUTE_PREDEFINED",
      message: "Using predefined route geometry.",
    });
  }
  if (distanceDiscrepancyFraction > (0.02 + 1e-12)) {
    warnings.push({
      code: "DISTANCE_DISCREPANCY",
      message: "Provider route distance differs from the Haversine distance by more than 2%; provider distance is retained.",
    });
  }

  return {
    segments,
    etaMethod,
    warnings,
    totalDistanceM,
    haversineDistanceM: haversineSum,
    distanceDiscrepancyFraction,
  };
}

function parseUtcMs(iso: string, label: string): number {
  if (typeof iso !== "string" || !iso.endsWith("Z")) {
    throw new EngineError("INVALID_REQUEST", `${label} must be a UTC ISO timestamp ending with Z.`);
  }
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) {
    throw new EngineError("INVALID_REQUEST", `${label} is not a valid timestamp.`);
  }
  return ms;
}

function toIsoUtc(ms: number): IsoUtc {
  return new Date(ms).toISOString().replace(".000Z", "Z");
}

export function formatIstLabel(utcMs: number): string {
  const ist = new Date(utcMs + IST_OFFSET_MS);
  const dayName = WEEKDAYS[ist.getUTCDay()];
  const day = String(ist.getUTCDate()).padStart(2, "0");
  const month = MONTHS[ist.getUTCMonth()];
  const hh = String(ist.getUTCHours()).padStart(2, "0");
  const mm = String(ist.getUTCMinutes()).padStart(2, "0");
  return `${dayName} ${day} ${month}, ${hh}:${mm} IST`;
}

function etaOffsetSeconds(
  midpointM: number,
  totalDistanceM: number,
  totalDurationS: number,
  etaMethod: EtaMethod,
  spans: NormalizedRoute["spans"]
): number {
  if (etaMethod === "routing-spans" && spans && spans.length > 0) {
    let accS = 0;
    for (const span of spans) {
      if (midpointM >= span.endM) {
        accS += span.durationS;
      } else if (midpointM > span.startM) {
        const spanLen = span.endM - span.startM;
        const frac = spanLen > 0 ? (midpointM - span.startM) / spanLen : 0;
        accS += span.durationS * frac;
        break;
      } else {
        break;
      }
    }
    return accS;
  }
  return totalDistanceM > 0 ? totalDurationS * (midpointM / totalDistanceM) : 0;
}

export function classifyVisibility(
  visibilityM: number,
  bandsM: Record<VisibilityBand, [number, number | null]>
): VisibilityBand {
  const order: VisibilityBand[] = ["lt200", "m200_500", "m500_1000", "m1000_5000", "ge5000"];
  for (const band of order) {
    const [low, high] = bandsM[band];
    if (visibilityM >= low && (high === null || visibilityM < high)) {
      return band;
    }
  }
  return "ge5000";
}

function evaluateDeparture(args: {
  departureUtc: IsoUtc;
  route: NormalizedRoute;
  plan: PlanSamplesResult;
  pointBySegment: Map<string, ForecastPoint>;
  isStale: boolean;
  cfg: EngineConfig;
}): DepartureResult {
  const { departureUtc, route, plan, pointBySegment, isStale, cfg } = args;
  const depMs = parseUtcMs(departureUtc, "departureUtc");
  const arrivalUtc = toIsoUtc(depMs + route.totalDurationS * 1000);
  const departureIstLabel = formatIstLabel(depMs);

  const byBandM: Record<SegmentBand, number> = {
    lt200: 0,
    m200_500: 0,
    m500_1000: 0,
    m1000_5000: 0,
    ge5000: 0,
    unknown: 0,
  };

  const assessments: SegmentAssessment[] = [];

  for (const seg of plan.segments) {
    const midpointM = (seg.startM + seg.endM) / 2;
    const offsetS = etaOffsetSeconds(
      midpointM,
      plan.totalDistanceM,
      route.totalDurationS,
      plan.etaMethod,
      route.spans
    );
    const etaMs = depMs + offsetS * 1000;
    const etaMidpointUtc = toIsoUtc(etaMs);

    const point = pointBySegment.get(seg.id);
    if (!point) {
      assessments.push({
        segmentId: seg.id,
        etaMidpointUtc,
        status: "missing",
        band: "unknown",
        visibilityM: null,
        forecastValidUtc: null,
        matchOffsetMin: null,
        gridPosition: null,
      });
      byBandM.unknown += seg.lengthM;
      continue;
    }

    const gridPosition: Position | null = point.grid ? [point.grid[0], point.grid[1]] : null;

    if (!point.series || point.series.length === 0) {
      assessments.push({
        segmentId: seg.id,
        etaMidpointUtc,
        status: "out_of_window",
        band: "unknown",
        visibilityM: null,
        forecastValidUtc: null,
        matchOffsetMin: null,
        gridPosition,
      });
      byBandM.unknown += seg.lengthM;
      continue;
    }

    let bestIdx = -1;
    let bestDiffMs = Infinity;
    let bestValidMs = Infinity;

    for (let i = 0; i < point.series.length; i++) {
      const validMs = parseUtcMs(point.series[i].validUtc, "forecast validUtc");
      const diffMs = Math.abs(etaMs - validMs);
      if (diffMs < bestDiffMs || (diffMs === bestDiffMs && validMs < bestValidMs)) {
        bestDiffMs = diffMs;
        bestValidMs = validMs;
        bestIdx = i;
      }
    }

    const matchOffsetMin = Math.round((bestDiffMs / 60_000) * 1000) / 1000;
    if (bestIdx === -1 || bestDiffMs / 60_000 > cfg.matchToleranceMin) {
      assessments.push({
        segmentId: seg.id,
        etaMidpointUtc,
        status: "out_of_window",
        band: "unknown",
        visibilityM: null,
        forecastValidUtc: null,
        matchOffsetMin: null,
        gridPosition,
      });
      byBandM.unknown += seg.lengthM;
      continue;
    }

    const matched = point.series[bestIdx];
    let status: ForecastStatus;
    let band: SegmentBand = "unknown";
    let visibilityM: number | null = null;

    if (isStale) {
      status = "stale";
    } else if (matched.visibilityM === null || matched.visibilityM === undefined) {
      status = "null_value";
    } else if (
      typeof matched.visibilityM !== "number" ||
      !Number.isFinite(matched.visibilityM) ||
      matched.visibilityM < 0
    ) {
      status = "malformed";
    } else {
      status = "ok";
      visibilityM = matched.visibilityM;
      band = classifyVisibility(visibilityM, cfg.bandsM);
    }

    assessments.push({
      segmentId: seg.id,
      etaMidpointUtc,
      status,
      band,
      visibilityM,
      forecastValidUtc: matched.validUtc,
      matchOffsetMin,
      gridPosition,
    });
    byBandM[band] += seg.lengthM;
  }

  const bandSum =
    byBandM.lt200 +
    byBandM.m200_500 +
    byBandM.m500_1000 +
    byBandM.m1000_5000 +
    byBandM.ge5000 +
    byBandM.unknown;

  if (Math.abs(bandSum - plan.totalDistanceM) > cfg.toleranceM) {
    throw new EngineError(
      "INTERNAL",
      `Distance conservation violated: bands sum ${bandSum} != total ${plan.totalDistanceM}`
    );
  }

  const knownM = plan.totalDistanceM - byBandM.unknown;
  const totals: DepartureTotals = {
    totalM: plan.totalDistanceM,
    byBandM,
    knownM,
    unknownM: byBandM.unknown,
    coverage: plan.totalDistanceM > 0 ? knownM / plan.totalDistanceM : 0,
    lowerVisibilityM: byBandM.lt200 + byBandM.m200_500 + byBandM.m500_1000,
    segmentsEvaluated: assessments.length,
  };

  return {
    departureUtc,
    departureIstLabel,
    arrivalUtc,
    assessments,
    totals,
  };
}

export function evaluate(args: {
  route: NormalizedRoute;
  plan: ReturnType<typeof planSamples>;
  departures: [IsoUtc, IsoUtc];
  forecast: ForecastTable;
  nowUtc: IsoUtc;                             // injected, so tests are deterministic
  cfg: EngineConfig;
}): { departures: [DepartureResult, DepartureResult]; comparison: Comparison; warnings: Warning[] } {
  const { route, plan, departures, forecast, nowUtc, cfg } = args;
  const nowMs = parseUtcMs(nowUtc, "nowUtc");
  const fetchedMs = parseUtcMs(forecast.fetchedAtUtc, "fetchedAtUtc");
  const fetchAgeMin = (nowMs - fetchedMs) / 60_000;
  const isFetchStale = fetchAgeMin > cfg.staleAfterMin;

  let isModelStale = false;
  if (forecast.modelRunTimeUtc !== null) {
    const runMs = parseUtcMs(forecast.modelRunTimeUtc, "modelRunTimeUtc");
    isModelStale = (nowMs - runMs) / 60_000 > cfg.modelRunStaleAfterMin;
  }
  const isStale = isFetchStale || isModelStale;

  const pointBySegment = new Map<string, ForecastPoint>();
  const distinctGridCells = new Set<string>();
  for (const pt of forecast.points) {
    if (pointBySegment.has(pt.segmentId)) {
      throw new EngineError(
        "INVALID_REQUEST",
        `Duplicate forecast point for segmentId "${pt.segmentId}".`
      );
    }
    pointBySegment.set(pt.segmentId, pt);
    if (pt.grid) {
      distinctGridCells.add(`${pt.grid[0].toFixed(5)},${pt.grid[1].toFixed(5)}`);
    }
  }

  const depA = evaluateDeparture({
    departureUtc: departures[0],
    route,
    plan,
    pointBySegment,
    isStale,
    cfg,
  });
  const depB = evaluateDeparture({
    departureUtc: departures[1],
    route,
    plan,
    pointBySegment,
    isStale,
    cfg,
  });

  const coverageA = depA.totals.coverage;
  const coverageB = depB.totals.coverage;
  const lowerVisibilityDeltaM = depA.totals.lowerVisibilityM - depB.totals.lowerVisibilityM;
  const coverageGap = Math.abs(coverageA - coverageB);
  const materialThresholdM = Math.max(
    cfg.minLowerDeltaM,
    cfg.minLowerDeltaFraction * plan.totalDistanceM
  );

  let verdict: ComparisonVerdict;
  const reasons: string[] = [];

  if (
    coverageA < cfg.minCoverage ||
    coverageB < cfg.minCoverage ||
    coverageGap > cfg.maxCoverageGap
  ) {
    verdict = "suppressed_insufficient_coverage";
    if (coverageA < cfg.minCoverage) {
      reasons.push(
        `Departure A known coverage ${(coverageA * 100).toFixed(1)}% is below the ${(cfg.minCoverage * 100).toFixed(0)}% threshold.`
      );
    }
    if (coverageB < cfg.minCoverage) {
      reasons.push(
        `Departure B known coverage ${(coverageB * 100).toFixed(1)}% is below the ${(cfg.minCoverage * 100).toFixed(0)}% threshold.`
      );
    }
    if (coverageGap > cfg.maxCoverageGap) {
      reasons.push(
        `Coverage gap ${(coverageGap * 100).toFixed(1)} percentage points exceeds the ${(cfg.maxCoverageGap * 100).toFixed(0)} point limit.`
      );
    }
  } else if (Math.abs(lowerVisibilityDeltaM) < materialThresholdM) {
    verdict = "no_material_difference";
    reasons.push(
      `Difference in lower-visibility distance (${(Math.abs(lowerVisibilityDeltaM) / 1000).toFixed(1)} km) is below the ${(materialThresholdM / 1000).toFixed(1)} km materiality threshold.`
    );
  } else if (lowerVisibilityDeltaM > 0) {
    verdict = "B_lower_forecast_exposure";
    reasons.push(
      `Departure B has ${(lowerVisibilityDeltaM / 1000).toFixed(1)} km less forecast distance below 1000 m than Departure A.`
    );
  } else {
    verdict = "A_lower_forecast_exposure";
    reasons.push(
      `Departure A has ${(Math.abs(lowerVisibilityDeltaM) / 1000).toFixed(1)} km less forecast distance below 1000 m than Departure B.`
    );
  }

  const warningMap = new Map<WarningCode, Warning>();
  for (const w of plan.warnings) {
    warningMap.set(w.code, w);
  }
  if (depA.totals.unknownM > 0 || depB.totals.unknownM > 0) {
    warningMap.set("PARTIAL_COVERAGE", {
      code: "PARTIAL_COVERAGE",
      message: "One or more segments have no usable forecast visibility.",
    });
  }
  if (isStale) {
    warningMap.set("FORECAST_STALE", {
      code: "FORECAST_STALE",
      message: "Forecast data exceeded the staleness threshold.",
    });
  }
  if (distinctGridCells.size > 0 && distinctGridCells.size < plan.segments.length) {
    warningMap.set("GRID_COARSER_THAN_SAMPLING", {
      code: "GRID_COARSER_THAN_SAMPLING",
      message: "Forecast model grid cells are fewer than route segments.",
    });
  }
  if (forecast.modelRunTimeUtc === null) {
    warningMap.set("MODEL_RUN_TIME_UNAVAILABLE", {
      code: "MODEL_RUN_TIME_UNAVAILABLE",
      message: "Forecast model run time was not supplied by the provider.",
    });
  }
  if (verdict === "suppressed_insufficient_coverage") {
    warningMap.set("COMPARISON_SUPPRESSED", {
      code: "COMPARISON_SUPPRESSED",
      message: "Comparison suppressed due to insufficient coverage or coverage gap.",
    });
  }

  return {
    departures: [depA, depB],
    comparison: {
      verdict,
      lowerVisibilityDeltaM,
      coverageA,
      coverageB,
      reasons,
    },
    warnings: Array.from(warningMap.values()),
  };
}
