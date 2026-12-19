import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  SCHEMA_VERSION,
  type AnalyzeResponse,
  type DataMode,
  type ErrorCode,
  type ErrorResponse,
  type Place,
  type PlacesResponse,
  type RouteSource,
  type Warning,
  type WarningCode,
  type WindowsResponse,
} from "@fogahead/contracts";
import {
  DEFAULT_ENGINE_CONFIG,
  EngineError,
  evaluate,
  planSamples,
  type EngineConfig,
} from "@fogahead/engine";
import { resolveRoute, type ResolveRouteDeps } from "./routing/index.js";
import type { RoutingResult } from "./routing/types.js";
import { errorHttpStatus, makeErrorResponse, validateAnalyzeRequest } from "./validate.js";
import { fetchOpenMeteoForecast, type WeatherResult } from "./weather/openMeteo.js";
import {
  createWeatherCache,
  type CacheStatus,
  type WeatherCacheClient,
} from "./weatherCache.js";
import { searchIndiaPlaces, validatePlacesQuery } from "./placeSearch.js";
import { buildWindowsSummary, validateWindowsRequest } from "./windows.js";
import {
  createFogAlert,
  DuplicateAlertError,
  validateCreateAlertRequest,
  type CreateFogAlertDeps,
} from "./alerts.js";

export const FIXED_LIMITATIONS: string[] = [
  "Forecast visibility is model output, not observed road visibility.",
  "Model grid is coarser than the road; values are area estimates.",
  "Estimated arrival times are approximate.",
  "Unknown means no usable forecast, not safe.",
];

export interface HttpApiV2Event {
  rawPath?: string;
  path?: string;
  rawQueryString?: string;
  queryStringParameters?: Record<string, string | undefined>;
  body?: string | null;
  isBase64Encoded?: boolean;
  requestContext?: {
    requestId?: string;
    http?: {
      method?: string;
      path?: string;
    };
  };
  httpMethod?: string;
}

