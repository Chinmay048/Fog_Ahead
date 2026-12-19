import {
  SCHEMA_VERSION,
  type AnalyzeRequest,
  type DataMode,
  type ErrorCode,
  type ErrorResponse,
  type Place,
} from "@fogahead/contracts";
import { getPlace, isValidCoordinate } from "./places.js";
import { isWithinIndiaBbox } from "./placeSearch.js";

const MAX_BODY_BYTES = 10 * 1024;
export const PAST_GRACE_MS = 3_600_000;
const ISO_UTC_Z_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

export function errorHttpStatus(code: ErrorCode): number {
  switch (code) {
    case "INVALID_REQUEST":
    case "UNKNOWN_PLACE":
    case "DEPARTURE_OUT_OF_RANGE":
      return 400;
    case "SAMPLE_NOT_AVAILABLE":
      return 404;
    case "RATE_LIMITED":
      return 429;
    case "ROUTING_UNAVAILABLE":
    case "FORECAST_UNAVAILABLE":
      return 502;
    case "UPSTREAM_TIMEOUT":
      return 504;
    case "INTERNAL":
    default:
      return 500;
  }
}

export function makeErrorResponse(
  requestId: string,
  code: ErrorCode,
  message: string,
  retryable = false,
  details?: Record<string, unknown>
): { ok: false; statusCode: number; body: ErrorResponse } {
  return {
    ok: false,
    statusCode: errorHttpStatus(code),
    body: {
      schemaVersion: SCHEMA_VERSION,
      requestId,
      error: {
        code,
        message,
        retryable,
        ...(details ? { details } : {}),
      },
    },
  };
}

export type ValidationResult =
  | { ok: true; value: AnalyzeRequest; origin: Place; destination: Place }
  | { ok: false; statusCode: number; body: ErrorResponse };

export function parseUtcZ(ts: unknown): number | null {
  if (typeof ts !== "string" || !ISO_UTC_Z_RE.test(ts)) {
    return null;
  }
  const ms = Date.parse(ts);
  return Number.isFinite(ms) ? ms : null;
}

export function resolveHorizonHours(maxHorizonH?: number): number {
  return maxHorizonH !== undefined && Number.isFinite(maxHorizonH) && maxHorizonH > 0
    ? maxHorizonH
    : 72;
}

export function parseJsonRequestEnvelope(
  rawBody: string | null | undefined,
  requestId: string
): { ok: true; obj: Record<string, unknown> } | { ok: false; statusCode: number; body: ErrorResponse } {
  if (typeof rawBody !== "string" || rawBody.trim().length === 0) {
    return makeErrorResponse(requestId, "INVALID_REQUEST", "Request body is required.");
  }

  if (Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES) {
    return makeErrorResponse(
      requestId,
      "INVALID_REQUEST",
      `Request body exceeds ${MAX_BODY_BYTES} bytes.`
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return makeErrorResponse(requestId, "INVALID_REQUEST", "Request body must be valid JSON.");
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return makeErrorResponse(requestId, "INVALID_REQUEST", "Request body must be a JSON object.");
  }

  const obj = parsed as Record<string, unknown>;
  if (obj.schemaVersion !== SCHEMA_VERSION) {
    return makeErrorResponse(
      requestId,
      "INVALID_REQUEST",
      `schemaVersion must be "${SCHEMA_VERSION}".`
    );
  }

  return { ok: true, obj };
}

function parsePlacePoint(
  raw: unknown,
  field: "originPoint" | "destinationPoint",
  requestId: string
): { ok: true; place: Place } | { ok: false; statusCode: number; body: ErrorResponse } {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return makeErrorResponse(requestId, "INVALID_REQUEST", `${field} must be an object with lat, lon, label.`);
  }
  const pt = raw as Record<string, unknown>;
  const lat = pt.lat;
  const lon = pt.lon;
  const label = typeof pt.label === "string" ? pt.label.trim() : "";
  if (typeof lat !== "number" || typeof lon !== "number" || !Number.isFinite(lat) || !Number.isFinite(lon)) {
    return makeErrorResponse(requestId, "INVALID_REQUEST", `${field}.lat and ${field}.lon must be finite numbers.`);
  }
  if (!isWithinIndiaBbox(lat, lon)) {
    return makeErrorResponse(
      requestId,
      "INVALID_REQUEST",
      `${field} coordinates must be within India (lat 6–38, lon 68–98).`
    );
  }
  if (label.length === 0 || label.length > 120) {
    return makeErrorResponse(requestId, "INVALID_REQUEST", `${field}.label must be 1–120 characters.`);
  }
  const position: [number, number] = [lon, lat];
  if (!isValidCoordinate(position)) {
    return makeErrorResponse(requestId, "INVALID_REQUEST", `${field} coordinates are invalid.`);
  }
  return {
    ok: true,
    place: {
      id: `pt:${lat.toFixed(4)},${lon.toFixed(4)}`,
      name: label,
      position,
    },
  };
}

