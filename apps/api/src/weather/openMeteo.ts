import type {
  ForecastProvenance,
  IsoUtc,
  Position,
  RouteSegment,
  Warning,
} from "@fogahead/contracts";
import { haversineDistanceM, type ForecastPoint, type ForecastTable } from "@fogahead/engine";

const DEFAULT_BASE_URL = "https://api.open-meteo.com/v1/forecast";
const DEFAULT_TIMEOUT_MS = 8_000;
const DEFAULT_CHUNK_SIZE = 50;

interface OpenMeteoLocationPayload {
  latitude?: number;
  longitude?: number;
  location_id?: number;
  hourly?: {
    time?: unknown;
    visibility?: unknown;
  };
}

export type WeatherResult =
  | {
      ok: true;
      table: ForecastTable;
      provenance: ForecastProvenance;
      warnings: Warning[];
      raw: unknown[];
    }
  | {
      ok: false;
      code: "FORECAST_UNAVAILABLE" | "UPSTREAM_TIMEOUT" | "RATE_LIMITED";
      message: string;
      retryable: boolean;
    };

function toIsoUtcFromUnix(sec: number): IsoUtc {
  return new Date(sec * 1000).toISOString().replace(".000Z", "Z");
}

function isAbortError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return (
    err.name === "AbortError" ||
    err.name === "TimeoutError" ||
    err.message.toLowerCase().includes("timeout") ||
    err.message.toLowerCase().includes("aborted")
  );
}

async function fetchWithRetry(
  url: string,
  fetchFn: typeof fetch,
  timeoutMs: number
): Promise<{ ok: true; json: unknown } | { ok: false; code: "FORECAST_UNAVAILABLE" | "UPSTREAM_TIMEOUT" | "RATE_LIMITED"; message: string; retryable: boolean }> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetchFn(url, { signal: controller.signal });
      clearTimeout(timer);

      if (resp.status === 429) {
        return {
          ok: false,
          code: "RATE_LIMITED",
          message: "Open-Meteo rate limit exceeded (HTTP 429).",
          retryable: true,
        };
      }
      if (resp.status >= 500 && resp.status < 600) {
        if (attempt === 0) continue;
        return {
          ok: false,
          code: "FORECAST_UNAVAILABLE",
          message: `Open-Meteo returned HTTP ${resp.status}.`,
          retryable: true,
        };
      }
      if (!resp.ok) {
        return {
          ok: false,
          code: "FORECAST_UNAVAILABLE",
          message: `Open-Meteo returned HTTP ${resp.status}.`,
          retryable: false,
        };
      }

      try {
        const json = (await resp.json()) as unknown;
        return { ok: true, json };
      } catch {
        return {
          ok: false,
          code: "FORECAST_UNAVAILABLE",
          message: "Open-Meteo returned malformed JSON.",
          retryable: true,
        };
      }
    } catch (err) {
      clearTimeout(timer);
      if (attempt === 0) continue;
      if (isAbortError(err)) {
        return {
          ok: false,
          code: "UPSTREAM_TIMEOUT",
          message: "Open-Meteo request timed out.",
          retryable: true,
        };
      }
      return {
        ok: false,
        code: "FORECAST_UNAVAILABLE",
        message: `Open-Meteo network error: ${err instanceof Error ? err.message : String(err)}`,
        retryable: true,
      };
    }
  }
  return {
    ok: false,
    code: "FORECAST_UNAVAILABLE",
    message: "Open-Meteo request failed.",
    retryable: true,
  };
}