export interface HttpApiV2Result {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

export interface HandlerDeps {
  nowUtc?: () => string;
  nowMs?: () => number;
  maxHorizonH?: number;
  resolveRouteFn?: (
    origin: Parameters<typeof resolveRoute>[0],
    destination: Parameters<typeof resolveRoute>[1],
    deps?: ResolveRouteDeps
  ) => Promise<RoutingResult>;
  fetchWeatherFn?: typeof fetchOpenMeteoForecast;
  weatherCache?: WeatherCacheClient | null;
  searchPlacesFn?: typeof searchIndiaPlaces;
  createFogAlertDeps?: CreateFogAlertDeps;
  loadFixtureFn?: (mode: "synthetic" | "recorded") => AnalyzeResponse | null;
  logFn?: (line: string) => void;
}

function defaultLoadFixture(mode: "synthetic" | "recorded"): AnalyzeResponse | null {
  const filename = mode === "synthetic" ? "analyze.mock.json" : "analyze.recorded.json";
  const candidates = [
    resolve(process.cwd(), "fixtures", filename),
    resolve(process.cwd(), "../../fixtures", filename),
  ];
  for (const p of candidates) {
    if (existsSync(p)) {
      return JSON.parse(readFileSync(p, "utf8")) as AnalyzeResponse;
    }
  }
  return null;
}

function jsonResponse(statusCode: number, payload: unknown): HttpApiV2Result {
  return {
    statusCode,
    headers: {
      "content-type": "application/json; charset=utf-8",
    },
    body: JSON.stringify(payload),
  };
}

function buildErrorBody(
  requestId: string,
  code: ErrorCode,
  message: string,
  retryable = false
): ErrorResponse {
  return {
    schemaVersion: SCHEMA_VERSION,
    requestId,
    error: { code, message, retryable },
  };
}

const MAX_ROUTE_DISTANCE_M = 600_000;

function buildEngineConfig(sampleIntervalM?: number): EngineConfig {
  return {
    ...DEFAULT_ENGINE_CONFIG,
    ...(sampleIntervalM !== undefined
      ? {
          sampleIntervalM: Math.max(2_000, Math.min(25_000, sampleIntervalM)),
        }
      : {}),
  };
}

export function createHandler(deps: HandlerDeps = {}) {
  const nowUtcFn = deps.nowUtc ?? (() => new Date().toISOString().replace(".000Z", "Z"));
  const nowMsFn = deps.nowMs ?? (() => Date.now());
  const resolveRouteFn = deps.resolveRouteFn ?? resolveRoute;
  const fetchWeatherFn = deps.fetchWeatherFn ?? fetchOpenMeteoForecast;
  const envCacheTable = process.env.WEATHER_CACHE_TABLE?.trim();
  const weatherCache =
    deps.weatherCache !== undefined
      ? deps.weatherCache
      : envCacheTable
        ? createWeatherCache({ tableName: envCacheTable })
        : null;
  const loadFixtureFn = deps.loadFixtureFn ?? defaultLoadFixture;
  const searchPlacesFn = deps.searchPlacesFn ?? searchIndiaPlaces;
  const logFn = deps.logFn ?? ((line: string) => console.log(line));

  async function resolvePlanAndWeather(args: {
    requestId: string;
    origin: Place;
    destination: Place;
    nowUtc: string;
    cfg: EngineConfig;
  }) {
    const { requestId, origin, destination, nowUtc, cfg } = args;
    const routeStart = nowMsFn();
    const routeRes = await resolveRouteFn(origin, destination, { nowUtc });
    const routingMs = Math.max(0, nowMsFn() - routeStart);

    if (!routeRes.ok) {
      return {
        ok: false as const,
        errRes: makeErrorResponse(
          requestId,
          routeRes.code,
          routeRes.message,
          routeRes.retryable,
          routeRes.details
        ),
        routeSource: null as RouteSource | null,
      };
    }

    const routeSource = routeRes.route.source;
    if (
      routeRes.route.totalDistanceM !== null &&
      routeRes.route.totalDistanceM > MAX_ROUTE_DISTANCE_M
    ) {
      const routeKm = Math.round(routeRes.route.totalDistanceM / 1000);
      return {
        ok: false as const,
        errRes: makeErrorResponse(
          requestId,
          "INVALID_REQUEST",
          `Route distance (${routeKm} km) exceeds the 600 km limit.`
        ),
        routeSource,
      };
    }

    const planStart = nowMsFn();
    const plan = planSamples(routeRes.route, cfg);
    const planMs = Math.max(0, nowMsFn() - planStart);

    const weatherStart = nowMsFn();
    let weatherRes: WeatherResult;
    let cache: CacheStatus = "bypass";
    if (weatherCache) {
      const cached = await weatherCache.getWithCache({
        segments: plan.segments,
        nowUtc,
        fetchFresh: () => fetchWeatherFn({ segments: plan.segments, nowUtc }),
      });
      weatherRes = cached.result;
      cache = cached.cache;
    } else {
      weatherRes = await fetchWeatherFn({
        segments: plan.segments,
        nowUtc,
      });
    }
    const forecastMs = Math.max(0, nowMsFn() - weatherStart);

    if (!weatherRes.ok) {
      return {
        ok: false as const,
        errRes: makeErrorResponse(
          requestId,
          weatherRes.code,
          weatherRes.message,
          weatherRes.retryable
        ),
        routeSource,
        cache,
      };
    }

    return {
      ok: true as const,
      routeRes,
      plan,
      weatherRes,
      cache,
      routingMs,
      planMs,
      forecastMs,
    };
  }

  return async function handleEvent(event: unknown): Promise<HttpApiV2Result> {
    const startMs = nowMsFn();
    const ev = (event && typeof event === "object" ? event : {}) as HttpApiV2Event;
    const reqIdRaw = ev.requestContext?.requestId;
    const requestId = typeof reqIdRaw === "string" && reqIdRaw.length > 0 ? reqIdRaw : randomUUID();
    const methodRaw = ev.requestContext?.http?.method ?? ev.httpMethod ?? "";
    const method = typeof methodRaw === "string" ? methodRaw.toUpperCase() : "";
    const rawPathRaw = ev.rawPath ?? ev.requestContext?.http?.path ?? ev.path ?? "";
    const rawPath = typeof rawPathRaw === "string" ? rawPathRaw : "";

    let dataMode: DataMode | null = null;
    let routeSource: RouteSource | null = null;
    let cacheStatus: CacheStatus = "bypass";
    let statusCode = 500;
    let errorCode: ErrorCode | null = null;

    try {
      if (rawPath === "/v1/health") {
        if (method !== "GET") {
          statusCode = 405;
          errorCode = "INVALID_REQUEST";
          return jsonResponse(
            405,
            buildErrorBody(requestId, "INVALID_REQUEST", `Method ${method || "UNKNOWN"} not allowed on /v1/health.`)
          );
        }
        statusCode = 200;
        return jsonResponse(200, { status: "ok", schemaVersion: SCHEMA_VERSION });
      }

      if (rawPath === "/v1/places") {
        if (method !== "GET") {
          statusCode = 405;
          errorCode = "INVALID_REQUEST";
          return jsonResponse(
            405,
            buildErrorBody(requestId, "INVALID_REQUEST", `Method ${method || "UNKNOWN"} not allowed on /v1/places.`)
          );
        }
        const rawQ =
          ev.queryStringParameters?.q ??
          (ev.rawQueryString ? new URLSearchParams(ev.rawQueryString).get("q") : null);
        const qCheck = validatePlacesQuery(rawQ);
        if (!qCheck.ok) {
          statusCode = 400;
          errorCode = "INVALID_REQUEST";
          return jsonResponse(400, buildErrorBody(requestId, "INVALID_REQUEST", qCheck.message));
        }
        const suggestions = await searchPlacesFn(qCheck.query);
        const payload: PlacesResponse = {
          schemaVersion: SCHEMA_VERSION,
          requestId,
          query: qCheck.query,
          suggestions,
        };
        statusCode = 200;
        return jsonResponse(200, payload);
      }

      if (rawPath === "/v1/alerts") {
        if (method !== "POST") {
          statusCode = 405;
          errorCode = "INVALID_REQUEST";
          return jsonResponse(
            405,
            buildErrorBody(requestId, "INVALID_REQUEST", `Method ${method || "UNKNOWN"} not allowed on /v1/alerts.`)
          );
        }
        let alertRawBody: unknown = null;
        try {
          const text =
            typeof ev.body === "string"
              ? ev.isBase64Encoded
                ? Buffer.from(ev.body, "base64").toString("utf8")
                : ev.body
              : "";
          alertRawBody = text ? JSON.parse(text) : null;
        } catch {
          statusCode = 400;
          errorCode = "INVALID_REQUEST";
          return jsonResponse(400, buildErrorBody(requestId, "INVALID_REQUEST", "Invalid JSON body."));
        }
        const validated = validateCreateAlertRequest(alertRawBody, nowMsFn());
        if (!validated.ok) {
          statusCode = errorHttpStatus(validated.code);
          errorCode = validated.code;
          return jsonResponse(statusCode, buildErrorBody(requestId, validated.code, validated.message));
        }
        try {
          const created = await createFogAlert(validated.value, {
            nowMs: nowMsFn(),
            ...deps.createFogAlertDeps,
          });
          statusCode = 201;
          return jsonResponse(201, created);
        } catch (err) {
          if (err instanceof DuplicateAlertError) {
            statusCode = 400;
            errorCode = "INVALID_REQUEST";
            return jsonResponse(400, buildErrorBody(requestId, "INVALID_REQUEST", err.message));
          }
          throw err;
        }
      }

      if (rawPath !== "/v1/analyze" && rawPath !== "/v1/windows") {
        statusCode = 404;
        errorCode = "INVALID_REQUEST";
        return jsonResponse(
          404,
          buildErrorBody(requestId, "INVALID_REQUEST", `Unknown path: ${rawPath || "/"}`)
        );
      }

      if (method !== "POST") {
        statusCode = 405;
        errorCode = "INVALID_REQUEST";
        return jsonResponse(
          405,
          buildErrorBody(requestId, "INVALID_REQUEST", `Method ${method || "UNKNOWN"} not allowed on ${rawPath}.`)
        );
      }

      let rawBody: string | null = null;
      if (typeof ev.body === "string") {
        rawBody = ev.isBase64Encoded
          ? Buffer.from(ev.body, "base64").toString("utf8")
          : ev.body;
      }

      const nowUtc = nowUtcFn();
      const envHorizon = process.env.MAX_HORIZON_H ? Number(process.env.MAX_HORIZON_H) : undefined;
      const maxHorizonH = deps.maxHorizonH ?? envHorizon;

      if (rawPath === "/v1/windows") {
        const winValidation = validateWindowsRequest(rawBody, {
          requestId,
          nowUtc,
          maxHorizonH,
        });
        if (!winValidation.ok) {
          statusCode = winValidation.statusCode;
          errorCode = winValidation.body.error.code;
          return jsonResponse(statusCode, winValidation.body);
        }

        dataMode = "live";
        const cfg = buildEngineConfig(winValidation.value.options?.sampleIntervalM);
        const fetched = await resolvePlanAndWeather({
          requestId,
          origin: winValidation.origin,
          destination: winValidation.destination,
          nowUtc,
          cfg,
        });

        if (!fetched.ok) {
          routeSource = fetched.routeSource;
          cacheStatus = fetched.cache ?? "bypass";
          statusCode = fetched.errRes.statusCode;
          errorCode = fetched.errRes.body.error.code;
          return jsonResponse(statusCode, fetched.errRes.body);
        }

        const { routeRes, plan, weatherRes, cache, routingMs, planMs, forecastMs } = fetched;
        routeSource = routeRes.route.source;
        cacheStatus = cache;

        const evalStart = nowMsFn();
        const summary = buildWindowsSummary({
          route: routeRes.route,
          plan,
          departures: winValidation.departures,
          forecast: weatherRes.table,
          nowUtc,
          cfg,
        });
        const engineMs = planMs + Math.max(0, nowMsFn() - evalStart);

        const warningMap = new Map<WarningCode, Warning>();
        for (const w of [...routeRes.warnings, ...weatherRes.warnings, ...summary.warnings]) {
          warningMap.set(w.code, w);
        }

        const response: WindowsResponse = {
          schemaVersion: SCHEMA_VERSION,
          requestId,
          dataMode: "live",
          origin: winValidation.origin,
          destination: winValidation.destination,
          route: {
            routeId: routeRes.route.routeId,
            source: routeRes.route.source,
            sourceLabel: routeRes.sourceLabel,
            calculatedAtUtc: routeRes.calculatedAtUtc,
            etaMethod: plan.etaMethod,
            totalDistanceM: plan.totalDistanceM,
            totalDurationS: routeRes.route.totalDurationS,
            geometry: {
              type: "LineString",
              coordinates: routeRes.route.coordinates,
            },
            segments: plan.segments,
            attribution: routeRes.attribution,
          },
          forecast: weatherRes.provenance,
          departures: summary.departures,
          recommendation: summary.recommendation,
          warnings: Array.from(warningMap.values()),
          limitations: FIXED_LIMITATIONS,
          timing: {
            totalMs: Math.max(0, nowMsFn() - startMs),
            routingMs,
            forecastMs,
            engineMs,
          },
        };

        statusCode = 200;
        return jsonResponse(200, response);
      }

      const validation = validateAnalyzeRequest(rawBody, {
        requestId,
        nowUtc,
        maxHorizonH,
      });

      if (!validation.ok) {
        statusCode = validation.statusCode;
        errorCode = validation.body.error.code;
        return jsonResponse(statusCode, validation.body);
      }

      const req = validation.value;
      dataMode = req.dataMode ?? "live";

      if (dataMode === "synthetic" || dataMode === "recorded") {
        const fixture = loadFixtureFn(dataMode);
        if (!fixture) {
          const errRes = makeErrorResponse(
            requestId,
            "SAMPLE_NOT_AVAILABLE",
            `Sample fixture for mode "${dataMode}" is not available.`
          );
          statusCode = errRes.statusCode;
          errorCode = errRes.body.error.code;
          return jsonResponse(statusCode, errRes.body);
        }
        routeSource = fixture.route.source;
        statusCode = 200;
        const warnings = fixture.warnings.some((w) => w.code === "SAMPLE_DATA")
          ? fixture.warnings
          : [
              { code: "SAMPLE_DATA" as const, message: "Sample data, not a live forecast." },
              ...fixture.warnings,
            ];
        return jsonResponse(200, {
          ...fixture,
          requestId,
          dataMode,
          warnings,
          limitations: FIXED_LIMITATIONS,
        });
      }

      // Live mode
      const cfg = buildEngineConfig(req.options?.sampleIntervalM);
      const fetched = await resolvePlanAndWeather({
        requestId,
        origin: validation.origin,
        destination: validation.destination,
        nowUtc,
        cfg,
      });

      if (!fetched.ok) {
        routeSource = fetched.routeSource;
        cacheStatus = fetched.cache ?? "bypass";
        statusCode = fetched.errRes.statusCode;
        errorCode = fetched.errRes.body.error.code;
        return jsonResponse(statusCode, fetched.errRes.body);
      }

      const { routeRes, plan, weatherRes, cache, routingMs, planMs, forecastMs } = fetched;
      routeSource = routeRes.route.source;
      cacheStatus = cache;

      const evalStart = nowMsFn();
      const evaluated = evaluate({
        route: routeRes.route,
        plan,
        departures: req.departures,
        forecast: weatherRes.table,
        nowUtc,
        cfg,
      });
      const engineMs = planMs + Math.max(0, nowMsFn() - evalStart);

      const warningMap = new Map<WarningCode, Warning>();
      for (const w of [...routeRes.warnings, ...weatherRes.warnings, ...evaluated.warnings]) {
        warningMap.set(w.code, w);
      }

      const totalMs = Math.max(0, nowMsFn() - startMs);
      const response: AnalyzeResponse = {
        schemaVersion: SCHEMA_VERSION,
        requestId,
        dataMode: "live",
        origin: validation.origin,
        destination: validation.destination,
        route: {
          routeId: routeRes.route.routeId,
          source: routeRes.route.source,
          sourceLabel: routeRes.sourceLabel,
          calculatedAtUtc: routeRes.calculatedAtUtc,
          etaMethod: plan.etaMethod,
          totalDistanceM: plan.totalDistanceM,
          totalDurationS: routeRes.route.totalDurationS,
          geometry: {
            type: "LineString",
            coordinates: routeRes.route.coordinates,
          },
          segments: plan.segments,
          attribution: routeRes.attribution,
        },
        forecast: weatherRes.provenance,
        config: {
          bandsM: cfg.bandsM,
          sampleIntervalM: cfg.sampleIntervalM,
          maxSamples: cfg.maxSamples,
          toleranceM: cfg.toleranceM,
          matchToleranceMin: cfg.matchToleranceMin,
          staleAfterMin: cfg.staleAfterMin,
        },
        departures: evaluated.departures,
        comparison: evaluated.comparison,
        warnings: Array.from(warningMap.values()),
        limitations: FIXED_LIMITATIONS,
        timing: {
          totalMs,
          routingMs,
          forecastMs,
          engineMs,
        },
      };

      statusCode = 200;
      return jsonResponse(200, response);
    } catch (err) {
      if (err instanceof EngineError) {
        statusCode = errorHttpStatus(err.code);
        errorCode = err.code;
        return jsonResponse(statusCode, buildErrorBody(requestId, err.code, err.message, false));
      }
      statusCode = 500;
      errorCode = "INTERNAL";
      return jsonResponse(
        500,
        buildErrorBody(
          requestId,
          "INTERNAL",
          err instanceof Error ? err.message : "Unexpected internal error.",
          false
        )
      );
    } finally {
      const durationMs = Math.max(0, nowMsFn() - startMs);
      logFn(
        JSON.stringify({
          requestId,
          dataMode,
          routeSource,
          cache: cacheStatus,
          status: statusCode,
          durationMs,
          errorCode,
        })
      );
    }
  };
}

export const handler = createHandler();
