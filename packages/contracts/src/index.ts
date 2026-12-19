export const SCHEMA_VERSION = "1.0" as const;

export type Position = [lon: number, lat: number];
export type IsoUtc = string;              // "2026-12-18T01:30:00Z"
export type DataMode = "live" | "recorded" | "synthetic";
export type RouteSource = "amazon-location-routes-v2" | "osrm" | "predefined";
export type EtaMethod = "routing-spans" | "distance-proportional";

export type VisibilityBand =
  | "lt200" | "m200_500" | "m500_1000" | "m1000_5000" | "ge5000";
export type SegmentBand = VisibilityBand | "unknown";
export type ForecastStatus =
  | "ok" | "null_value" | "out_of_window" | "stale" | "malformed" | "missing";

export type WarningCode =
  | "PARTIAL_COVERAGE" | "ETA_APPROXIMATED" | "FORECAST_STALE"
  | "ROUTE_PREDEFINED" | "SAMPLE_DATA" | "GRID_COARSER_THAN_SAMPLING"
  | "MODEL_RUN_TIME_UNAVAILABLE" | "COMPARISON_SUPPRESSED" | "DISTANCE_DISCREPANCY";

export type ErrorCode =
  | "INVALID_REQUEST" | "UNKNOWN_PLACE" | "DEPARTURE_OUT_OF_RANGE"
  | "ROUTING_UNAVAILABLE" | "FORECAST_UNAVAILABLE" | "UPSTREAM_TIMEOUT"
  | "RATE_LIMITED" | "SAMPLE_NOT_AVAILABLE" | "INTERNAL";

export interface PlacePoint {
  lat: number;
  lon: number;
  label: string;
}

export interface PlaceSuggestion {
  placeId: string;
  label: string;
  lat: number;
  lon: number;
}

export interface PlacesResponse {
  schemaVersion: "1.0";
  requestId: string;
  query: string;
  suggestions: PlaceSuggestion[];
}

export interface AnalyzeRequest {
  schemaVersion: "1.0";
  originId?: string;                   // curated place id (required unless originPoint provided)
  destinationId?: string;              // curated place id (required unless destinationPoint provided)
  originPoint?: PlacePoint;            // optional India-bounded custom origin
  destinationPoint?: PlacePoint;       // optional India-bounded custom destination
  departures: [IsoUtc, IsoUtc];        // exactly two, distinct
  dataMode?: DataMode;                 // default "live"; "recorded"/"synthetic" only when user opened sample
  options?: { sampleIntervalM?: number };  // bounded server-side
}

export interface Warning { code: WarningCode; message: string; }
export interface ApiError { code: ErrorCode; message: string; retryable: boolean; details?: Record<string, unknown>; }
export interface ErrorResponse { schemaVersion: "1.0"; requestId: string; error: ApiError; }

export interface Place { id: string; name: string; position: Position; }

export interface RouteSegment {
  id: string;                          // stable: `${routeId}-s${index.toString().padStart(3,"0")}`
  index: number;
  startM: number; endM: number; lengthM: number;
  midpoint: Position;
  geometry: { type: "LineString"; coordinates: Position[] };
}

export interface RouteInfo {
  routeId: string;                     // e.g. "delhi-agra-v1"
  source: RouteSource;
  sourceLabel: string;                 // "Amazon Location Service Routes (CalculateRoutes)" / attribution text
  calculatedAtUtc: IsoUtc | null;
  etaMethod: EtaMethod;
  totalDistanceM: number;
  totalDurationS: number;
  geometry: { type: "LineString"; coordinates: Position[] };
  segments: RouteSegment[];            // identical for both departures
  attribution: string;
}

export interface ForecastProvenance {
  mode: DataMode;
  provider: string;                    // "open-meteo" | "fixture"
  endpoint: string;                    // base URL actually used, no secrets
  model: string | null;
  variable: "visibility";
  unit: "m";
  fetchedAtUtc: IsoUtc;                // when our server fetched it
  modelRunTimeUtc: IsoUtc | null;      // ONLY if provider supplies it; never infer from fetch time
  validFromUtc: IsoUtc | null;
  validToUtc: IsoUtc | null;
  gridNote: string | null;             // e.g. "requested vs returned grid offsets up to X km"
  attribution: string;
  recordedProvenance?: { capturedAtUtc: IsoUtc; note: string }; // required when mode is "recorded"
}

