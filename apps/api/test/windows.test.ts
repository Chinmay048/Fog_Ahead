import { describe, expect, it, vi } from "vitest";
import type { ErrorResponse, WindowsResponse } from "@fogahead/contracts";
import { createHandler } from "../src/handler.js";
import type { RoutingResult } from "../src/routing/types.js";
import type { WeatherResult } from "../src/weather/openMeteo.js";
import { REDUCED_VISIBILITY_LABEL } from "../src/windows.js";

const NOW = "2026-12-17T12:00:00Z";

function postWindows(body: unknown, method = "POST") {
  return {
    rawPath: "/v1/windows",
    requestContext: { requestId: "req-win-1", http: { method, path: "/v1/windows" } },
    body: typeof body === "string" ? body : JSON.stringify(body),
  };
}

function makeDeps(args: {
  totalDistanceM?: number;
  seriesForSegment?: (segmentId: string) => { validUtc: string; visibilityM: number | null }[];
}) {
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
      totalDistanceM: args.totalDistanceM ?? 100_000,
      totalDurationS: 3_600, // 1h drive so midpoint ETA is ~dep + 30m
    },
    sourceLabel: "Amazon Location Service Routes (CalculateRoutes)",
    attribution: "Amazon Location Service",
    calculatedAtUtc: NOW,
    warnings: [],
  };

  const resolveRouteFn = vi.fn().mockResolvedValue(defaultRoute);
  const fetchWeatherFn = vi.fn().mockImplementation(async ({ segments }) => {
    return {
      ok: true,
      table: {
        fetchedAtUtc: NOW,
        modelRunTimeUtc: null,
        points: segments.map((s: { id: string; midpoint: [number, number] }) => ({
          segmentId: s.id,
          requested: s.midpoint,
          grid: s.midpoint,
          series: args.seriesForSegment
            ? args.seriesForSegment(s.id)
            : [
                { validUtc: "2026-12-18T00:00:00Z", visibilityM: 800 },
                { validUtc: "2026-12-18T01:00:00Z", visibilityM: 800 },
                { validUtc: "2026-12-18T02:00:00Z", visibilityM: 2500 },
                { validUtc: "2026-12-18T03:00:00Z", visibilityM: 2500 },
                { validUtc: "2026-12-18T04:00:00Z", visibilityM: 7000 },
                { validUtc: "2026-12-18T05:00:00Z", visibilityM: 7000 },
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
        validFromUtc: "2026-12-18T00:00:00Z",
        validToUtc: "2026-12-18T05:00:00Z",
        gridNote: null,
        attribution: "Open-Meteo",
      },
      warnings: [],
      raw: [],
    } satisfies WeatherResult;
  });

  const handler = createHandler({
    nowUtc: () => NOW,
    resolveRouteFn,
    fetchWeatherFn,
    logFn: () => {},
  });

  return { handler, resolveRouteFn, fetchWeatherFn };
}

describe("POST /v1/windows", () => {
  it("sweeps departures with exactly 1 route call and 1 weather call and picks lowest reducedVisibilityM", async () => {
    const { handler, resolveRouteFn, fetchWeatherFn } = makeDeps({});
    const res = await handler(
      postWindows({
        schemaVersion: "1.0",
        originId: "delhi-kashmere-gate",
        destinationId: "agra-fort",
        dateIst: "2026-12-18",
        fromHourIst: 5,
        toHourIst: 10,
        stepMinutes: 60,
      })
    );
    expect(res.statusCode).toBe(200);
    expect(resolveRouteFn).toHaveBeenCalledTimes(1);
    expect(fetchWeatherFn).toHaveBeenCalledTimes(1);

    const body = JSON.parse(res.body) as WindowsResponse;
    expect(body.departures).toHaveLength(6);
    expect(body.departures[0].reducedVisibilityLabel).toBe(REDUCED_VISIBILITY_LABEL);
    // 09:00 IST (03:30Z) and 10:00 IST (04:30Z) have 7000m visibility -> 0m reducedVisibilityM
    expect(body.recommendation.status).toBe("recommended");
    expect(body.recommendation.bestDepartureUtc).toBe("2026-12-18T03:30:00Z");
    expect(body.recommendation.bestReducedVisibilityM).toBe(0);
    expect(body.recommendation.reason).not.toMatch(/\bsafer?\b/i);
  });

  it("tie-breaks on lowest lowerVisibilityM (<1 km), then earliest departure", async () => {
    // At 00:00Z (05:30 IST): vis=3000m -> reduced=100km, lower=0
    // At 01:00Z (06:30 IST): vis=500m  -> reduced=100km, lower=100km
    // At 02:00Z (07:30 IST): vis=3000m -> reduced=100km, lower=0
    // At 03:00Z (08:30 IST): vis=100m  -> reduced=100km, lower=100km
    const { handler } = makeDeps({
      seriesForSegment: () => [
        { validUtc: "2026-12-18T00:00:00Z", visibilityM: 3000 },
        { validUtc: "2026-12-18T01:00:00Z", visibilityM: 500 },
        { validUtc: "2026-12-18T02:00:00Z", visibilityM: 3000 },
        { validUtc: "2026-12-18T03:00:00Z", visibilityM: 100 },
      ],
    });

    // Make all 4 have identical reducedVisibilityM (100km) so spread=0 < threshold -> no_material_difference,
    // while bestDepartureUtc still reflects tie-break: lowerVisibilityM=0 (00:00Z vs 02:00Z) -> earliest 00:00Z.
    const res = await handler(
      postWindows({
        schemaVersion: "1.0",
        originId: "delhi-kashmere-gate",
        destinationId: "agra-fort",
        startUtc: "2026-12-17T23:30:00Z",
        fromHourIst: 3,
        toHourIst: 6,
        stepMinutes: 60,
      })
    );
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as WindowsResponse;
    expect(body.recommendation.status).toBe("no_material_difference");
    expect(body.recommendation.bestDepartureUtc).toBe("2026-12-17T23:30:00Z");
  });

  it("filters out departures with coverage < 80% and returns insufficient_coverage when none qualify", async () => {
    const { handler } = makeDeps({
      seriesForSegment: (segmentId) => {
        const idx = Number(segmentId.split("-s")[1] ?? "0");
        // 10 segments total (100km / 10km): null out 3 segments (70% coverage) at 00:00Z,
        // keep 100% coverage at 01:00Z even with higher reducedVisibilityM.
        return [
          { validUtc: "2026-12-18T00:00:00Z", visibilityM: idx < 3 ? null : 7000 },
          { validUtc: "2026-12-18T01:00:00Z", visibilityM: 2500 },
          { validUtc: "2026-12-18T02:00:00Z", visibilityM: 2500 },
        ];
      },
    });

    const res = await handler(
      postWindows({
        schemaVersion: "1.0",
        originId: "delhi-kashmere-gate",
        destinationId: "agra-fort",
        startUtc: "2026-12-17T23:30:00Z",
        fromHourIst: 3,
        toHourIst: 4,
        stepMinutes: 60,
      })
    );
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as WindowsResponse;
    expect(body.departures[0].coverage).toBeLessThan(0.8);
    expect(body.departures[1].coverage).toBe(1);
    expect(body.recommendation.bestDepartureUtc).toBe("2026-12-18T00:30:00Z");

    // Now test when ALL departures have < 80% coverage
    const lowCov = makeDeps({
      seriesForSegment: () => [],
    });
    const resLow = await lowCov.handler(
      postWindows({
        schemaVersion: "1.0",
        originId: "delhi-kashmere-gate",
        destinationId: "agra-fort",
        startUtc: "2026-12-17T23:30:00Z",
        fromHourIst: 3,
        toHourIst: 4,
        stepMinutes: 60,
      })
    );
    expect(resLow.statusCode).toBe(200);
    const bodyLow = JSON.parse(resLow.body) as WindowsResponse;
    expect(bodyLow.recommendation.status).toBe("insufficient_coverage");
    expect(bodyLow.recommendation.bestDepartureUtc).toBeNull();
  });

  it("rejects >24 departures, stepMinutes < 15, bad inputs, and >600 km routes without throwing", async () => {
    const { handler, fetchWeatherFn } = makeDeps({});

    // >24 departures (3..12 at 15 min = 37)
    const tooMany = await handler(
      postWindows({
        schemaVersion: "1.0",
        originId: "delhi-kashmere-gate",
        destinationId: "agra-fort",
        dateIst: "2026-12-18",
        fromHourIst: 3,
        toHourIst: 12,
        stepMinutes: 15,
      })
    );
    expect(tooMany.statusCode).toBe(400);
    expect((JSON.parse(tooMany.body) as ErrorResponse).error.code).toBe("INVALID_REQUEST");

    // stepMinutes < 15
    const smallStep = await handler(
      postWindows({
        schemaVersion: "1.0",
        originId: "delhi-kashmere-gate",
        destinationId: "agra-fort",
        dateIst: "2026-12-18",
        stepMinutes: 10,
      })
    );
    expect(smallStep.statusCode).toBe(400);
    expect((JSON.parse(smallStep.body) as ErrorResponse).error.code).toBe("INVALID_REQUEST");

    // unknown place
    const unknown = await handler(
      postWindows({
        schemaVersion: "1.0",
        originId: "nope",
        destinationId: "agra-fort",
        dateIst: "2026-12-18",
      })
    );
    expect(unknown.statusCode).toBe(400);
    expect((JSON.parse(unknown.body) as ErrorResponse).error.code).toBe("UNKNOWN_PLACE");

    // same place
    const same = await handler(
      postWindows({
        schemaVersion: "1.0",
        originId: "agra-fort",
        destinationId: "agra-fort",
        dateIst: "2026-12-18",
      })
    );
    expect(same.statusCode).toBe(400);
    expect((JSON.parse(same.body) as ErrorResponse).error.code).toBe("INVALID_REQUEST");

    // out-of-range
    const outOfRange = await handler(
      postWindows({
        schemaVersion: "1.0",
        originId: "delhi-kashmere-gate",
        destinationId: "agra-fort",
        dateIst: "2026-12-25",
      })
    );
    expect(outOfRange.statusCode).toBe(400);
    expect((JSON.parse(outOfRange.body) as ErrorResponse).error.code).toBe(
      "DEPARTURE_OUT_OF_RANGE"
    );

    // malformed JSON
    const badJson = await handler(postWindows("{bad-json"));
    expect(badJson.statusCode).toBe(400);
    expect((JSON.parse(badJson.body) as ErrorResponse).error.code).toBe("INVALID_REQUEST");

    // >600 km route
    const over600 = makeDeps({ totalDistanceM: 600_001 });
    const capRes = await over600.handler(
      postWindows({
        schemaVersion: "1.0",
        originId: "amritsar-junction",
        destinationId: "lucknow-charbagh",
        dateIst: "2026-12-18",
      })
    );
    expect(capRes.statusCode).toBe(400);
    expect((JSON.parse(capRes.body) as ErrorResponse).error.code).toBe("INVALID_REQUEST");
    expect(over600.fetchWeatherFn).not.toHaveBeenCalled();
    expect(fetchWeatherFn).not.toHaveBeenCalled();
  });
});
