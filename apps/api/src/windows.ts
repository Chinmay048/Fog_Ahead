import type {
  DepartureResult,
  ErrorResponse,
  IsoUtc,
  Place,
  SegmentBand,
  Warning,
  WarningCode,
  WindowDepartureSummary,
  WindowRecommendation,
  WindowsRequest,
} from "@fogahead/contracts";
import {
  DEFAULT_ENGINE_CONFIG,
  evaluate,
  type EngineConfig,
  type ForecastTable,
  type NormalizedRoute,
  type PlanSamplesResult,
} from "@fogahead/engine";
import {
  PAST_GRACE_MS,
  makeErrorResponse,
  parseJsonRequestEnvelope,
  parseUtcZ,
  resolveHorizonHours,
  validatePlaces,
  validateRequestOptions,
} from "./validate.js";

export const REDUCED_VISIBILITY_LABEL = "forecast reduced visibility, below 5 km";
export const MAX_WINDOWS_DEPARTURES = 24;
export const MIN_STEP_MINUTES = 15;

const IST_OFFSET_MS = 330 * 60_000;
const DATE_IST_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export type WindowsValidationResult =
  | {
      ok: true;
      value: WindowsRequest;
      origin: Place;
      destination: Place;
      departures: IsoUtc[];
    }
  | { ok: false; statusCode: number; body: ErrorResponse };

function formatUtcIso(ms: number): IsoUtc {
  return new Date(ms).toISOString().replace(".000Z", "Z");
}

function parseDateIstMidnightUtcMs(dateIst: unknown): number | null {
  if (typeof dateIst !== "string") return null;
  const m = DATE_IST_RE.exec(dateIst);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const utcMidnight = Date.UTC(year, month - 1, day);
  const check = new Date(utcMidnight);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return utcMidnight - IST_OFFSET_MS;
}