export async function fetchOpenMeteoForecast(args: {
  segments: RouteSegment[];
  nowUtc: IsoUtc;
  forecastDays?: number;
  model?: string | null;
  baseUrl?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  chunkSize?: number;
}): Promise<WeatherResult> {
  if (args.segments.length === 0) {
    return {
      ok: false,
      code: "FORECAST_UNAVAILABLE",
      message: "No route segments provided for weather lookup.",
      retryable: false,
    };
  }

  const baseUrl = args.baseUrl ?? DEFAULT_BASE_URL;
  const fetchFn = args.fetchFn ?? fetch;
  const timeoutMs = args.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const chunkSize = Math.max(1, args.chunkSize ?? DEFAULT_CHUNK_SIZE);
  const forecastDays = args.forecastDays ?? 4;
  const envModel = args.model === undefined ? process.env.WEATHER_MODEL : args.model;
  const model = envModel && envModel.trim().length > 0 ? envModel.trim() : null;

  const points: ForecastPoint[] = [];
  const rawChunks: unknown[] = [];
  let minValidMs = Infinity;
  let maxValidMs = -Infinity;
  let nonNullCount = 0;
  let maxGridOffsetKm = 0;
  const distinctGridCells = new Set<string>();

  for (let start = 0; start < args.segments.length; start += chunkSize) {
    const chunk = args.segments.slice(start, start + chunkSize);
    const lats = chunk.map((s) => s.midpoint[1].toFixed(5)).join(",");
    const lons = chunk.map((s) => s.midpoint[0].toFixed(5)).join(",");

    const params = new URLSearchParams({
      latitude: lats,
      longitude: lons,
      hourly: "visibility",
      timeformat: "unixtime",
      forecast_days: String(forecastDays),
    });
    if (model) {
      params.set("models", model);
    }

    const url = `${baseUrl}?${params.toString()}`;
    const res = await fetchWithRetry(url, fetchFn, timeoutMs);
    if (!res.ok) return res;

    rawChunks.push(res.json);

    const items: OpenMeteoLocationPayload[] = Array.isArray(res.json)
      ? (res.json as OpenMeteoLocationPayload[])
      : res.json && typeof res.json === "object"
        ? [res.json as OpenMeteoLocationPayload]
        : [];

    if (items.length === 0) {
      return {
        ok: false,
        code: "FORECAST_UNAVAILABLE",
        message: "Open-Meteo returned empty or invalid payload.",
        retryable: true,
      };
    }

    const byIndex = new Map<number, OpenMeteoLocationPayload>();
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const idx =
        typeof item.location_id === "number" &&
        Number.isInteger(item.location_id) &&
        item.location_id >= 0 &&
        item.location_id < chunk.length
          ? item.location_id
          : i;
      byIndex.set(idx, item);
    }

    for (let i = 0; i < chunk.length; i++) {
      const seg = chunk[i];
      const item = byIndex.get(i);
      const times = item?.hourly?.time;
      const vis = item?.hourly?.visibility;

      if (!item || !Array.isArray(times) || !Array.isArray(vis)) {
        return {
          ok: false,
          code: "FORECAST_UNAVAILABLE",
          message: "Open-Meteo response missing hourly.visibility or hourly.time.",
          retryable: true,
        };
      }

      const grid: Position | null =
        typeof item.longitude === "number" &&
        Number.isFinite(item.longitude) &&
        typeof item.latitude === "number" &&
        Number.isFinite(item.latitude)
          ? [item.longitude, item.latitude]
          : null;

      if (grid) {
        distinctGridCells.add(`${grid[0].toFixed(5)},${grid[1].toFixed(5)}`);
        const offsetKm = haversineDistanceM(seg.midpoint, grid) / 1000;
        if (offsetKm > maxGridOffsetKm) maxGridOffsetKm = offsetKm;
      }

      const series: ForecastPoint["series"] = [];
      for (let t = 0; t < times.length; t++) {
        const unixSec = times[t];
        if (typeof unixSec !== "number" || !Number.isFinite(unixSec)) continue;
        const validUtc = toIsoUtcFromUnix(unixSec);
        const ms = unixSec * 1000;
        if (ms < minValidMs) minValidMs = ms;
        if (ms > maxValidMs) maxValidMs = ms;

        const rawV = t < vis.length ? vis[t] : null;
        const visibilityM =
          rawV === null || rawV === undefined
            ? null
            : typeof rawV === "number" && Number.isFinite(rawV)
              ? rawV
              : (rawV as number);

        if (typeof visibilityM === "number" && Number.isFinite(visibilityM) && visibilityM >= 0) {
          nonNullCount++;
        }
        series.push({ validUtc, visibilityM });
      }

      points.push({
        segmentId: seg.id,
        requested: seg.midpoint,
        grid,
        series,
      });
    }
  }

  if (nonNullCount === 0) {
    return {
      ok: false,
      code: "FORECAST_UNAVAILABLE",
      message: "Open-Meteo returned no usable non-null visibility values.",
      retryable: true,
    };
  }

  const warnings: Warning[] = [
    {
      code: "MODEL_RUN_TIME_UNAVAILABLE",
      message: "Forecast model run time was not supplied by the provider.",
    },
  ];
  if (distinctGridCells.size > 0 && distinctGridCells.size < args.segments.length) {
    warnings.push({
      code: "GRID_COARSER_THAN_SAMPLING",
      message: "Forecast model grid cells are fewer than route segments.",
    });
  }

  const provenance: ForecastProvenance = {
    mode: "live",
    provider: "open-meteo",
    endpoint: baseUrl,
    model,
    variable: "visibility",
    unit: "m",
    fetchedAtUtc: args.nowUtc,
    modelRunTimeUtc: null,
    validFromUtc: Number.isFinite(minValidMs) ? toIsoUtcFromUnix(minValidMs / 1000) : null,
    validToUtc: Number.isFinite(maxValidMs) ? toIsoUtcFromUnix(maxValidMs / 1000) : null,
    gridNote:
      distinctGridCells.size > 0
        ? `requested vs returned grid offsets up to ${maxGridOffsetKm.toFixed(1)} km (${distinctGridCells.size} distinct cells)`
        : null,
    attribution: "Weather data by Open-Meteo.com (CC BY 4.0)",
  };

  return {
    ok: true,
    table: {
      fetchedAtUtc: args.nowUtc,
      modelRunTimeUtc: null,
      points,
    },
    provenance,
    warnings,
    raw: rawChunks,
  };
}