export interface SegmentAssessment {
  segmentId: string;
  etaMidpointUtc: IsoUtc;
  status: ForecastStatus;
  band: SegmentBand;                   // "unknown" iff status !== "ok"
  visibilityM: number | null;          // null unless status === "ok"
  forecastValidUtc: IsoUtc | null;     // the matched hour
  matchOffsetMin: number | null;       // |eta - matched hour| in minutes
  gridPosition: Position | null;       // returned grid point, if provider supplies
}

export interface DepartureTotals {
  totalM: number;
  byBandM: Record<SegmentBand, number>;   // includes "unknown"; sums to totalM within toleranceM
  knownM: number;
  unknownM: number;
  coverage: number;                       // knownM / totalM, 0..1
  lowerVisibilityM: number;               // lt200 + m200_500 + m500_1000
  segmentsEvaluated: number;
}

export interface DepartureResult {
  departureUtc: IsoUtc;
  departureIstLabel: string;              // "Fri 18 Dec, 07:00 IST" (display aid)
  arrivalUtc: IsoUtc;
  assessments: SegmentAssessment[];       // one per route.segments, same order
  totals: DepartureTotals;
}

export type ComparisonVerdict =
  | "A_lower_forecast_exposure" | "B_lower_forecast_exposure"
  | "no_material_difference" | "suppressed_insufficient_coverage";

export interface Comparison {
  verdict: ComparisonVerdict;
  lowerVisibilityDeltaM: number;          // A minus B, signed
  coverageA: number; coverageB: number;
  reasons: string[];                      // human-readable
}

export interface AnalyzeResponse {
  schemaVersion: "1.0";
  requestId: string;
  dataMode: DataMode;
  origin: Place; destination: Place;
  route: RouteInfo;
  forecast: ForecastProvenance;
  config: { bandsM: Record<VisibilityBand, [number, number | null]>; sampleIntervalM: number; maxSamples: number; toleranceM: number; matchToleranceMin: number; staleAfterMin: number };
  departures: [DepartureResult, DepartureResult];
  comparison: Comparison;
  warnings: Warning[];
  limitations: string[];                  // fixed wording list, see 6.4
  timing: { totalMs: number; routingMs: number | null; forecastMs: number | null; engineMs: number };
}

export interface WindowsRequest {
  schemaVersion: "1.0";
  originId?: string;
  destinationId?: string;
  originPoint?: PlacePoint;
  destinationPoint?: PlacePoint;
  dateIst?: string;                       // "YYYY-MM-DD" in IST (+05:30)
  startUtc?: IsoUtc;                      // alternative to dateIst: explicit sweep start in UTC
  fromHourIst?: number;                   // default 3 (03:00 IST)
  toHourIst?: number;                     // default 12 (12:00 IST)
  stepMinutes?: number;                   // default 30, min 15
  options?: { sampleIntervalM?: number };
}

export interface WindowDepartureSummary {
  departureUtc: IsoUtc;
  departureIstLabel: string;
  arrivalUtc: IsoUtc;
  coverage: number;                       // knownM / totalM, 0..1
  byBandM: Record<SegmentBand, number>;
  lowerVisibilityM: number;               // lt200 + m200_500 + m500_1000 (< 1 km)
  reducedVisibilityM: number;             // lt200 + m200_500 + m500_1000 + m1000_5000 (< 5 km)
  reducedVisibilityLabel: string;         // "forecast reduced visibility, below 5 km"
}

export type WindowRecommendationStatus =
  | "recommended"
  | "no_material_difference"
  | "insufficient_coverage";

export interface WindowRecommendation {
  status: WindowRecommendationStatus;
  bestDepartureUtc: IsoUtc | null;
  bestDepartureIstLabel: string | null;
  reducedVisibilityLabel: string;
  bestReducedVisibilityM: number | null;
  worstReducedVisibilityM: number | null;
  materialThresholdM: number;
  reason: string;
}

export interface WindowsResponse {
  schemaVersion: "1.0";
  requestId: string;
  dataMode: "live";
  origin: Place;
  destination: Place;
  route: RouteInfo;
  forecast: ForecastProvenance;
  departures: WindowDepartureSummary[];
  recommendation: WindowRecommendation;
  warnings: Warning[];
  limitations: string[];
  timing: { totalMs: number; routingMs: number | null; forecastMs: number | null; engineMs: number };
}

export interface CreateAlertRequest {
  email: string;
  originId?: string;
  destinationId?: string;
  originPoint?: PlacePoint;
  destinationPoint?: PlacePoint;
  departureIso: IsoUtc;
  thresholdKm?: number;                   // default 20
}

export interface CreateAlertResponse {
  alertId: string;
  status: "pending_confirmation";
  expiresAt: IsoUtc;
}