export function validateWindowsRequest(
  rawBody: string | null | undefined,
  deps: { requestId: string; nowUtc: string; maxHorizonH?: number }
): WindowsValidationResult {
  const { requestId, nowUtc } = deps;
  const maxHorizonH = resolveHorizonHours(deps.maxHorizonH);

  const env = parseJsonRequestEnvelope(rawBody, requestId);
  if (!env.ok) return env;
  const { obj } = env;

  const placesRes = validatePlaces(obj, requestId);
  if (!placesRes.ok) return placesRes;
  const { origin, destination } = placesRes;

  const hasDateIst = obj.dateIst !== undefined;
  const hasStartUtc = obj.startUtc !== undefined;
  if (!hasDateIst && !hasStartUtc) {
    return makeErrorResponse(
      requestId,
      "INVALID_REQUEST",
      "Either dateIst (YYYY-MM-DD) or startUtc (UTC ISO timestamp) is required."
    );
  }
  if (hasDateIst && hasStartUtc) {
    return makeErrorResponse(
      requestId,
      "INVALID_REQUEST",
      "Provide either dateIst or startUtc, not both."
    );
  }

  const fromHourIst = obj.fromHourIst === undefined ? 3 : obj.fromHourIst;
  const toHourIst = obj.toHourIst === undefined ? 12 : obj.toHourIst;
  if (
    typeof fromHourIst !== "number" ||
    !Number.isInteger(fromHourIst) ||
    fromHourIst < 0 ||
    fromHourIst > 23
  ) {
    return makeErrorResponse(
      requestId,
      "INVALID_REQUEST",
      "fromHourIst must be an integer between 0 and 23."
    );
  }
  if (
    typeof toHourIst !== "number" ||
    !Number.isInteger(toHourIst) ||
    toHourIst <= fromHourIst ||
    toHourIst > 24
  ) {
    return makeErrorResponse(
      requestId,
      "INVALID_REQUEST",
      "toHourIst must be an integer greater than fromHourIst and at most 24."
    );
  }

  const stepMinutes = obj.stepMinutes === undefined ? 30 : obj.stepMinutes;
  if (
    typeof stepMinutes !== "number" ||
    !Number.isInteger(stepMinutes) ||
    stepMinutes < MIN_STEP_MINUTES
  ) {
    return makeErrorResponse(
      requestId,
      "INVALID_REQUEST",
      `stepMinutes must be an integer of at least ${MIN_STEP_MINUTES}.`
    );
  }

  let sweepStartMs: number;
  let sweepEndMs: number;
  if (hasDateIst) {
    const istDayStartUtcMs = parseDateIstMidnightUtcMs(obj.dateIst);
    if (istDayStartUtcMs === null) {
      return makeErrorResponse(
        requestId,
        "INVALID_REQUEST",
        "dateIst must be a valid YYYY-MM-DD calendar date."
      );
    }
    sweepStartMs = istDayStartUtcMs + fromHourIst * 3_600_000;
    sweepEndMs = istDayStartUtcMs + toHourIst * 3_600_000;
  } else {
    const parsedStart = parseUtcZ(obj.startUtc);
    if (parsedStart === null) {
      return makeErrorResponse(
        requestId,
        "INVALID_REQUEST",
        "startUtc must be a valid UTC ISO timestamp ending with Z."
      );
    }
    sweepStartMs = parsedStart;
    sweepEndMs = parsedStart + (toHourIst - fromHourIst) * 3_600_000;
  }

  const stepMs = stepMinutes * 60_000;
  const count = Math.floor((sweepEndMs - sweepStartMs) / stepMs) + 1;
  if (count > MAX_WINDOWS_DEPARTURES) {
    return makeErrorResponse(
      requestId,
      "INVALID_REQUEST",
      `Sweep generates ${count} departures, exceeding the maximum of ${MAX_WINDOWS_DEPARTURES}.`
    );
  }

  const nowMs = Date.parse(nowUtc);
  const minMs = nowMs - PAST_GRACE_MS;
  const maxMs = nowMs + maxHorizonH * 3_600_000;
  const departures: IsoUtc[] = [];
  for (let i = 0; i < count; i += 1) {
    const ms = sweepStartMs + i * stepMs;
    if (ms < minMs || ms > maxMs) {
      return makeErrorResponse(
        requestId,
        "DEPARTURE_OUT_OF_RANGE",
        `All sweep departures must be within [-1h, +${maxHorizonH}h] of current time.`
      );
    }
    departures.push(formatUtcIso(ms));
  }

  const optsRes = validateRequestOptions(obj, requestId);
  if (!optsRes.ok) return optsRes;

  return {
    ok: true,
    value: {
      schemaVersion: "1.0",
      originId: origin.id,
      destinationId: destination.id,
      ...(hasDateIst ? { dateIst: obj.dateIst as string } : { startUtc: obj.startUtc as string }),
      fromHourIst,
      toHourIst,
      stepMinutes,
      ...(optsRes.options ? { options: optsRes.options } : {}),
    },
    origin,
    destination,
    departures,
  };
}

export function computeReducedVisibilityM(byBandM: Record<SegmentBand, number>): number {
  return byBandM.lt200 + byBandM.m200_500 + byBandM.m500_1000 + byBandM.m1000_5000;
}

function toSummary(dep: DepartureResult): WindowDepartureSummary {
  return {
    departureUtc: dep.departureUtc,
    departureIstLabel: dep.departureIstLabel,
    arrivalUtc: dep.arrivalUtc,
    coverage: dep.totals.coverage,
    byBandM: dep.totals.byBandM,
    lowerVisibilityM: dep.totals.lowerVisibilityM,
    reducedVisibilityM: computeReducedVisibilityM(dep.totals.byBandM),
    reducedVisibilityLabel: REDUCED_VISIBILITY_LABEL,
  };
}