export function validatePlaces(
  obj: Record<string, unknown>,
  requestId: string
): { ok: true; origin: Place; destination: Place } | { ok: false; statusCode: number; body: ErrorResponse } {
  let origin: Place;
  if (obj.originPoint !== undefined) {
    const res = parsePlacePoint(obj.originPoint, "originPoint", requestId);
    if (!res.ok) return res;
    origin = res.place;
  } else {
    if (typeof obj.originId !== "string" || obj.originId.length === 0) {
      return makeErrorResponse(requestId, "INVALID_REQUEST", "originId or originPoint is required.");
    }
    const found = getPlace(obj.originId);
    if (!found) {
      return makeErrorResponse(requestId, "UNKNOWN_PLACE", `Unknown originId: ${obj.originId}`);
    }
    origin = found;
  }

  let destination: Place;
  if (obj.destinationPoint !== undefined) {
    const res = parsePlacePoint(obj.destinationPoint, "destinationPoint", requestId);
    if (!res.ok) return res;
    destination = res.place;
  } else {
    if (typeof obj.destinationId !== "string" || obj.destinationId.length === 0) {
      return makeErrorResponse(
        requestId,
        "INVALID_REQUEST",
        "destinationId or destinationPoint is required."
      );
    }
    const found = getPlace(obj.destinationId);
    if (!found) {
      return makeErrorResponse(
        requestId,
        "UNKNOWN_PLACE",
        `Unknown destinationId: ${obj.destinationId}`
      );
    }
    destination = found;
  }

  if (origin.id === destination.id) {
    return makeErrorResponse(
      requestId,
      "INVALID_REQUEST",
      "Origin and destination must be different."
    );
  }
  if (!isValidCoordinate(origin.position) || !isValidCoordinate(destination.position)) {
    return makeErrorResponse(requestId, "INVALID_REQUEST", "Place coordinates are invalid.");
  }

  return { ok: true, origin, destination };
}

export function validateRequestOptions(
  obj: Record<string, unknown>,
  requestId: string
): { ok: true; options: AnalyzeRequest["options"] } | { ok: false; statusCode: number; body: ErrorResponse } {
  if (obj.options === undefined) {
    return { ok: true, options: undefined };
  }
  if (typeof obj.options !== "object" || obj.options === null || Array.isArray(obj.options)) {
    return makeErrorResponse(requestId, "INVALID_REQUEST", "options must be an object.");
  }
  const opts = obj.options as Record<string, unknown>;
  if (opts.sampleIntervalM !== undefined) {
    if (
      typeof opts.sampleIntervalM !== "number" ||
      !Number.isFinite(opts.sampleIntervalM) ||
      opts.sampleIntervalM <= 0
    ) {
      return makeErrorResponse(
        requestId,
        "INVALID_REQUEST",
        "options.sampleIntervalM must be a positive finite number."
      );
    }
    return { ok: true, options: { sampleIntervalM: opts.sampleIntervalM } };
  }
  return { ok: true, options: {} };
}

export function validateAnalyzeRequest(
  rawBody: string | null | undefined,
  deps: { requestId: string; nowUtc: string; maxHorizonH?: number }
): ValidationResult {
  const { requestId, nowUtc } = deps;
  const maxHorizonH = resolveHorizonHours(deps.maxHorizonH);

  const env = parseJsonRequestEnvelope(rawBody, requestId);
  if (!env.ok) return env;
  const { obj } = env;

  const placesRes = validatePlaces(obj, requestId);
  if (!placesRes.ok) return placesRes;
  const { origin, destination } = placesRes;

  if (!Array.isArray(obj.departures) || obj.departures.length !== 2) {
    return makeErrorResponse(
      requestId,
      "INVALID_REQUEST",
      "departures must be an array of exactly two UTC ISO timestamps."
    );
  }

  const dep0Ms = parseUtcZ(obj.departures[0]);
  const dep1Ms = parseUtcZ(obj.departures[1]);
  if (dep0Ms === null || dep1Ms === null) {
    return makeErrorResponse(
      requestId,
      "INVALID_REQUEST",
      "departures must be valid UTC ISO timestamps ending with Z."
    );
  }

  if (dep0Ms === dep1Ms) {
    return makeErrorResponse(
      requestId,
      "INVALID_REQUEST",
      "departures must be two distinct timestamps."
    );
  }

  const nowMs = Date.parse(nowUtc);
  const minMs = nowMs - PAST_GRACE_MS;
  const maxMs = nowMs + maxHorizonH * 3_600_000;
  if (dep0Ms < minMs || dep0Ms > maxMs || dep1Ms < minMs || dep1Ms > maxMs) {
    return makeErrorResponse(
      requestId,
      "DEPARTURE_OUT_OF_RANGE",
      `Departures must be within [-1h, +${maxHorizonH}h] of current time.`
    );
  }

  let dataMode: DataMode | undefined;
  if (obj.dataMode !== undefined) {
    if (obj.dataMode !== "live" && obj.dataMode !== "recorded" && obj.dataMode !== "synthetic") {
      return makeErrorResponse(
        requestId,
        "INVALID_REQUEST",
        'dataMode must be "live", "recorded", or "synthetic".'
      );
    }
    dataMode = obj.dataMode;
  }

  const optsRes = validateRequestOptions(obj, requestId);
  if (!optsRes.ok) return optsRes;
  const options = optsRes.options;

  return {
    ok: true,
    value: {
      schemaVersion: SCHEMA_VERSION,
      originId: origin.id,
      destinationId: destination.id,
      departures: [obj.departures[0] as string, obj.departures[1] as string],
      ...(dataMode ? { dataMode } : {}),
      ...(options ? { options } : {}),
    },
    origin,
    destination,
  };
}
