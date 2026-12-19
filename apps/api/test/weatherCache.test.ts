import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { RouteSegment } from "@fogahead/contracts";
import { createHandler } from "../src/handler.js";
import type { RoutingResult } from "../src/routing/types.js";
import type { WeatherResult } from "../src/weather/openMeteo.js";
import {
  computeWeatherCacheKeys,
  createWeatherCache,
  type DynamoDbLike,
} from "../src/weatherCache.js";

const NOW = "2026-12-19T12:15:00Z";
const NOW_MS = Date.parse(NOW);

const REQUEST_FIXTURE = JSON.parse(
  readFileSync(resolve(__dirname, "../../../fixtures/analyze.request.json"), "utf8")
);

function makeSegments(): RouteSegment[] {
  return [
    {
      id: "r-s000",
      index: 0,
      startM: 0,
      endM: 10000,
      lengthM: 10000,
      midpoint: [77.2284, 28.6671],
      geometry: {
        type: "LineString",
        coordinates: [
          [77.228, 28.667],
          [77.3, 28.5],
        ],
      },
    },
    {
      id: "r-s001",
      index: 1,
      startM: 10000,
      endM: 20000,
      lengthM: 10000,
      midpoint: [77.5123, 28.1004],
      geometry: {
        type: "LineString",
        coordinates: [
          [77.3, 28.5],
          [77.6, 27.9],
        ],
      },
    },
  ];
}

function makeSuccessWeather(fetchedAtUtc = NOW): Extract<WeatherResult, { ok: true }> {
  return {
    ok: true,
    table: {
      fetchedAtUtc,
      modelRunTimeUtc: null,
      points: makeSegments().map((s) => ({
        segmentId: s.id,
        requested: s.midpoint,
        grid: s.midpoint,
        series: [
          { validUtc: "2026-12-20T01:00:00Z", visibilityM: 350 },
          { validUtc: "2026-12-20T04:00:00Z", visibilityM: 6000 },
        ],
      })),
    },
    provenance: {
      mode: "live",
      provider: "open-meteo",
      endpoint: "https://api.open-meteo.com/v1/forecast",
      model: null,
      variable: "visibility",
      unit: "m",
      fetchedAtUtc,
      modelRunTimeUtc: null,
      validFromUtc: "2026-12-20T01:00:00Z",
      validToUtc: "2026-12-20T04:00:00Z",
      gridNote: null,
      attribution: "Open-Meteo",
    },
    warnings: [{ code: "MODEL_RUN_TIME_UNAVAILABLE", message: "No model run time." }],
    raw: [{ rawChunk: true }],
  };
}

function makeMemoryDdb(): {
  ddb: DynamoDbLike;
  store: Map<string, { payload: string; expiresAt: number; cachedAtMs: number }>;
} {
  const store = new Map<string, { payload: string; expiresAt: number; cachedAtMs: number }>();
  const ddb: DynamoDbLike = {
    async send(cmd: unknown) {
      const c = cmd as { constructor?: { name?: string }; input?: Record<string, unknown> };
      const name = c?.constructor?.name;
      const input = c?.input ?? {};
      if (name === "GetItemCommand") {
        const pk = (input.Key as { pk?: { S?: string } })?.pk?.S;
        const found = pk ? store.get(pk) : undefined;
        if (!found) return {};
        return {
          Item: {
            pk: { S: pk },
            payload: { S: found.payload },
            cachedAtMs: { N: String(found.cachedAtMs) },
            expiresAt: { N: String(found.expiresAt) },
          },
        };
      }
      if (name === "PutItemCommand") {
        const item = input.Item as Record<string, { S?: string; N?: string }>;
        const pk = item.pk?.S ?? "";
        store.set(pk, {
          payload: item.payload?.S ?? "",
          cachedAtMs: Number(item.cachedAtMs?.N ?? 0),
          expiresAt: Number(item.expiresAt?.N ?? 0),
        });
        return {};
      }
      return {};
    },
  };
  return { ddb, store };
}