export function buildWindowsSummary(args: {
  route: NormalizedRoute;
  plan: PlanSamplesResult;
  departures: IsoUtc[];
  forecast: ForecastTable;
  nowUtc: IsoUtc;
  cfg: EngineConfig;
}): {
  departures: WindowDepartureSummary[];
  recommendation: WindowRecommendation;
  warnings: Warning[];
} {
  const { route, plan, departures, forecast, nowUtc, cfg } = args;
  const summaries: WindowDepartureSummary[] = [];
  const warningMap = new Map<WarningCode, Warning>();

  for (let i = 0; i < departures.length; i += 2) {
    const depA = departures[i];
    const depB = i + 1 < departures.length ? departures[i + 1] : depA;
    const evaluated = evaluate({
      route,
      plan,
      departures: [depA, depB],
      forecast,
      nowUtc,
      cfg,
    });
    for (const w of evaluated.warnings) {
      if (w.code !== "COMPARISON_SUPPRESSED") {
        warningMap.set(w.code, w);
      }
    }
    summaries.push(toSummary(evaluated.departures[0]));
    if (i + 1 < departures.length) {
      summaries.push(toSummary(evaluated.departures[1]));
    }
  }

  const materialThresholdM = Math.max(
    cfg.minLowerDeltaM,
    cfg.minLowerDeltaFraction * plan.totalDistanceM
  );
  const eligible = summaries.filter((s) => s.coverage >= cfg.minCoverage);

  if (eligible.length === 0) {
    return {
      departures: summaries,
      recommendation: {
        status: "insufficient_coverage",
        bestDepartureUtc: null,
        bestDepartureIstLabel: null,
        reducedVisibilityLabel: REDUCED_VISIBILITY_LABEL,
        bestReducedVisibilityM: null,
        worstReducedVisibilityM: null,
        materialThresholdM,
        reason: `No departure meets the ${(cfg.minCoverage * 100).toFixed(0)}% forecast coverage threshold.`,
      },
      warnings: Array.from(warningMap.values()),
    };
  }

  let best = eligible[0];
  let worstReducedVisibilityM = eligible[0].reducedVisibilityM;

  for (const item of eligible) {
    if (item.reducedVisibilityM > worstReducedVisibilityM) {
      worstReducedVisibilityM = item.reducedVisibilityM;
    }
    if (
      item.reducedVisibilityM < best.reducedVisibilityM ||
      (item.reducedVisibilityM === best.reducedVisibilityM &&
        item.lowerVisibilityM < best.lowerVisibilityM)
    ) {
      best = item;
    }
  }

  const spreadM = worstReducedVisibilityM - best.reducedVisibilityM;
  const bestKm = (best.reducedVisibilityM / 1000).toFixed(1);
  const worstKm = (worstReducedVisibilityM / 1000).toFixed(1);
  const threshKm = (materialThresholdM / 1000).toFixed(1);

  const recommendation: WindowRecommendation =
    spreadM < materialThresholdM
      ? {
          status: "no_material_difference",
          bestDepartureUtc: best.departureUtc,
          bestDepartureIstLabel: best.departureIstLabel,
          reducedVisibilityLabel: REDUCED_VISIBILITY_LABEL,
          bestReducedVisibilityM: best.reducedVisibilityM,
          worstReducedVisibilityM,
          materialThresholdM,
          reason: `All eligible departures have similar ${REDUCED_VISIBILITY_LABEL} (${bestKm} km to ${worstKm} km, below the ${threshKm} km threshold).`,
        }
      : {
          status: "recommended",
          bestDepartureUtc: best.departureUtc,
          bestDepartureIstLabel: best.departureIstLabel,
          reducedVisibilityLabel: REDUCED_VISIBILITY_LABEL,
          bestReducedVisibilityM: best.reducedVisibilityM,
          worstReducedVisibilityM,
          materialThresholdM,
          reason: `${best.departureIstLabel} has the lowest ${REDUCED_VISIBILITY_LABEL} (${bestKm} km vs ${worstKm} km worst).`,
        };

  return {
    departures: summaries,
    recommendation,
    warnings: Array.from(warningMap.values()),
  };
}
