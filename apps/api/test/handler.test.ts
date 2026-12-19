import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { AnalyzeResponse, ErrorResponse } from "@fogahead/contracts";
import { createHandler, FIXED_LIMITATIONS } from "../src/handler.js";
import type { RoutingResult } from "../src/routing/types.js";
import type { WeatherResult } from "../src/weather/openMeteo.js";

const NOW = "2026-12-17T12:00:00Z";
const REQUEST_FIXTURE = JSON.parse(
  readFileSync(resolve(__dirname, "../../../fixtures/analyze.request.json"), "utf8")
);
const MOCK_FIXTURE = JSON.parse(
  readFileSync(resolve(__dirname, "../../../fixtures/analyze.mock.json"), "utf8")
) as AnalyzeResponse;

function makeLiveDeps(overrides?: {
  routeRes?: RoutingResult;
  weatherRes?: WeatherResult;
  throwInRoute?: boolean;
}) {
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

  const resolveRouteFn = vi.fn().mockImplementation(async () => {
    if (overrides?.throwInRoute) throw new Error("unexpected boom");
    return overrides?.routeRes ?? defaultRoute;
  });

  const fetchWeatherFn = vi.fn().mockImplementation(async ({ segments }) => {
    if (overrides?.weatherRes) return overrides.weatherRes;
    return {
      ok: true,
      table: {
        fetchedAtUtc: NOW,
        modelRunTimeUtc: null,
        points: segments.map((s: { id: string; midpoint: [number, number] }) => ({
          segmentId: s.id,
          requested: s.midpoint,
          grid: s.midpoint,
          series: [
            { validUtc: "2026-12-18T01:00:00Z", visibilityM: 300 },
            { validUtc: "2026-12-18T02:00:00Z", visibilityM: 300 },
            { validUtc: "2026-12-18T05:00:00Z", visibilityM: 6000 },
            { validUtc: "2026-12-18T06:00:00Z", visibilityM: 6000 },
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
        fetchedAtUtc: NOW,
        modelRunTimeUtc: null,
        validFromUtc: "2026-12-18T01:00:00Z",
        validToUtc: "2026-12-18T06:00:00Z",
        gridNote: null,
        attribution: "Open-Meteo",
      },
      warnings: [{ code: "MODEL_RUN_TIME_UNAVAILABLE", message: "No model run time." }],
      raw: [],
    } satisfies WeatherResult;
  });

  const handler = createHandler({
    nowUtc: () => NOW,
    resolveRouteFn,
    fetchWeatherFn,
    loadFixtureFn: (mode) => (mode === "synthetic" ? MOCK_FIXTURE : null),
    logFn: (line) => logs.push(line),
  });

  return { handler, logs, resolveRouteFn, fetchWeatherFn };
}

function postAnalyze(body: unknown, path = "/v1/analyze", method = "POST") {
  return {
    rawPath: path,
    requestContext: { requestId: "req-h-1", http: { method, path } },
    body: typeof body === "string" ? body : JSON.stringify(body),
  };
}

describe("lambda handler", () => {
  it("handles GET /v1/health and rejects wrong method / unknown path", async () => {
    const { handler } = makeLiveDeps();
    const health = await handler({
      rawPath: "/v1/health",
      requestContext: { requestId: "r1", http: { method: "GET" } },
    });
    expect(health.statusCode).toBe(200);
    expect(JSON.parse(health.body)).toEqual({ status: "ok", schemaVersion: "1.0" });

    const wrongMethod = await handler(postAnalyze({}, "/v1/health", "POST"));
    expect(wrongMethod.statusCode).toBe(405);

    const unknownPath = await handler(postAnalyze({}, "/v1/unknown", "GET"));
    expect(unknownPath.statusCode).toBe(404);
  });

  it("executes live happy path against analyze.request.json and logs structured JSON without body", async () => {
    const { handler, logs, fetchWeatherFn } = makeLiveDeps();
    const res = await handler(postAnalyze({ ...REQUEST_FIXTURE, dataMode: "live" }));
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as AnalyzeResponse;
    expect(body.dataMode).toBe("live");
    expect(body.limitations).toEqual(FIXED_LIMITATIONS);
    expect(body.comparison.verdict).toBe("B_lower_forecast_exposure");
    expect(fetchWeatherFn).toHaveBeenCalledTimes(1); // one fetch shared by both departures
    expect(logs).toHaveLength(1);
    const log = JSON.parse(logs[0]);
    expect(log).toMatchObject({
      requestId: "req-h-1",
      dataMode: "live",
      routeSource: "amazon-location-routes-v2",
      status: 200,
      errorCode: null,
    });
  });

  it("returns synthetic fixture only when explicitly requested and 404 when recorded is missing", async () => {
    const { handler, resolveRouteFn } = makeLiveDeps();
    const syn = await handler(postAnalyze({ ...REQUEST_FIXTURE, dataMode: "synthetic" }));
    expect(syn.statusCode).toBe(200);
    expect((JSON.parse(syn.body) as AnalyzeResponse).warnings.some((w) => w.code === "SAMPLE_DATA")).toBe(true);
    expect(resolveRouteFn).not.toHaveBeenCalled();

    const rec = await handler(postAnalyze({ ...REQUEST_FIXTURE, dataMode: "recorded" }));
    expect(rec.statusCode).toBe(404);
    expect((JSON.parse(rec.body) as ErrorResponse).error.code).toBe("SAMPLE_NOT_AVAILABLE");

    // Ensure handler injects SAMPLE_DATA if a recorded fixture omits it
    const recHandler = createHandler({
      nowUtc: () => NOW,
      loadFixtureFn: (mode) =>
        mode === "recorded"
          ? {
              ...MOCK_FIXTURE,
              dataMode: "recorded",
              forecast: {
                ...MOCK_FIXTURE.forecast,
                mode: "recorded",
                recordedProvenance: {
                  capturedAtUtc: "2026-12-19T07:00:00Z",
                  note: "Inline mock recorded fixture.",
                },
              },
              warnings: [],
            }
          : null,
      logFn: () => {},
    });
    const recOk = await recHandler(postAnalyze({ ...REQUEST_FIXTURE, dataMode: "recorded" }));
    expect(recOk.statusCode).toBe(200);
    const recBody = JSON.parse(recOk.body) as AnalyzeResponse;
    expect(recBody.dataMode).toBe("recorded");
    expect(recBody.forecast.mode).toBe("recorded");
    expect(recBody.forecast.recordedProvenance?.capturedAtUtc).toBe("2026-12-19T07:00:00Z");
    expect("provenance" in recBody).toBe(false);
    expect(recBody.warnings.some((w) => w.code === "SAMPLE_DATA")).toBe(true);
  });

  it("handles partial forecast with PARTIAL_COVERAGE warning", async () => {
    const { handler } = makeLiveDeps({
      weatherRes: {
        ok: true,
        table: {
          fetchedAtUtc: NOW,
          modelRunTimeUtc: null,
          points: Array.from({ length: 10 }, (_, i) => ({
            segmentId: `delhi-agra-v1-s00${i}`,
            requested: [77.5, 28.0],
            grid: [77.5, 28.0],
            series: [
              { validUtc: "2026-12-18T01:00:00Z", visibilityM: i < 5 ? null : 300 },
              { validUtc: "2026-12-18T05:00:00Z", visibilityM: 6000 },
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
          fetchedAtUtc: NOW,
          modelRunTimeUtc: null,
          validFromUtc: "2026-12-18T01:00:00Z",
          validToUtc: "2026-12-18T05:00:00Z",
          gridNote: null,
          attribution: "Open-Meteo",
        },
        warnings: [],
        raw: [],
      },
    });
    const res = await handler(postAnalyze({ ...REQUEST_FIXTURE, dataMode: "live" }));
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as AnalyzeResponse;
    expect(body.warnings.some((w) => w.code === "PARTIAL_COVERAGE")).toBe(true);
    expect(body.warnings.some((w) => w.code === "COMPARISON_SUPPRESSED")).toBe(true);
    expect(body.comparison.verdict).toBe("suppressed_insufficient_coverage");
  });

  it("rejects routes over 600 km with 400 INVALID_REQUEST before fetching weather", async () => {
    const { handler, fetchWeatherFn } = makeLiveDeps({
      routeRes: {
        ok: true,
        route: {
          routeId: "amritsar-lucknow-v1",
          source: "amazon-location-routes-v2",
          coordinates: [
            [74.8671, 31.6332],
            [77.5, 29.0],
            [80.9231, 26.8324],
          ],
          totalDistanceM: 600_001,
          totalDurationS: 36_000,
        },
        sourceLabel: "Amazon Location Service Routes (CalculateRoutes)",
        attribution: "Amazon Location Service",
        calculatedAtUtc: NOW,
        warnings: [],
      },
    });
    const res = await handler(
      postAnalyze({
        ...REQUEST_FIXTURE,
        originId: "amritsar-junction",
        destinationId: "lucknow-charbagh",
        dataMode: "live",
      })
    );
    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body) as ErrorResponse;
    expect(body.error.code).toBe("INVALID_REQUEST");
    expect(body.error.message).toContain("600 km");
    expect(fetchWeatherFn).not.toHaveBeenCalled();
  });

  it("reaches every ErrorCode and never throws on malformed events", async () => {
    // INVALID_REQUEST, UNKNOWN_PLACE, DEPARTURE_OUT_OF_RANGE
    const { handler } = makeLiveDeps();
    expect(JSON.parse((await handler(postAnalyze("{bad"))).body).error.code).toBe("INVALID_REQUEST");
    expect(
      JSON.parse((await handler(postAnalyze({ ...REQUEST_FIXTURE, originId: "nope" }))).body).error
        .code
    ).toBe("UNKNOWN_PLACE");
    expect(
      JSON.parse(
        (
          await handler(
            postAnalyze({
              ...REQUEST_FIXTURE,
              departures: ["2030-01-01T00:00:00Z", "2030-01-01T04:00:00Z"],
            })
          )
        ).body
      ).error.code
    ).toBe("DEPARTURE_OUT_OF_RANGE");

    // ROUTING_UNAVAILABLE
    const rFail = makeLiveDeps({
      routeRes: { ok: false, code: "ROUTING_UNAVAILABLE", message: "down", retryable: true },
    });
    expect(
      JSON.parse((await rFail.handler(postAnalyze({ ...REQUEST_FIXTURE, dataMode: "live" }))).body)
        .error.code
    ).toBe("ROUTING_UNAVAILABLE");

    // FORECAST_UNAVAILABLE, UPSTREAM_TIMEOUT, RATE_LIMITED
    for (const code of ["FORECAST_UNAVAILABLE", "UPSTREAM_TIMEOUT", "RATE_LIMITED"] as const) {
      const wFail = makeLiveDeps({
        weatherRes: { ok: false, code, message: code, retryable: true },
      });
      expect(
        JSON.parse(
          (await wFail.handler(postAnalyze({ ...REQUEST_FIXTURE, dataMode: "live" }))).body
        ).error.code
      ).toBe(code);
    }

    // INTERNAL
    const boom = makeLiveDeps({ throwInRoute: true });
    const boomRes = await boom.handler(postAnalyze({ ...REQUEST_FIXTURE, dataMode: "live" }));
    expect(boomRes.statusCode).toBe(500);
    expect(JSON.parse(boomRes.body).error.code).toBe("INTERNAL");

    // Malformed events never throw (50 fuzzed inputs)
    const fuzzed = Array.from({ length: 50 }, (_, i) => {
      switch (i % 10) {
        case 0:
          return null;
        case 1:
          return i;
        case 2:
          return { rawPath: "/v1/analyze", requestContext: { http: { method: "POST" } }, body: "{bad" + i };
        case 3:
          return { rawPath: "/v1/analyze", isBase64Encoded: true, requestContext: { http: { method: "POST" } }, body: "!!!" };
        case 4:
          return { rawPath: 123, httpMethod: 456, requestContext: { requestId: 789, http: { method: null } } };
        case 5:
          return [1, 2, 3];
        case 6:
          return { rawPath: "/v1/analyze", httpMethod: "POST", body: 12345, requestContext: "bad" };
        case 7:
          return { rawPath: "/v1/analyze", isBase64Encoded: true, httpMethod: "POST", body: null };
        case 8:
          return { rawPath: "/v1/health", httpMethod: "DELETE" };
        default:
          return { rawPath: `/v1/unknown-${i}`, requestContext: { http: { method: "GET" } } };
      }
    });
    for (const badEvent of fuzzed) {
      const out = await handler(badEvent);
      expect(out.statusCode).toBeGreaterThanOrEqual(400);
      expect(JSON.parse(out.body).schemaVersion).toBe("1.0");
    }
  });
});