describe("weatherCache", () => {
  it("computes deterministic keys within a 30-min bucket and rounds coords", () => {
    const segs = makeSegments();
    const k1 = computeWeatherCacheKeys({ segments: segs, nowMs: NOW_MS, forecastDays: 4, model: null });
    const k2 = computeWeatherCacheKeys({
      segments: segs,
      nowMs: Date.parse("2026-12-19T12:29:59Z"),
      forecastDays: 4,
      model: null,
    });
    expect(k1.bucketKey).toBe(k2.bucketKey);
    expect(k1.latestKey).toBe(k2.latestKey);

    const nextBucket = computeWeatherCacheKeys({
      segments: segs,
      nowMs: Date.parse("2026-12-19T12:30:00Z"),
      forecastDays: 4,
      model: null,
    });
    expect(nextBucket.bucketKey).not.toBe(k1.bucketKey);
    expect(nextBucket.latestKey).toBe(k1.latestKey);

    const diffDays = computeWeatherCacheKeys({
      segments: segs,
      nowMs: NOW_MS,
      forecastDays: 5,
      model: null,
    });
    expect(diffDays.bucketKey).not.toBe(k1.bucketKey);
    expect(diffDays.latestKey).not.toBe(k1.latestKey);
  });

  it("writes on miss and returns hit on second call without calling fetchFresh", async () => {
    const { ddb, store } = makeMemoryDdb();
    const cache = createWeatherCache({ tableName: "WeatherCache", ddb });
    const segs = makeSegments();
    const fetchFresh = vi.fn().mockResolvedValue(makeSuccessWeather());

    const first = await cache.getWithCache({
      segments: segs,
      nowUtc: NOW,
      fetchFresh,
    });
    expect(first.cache).toBe("miss");
    expect(first.result.ok).toBe(true);
    expect(fetchFresh).toHaveBeenCalledTimes(1);
    expect(store.size).toBe(2);

    const { bucketKey, latestKey } = computeWeatherCacheKeys({
      segments: segs,
      nowMs: NOW_MS,
    });
    const nowSec = Math.floor(NOW_MS / 1000);
    expect(store.get(bucketKey)?.expiresAt).toBe(nowSec + 1800);
    expect(store.get(latestKey)?.expiresAt).toBe(nowSec + 6 * 3600);

    const second = await cache.getWithCache({
      segments: segs,
      nowUtc: NOW,
      fetchFresh,
    });
    expect(second.cache).toBe("hit");
    expect(second.result.ok).toBe(true);
    expect(fetchFresh).toHaveBeenCalledTimes(1);
  });

  it("returns stale weather on Open-Meteo error when <= 6h old, and rejects > 6h old", async () => {
    const { ddb, store } = makeMemoryDdb();
    const cache = createWeatherCache({ tableName: "WeatherCache", ddb });
    const segs = makeSegments();

    // Seed cache at T0
    const t0 = "2026-12-19T06:00:00Z";
    await cache.getWithCache({
      segments: segs,
      nowUtc: t0,
      fetchFresh: async () => makeSuccessWeather(t0),
    });
    expect(store.size).toBe(2);

    const failFetch = vi.fn().mockResolvedValue({
      ok: false,
      code: "FORECAST_UNAVAILABLE",
      message: "Open-Meteo down",
      retryable: true,
    } satisfies WeatherResult);

    // Exactly 6h later (in a new 30-min bucket) -> stale accepted
    const tPlus6h = "2026-12-19T12:00:00Z";
    const staleOk = await cache.getWithCache({
      segments: segs,
      nowUtc: tPlus6h,
      fetchFresh: failFetch,
    });
    expect(staleOk.cache).toBe("stale");
    expect(staleOk.result.ok).toBe(true);

    // 6h + 1ms later -> stale rejected
    const tPlus6h1ms = "2026-12-19T12:00:00.001Z";
    const staleExpired = await cache.getWithCache({
      segments: segs,
      nowUtc: tPlus6h1ms,
      fetchFresh: failFetch,
    });
    expect(staleExpired.cache).toBe("miss");
    expect(staleExpired.result.ok).toBe(false);
  });

  it("safely ignores DynamoDB read/write errors and still returns fresh weather", async () => {
    const brokenDdb: DynamoDbLike = {
      async send() {
        throw new Error("DynamoDB throttled");
      },
    };
    const cache = createWeatherCache({ tableName: "WeatherCache", ddb: brokenDdb });
    const fetchFresh = vi.fn().mockResolvedValue(makeSuccessWeather());

    const res = await cache.getWithCache({
      segments: makeSegments(),
      nowUtc: NOW,
      fetchFresh,
    });
    expect(res.cache).toBe("miss");
    expect(res.result.ok).toBe(true);
    expect(fetchFresh).toHaveBeenCalledTimes(1);
  });

  it("wires cache status into handler logs for /v1/analyze and /v1/windows", async () => {
    const { ddb } = makeMemoryDdb();
    const cache = createWeatherCache({ tableName: "WeatherCache", ddb });
    const logs: string[] = [];

    const defaultRoute: RoutingResult = {
      ok: true,
      route: {
        routeId: "delhi-agra-v1",
        source: "amazon-location-routes-v2",
        coordinates: [
          [77.228, 28.667],
          [77.6, 27.9],
          [78.021, 27.18],
        ],
        totalDistanceM: 100_000,
        totalDurationS: 7_200,
      },
      sourceLabel: "Amazon Location Service Routes (CalculateRoutes)",
      attribution: "Amazon Location Service",
      calculatedAtUtc: NOW,
      warnings: [],
    };

    const fetchWeatherFn = vi.fn().mockResolvedValue(makeSuccessWeather());
    const handler = createHandler({
      nowUtc: () => NOW,
      resolveRouteFn: vi.fn().mockResolvedValue(defaultRoute),
      fetchWeatherFn,
      weatherCache: cache,
      logFn: (line) => logs.push(line),
    });

    const analyzeBody = JSON.stringify({
      ...REQUEST_FIXTURE,
      dataMode: "live",
      departures: ["2026-12-20T01:00:00Z", "2026-12-20T04:00:00Z"],
    });

    const r1 = await handler({
      rawPath: "/v1/analyze",
      requestContext: { http: { method: "POST", path: "/v1/analyze" } },
      body: analyzeBody,
    });
    expect(r1.statusCode).toBe(200);
    expect(JSON.parse(logs[0]).cache).toBe("miss");

    const r2 = await handler({
      rawPath: "/v1/analyze",
      requestContext: { http: { method: "POST", path: "/v1/analyze" } },
      body: analyzeBody,
    });
    expect(r2.statusCode).toBe(200);
    expect(JSON.parse(logs[1]).cache).toBe("hit");

    const r3 = await handler({
      rawPath: "/v1/windows",
      requestContext: { http: { method: "POST", path: "/v1/windows" } },
      body: JSON.stringify({
        schemaVersion: "1.0",
        originId: "delhi-kashmere-gate",
        destinationId: "agra-fort",
        dateIst: "2026-12-20",
        fromHourIst: 4,
        toHourIst: 8,
        stepMinutes: 60,
      }),
    });
    expect(r3.statusCode).toBe(200);
    expect(JSON.parse(logs[2]).cache).toBe("hit");
    expect(fetchWeatherFn).toHaveBeenCalledTimes(1);
  });
});
