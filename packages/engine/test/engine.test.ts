import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { AnalyzeRequest, AnalyzeResponse } from "@fogahead/contracts";
import {
  DEFAULT_ENGINE_CONFIG,
  EngineError,
  classifyVisibility,
  evaluate,
  formatIstLabel,
  planSamples,
  type ForecastTable,
  type NormalizedRoute,
} from "../src/index.js";

const BASE_ROUTE: NormalizedRoute = {
  routeId: "test-route",
  source: "amazon-location-routes-v2",
  coordinates: [
    [77.228, 28.667],
    [77.6, 27.9],
    [78.021, 27.18],
  ],
  totalDistanceM: 100_000,
  totalDurationS: 7200,
};

function makeForecast(
  plan: ReturnType<typeof planSamples>,
  hours: { validUtc: string; visibilityM: number | null | undefined }[],
  opts?: { fetchedAtUtc?: string; modelRunTimeUtc?: string | null; grid?: [number, number] | null }
): ForecastTable {
  return {
    fetchedAtUtc: opts?.fetchedAtUtc ?? "2026-12-18T00:00:00Z",
    modelRunTimeUtc: opts?.modelRunTimeUtc === undefined ? "2026-12-18T00:00:00Z" : opts.modelRunTimeUtc,
    points: plan.segments.map((s) => ({
      segmentId: s.id,
      requested: s.midpoint,
      grid: opts?.grid === undefined ? s.midpoint : opts.grid,
      series: hours,
    })),
  };
}
it("places segment midpoint correctly along a multi-point route", () => {
  const route: NormalizedRoute = {
    ...BASE_ROUTE,
    coordinates: [
      [0, 0],
      [0.25, 0],
      [1, 0],
    ],
    totalDistanceM: 100_000,
  };

  const plan = planSamples(route, {
    ...DEFAULT_ENGINE_CONFIG,
    sampleIntervalM: 25_000,
  });

  expect(plan.segments).toHaveLength(4);

  // Third segment midpoint is 62.5 km along this straight route.
  expect(plan.segments[2].midpoint[0]).toBeCloseTo(0.625, 5);
  expect(plan.segments[2].midpoint[1]).toBeCloseTo(0, 5);
});
it("generates stable, zero-padded segment IDs", () => {
  const first = planSamples(BASE_ROUTE, DEFAULT_ENGINE_CONFIG);
  const second = planSamples(BASE_ROUTE, DEFAULT_ENGINE_CONFIG);

  const ids = first.segments.map((s) => s.id);

  expect(ids).toEqual(second.segments.map((s) => s.id));
  expect(ids[0]).toBe("test-route-s000");
  expect(ids[1]).toBe("test-route-s001");
  expect(ids.every((id, i) => id === `test-route-s${String(i).padStart(3, "0")}`)).toBe(true);
  expect(new Set(ids).size).toBe(ids.length);
});
it("clamps route sampling interval between 2 km and 25 km", () => {
  const shortInterval = planSamples(
    { ...BASE_ROUTE, totalDistanceM: 100_000 },
    { ...DEFAULT_ENGINE_CONFIG, sampleIntervalM: 500 }
  );

  const longInterval = planSamples(
    { ...BASE_ROUTE, totalDistanceM: 100_000 },
    { ...DEFAULT_ENGINE_CONFIG, sampleIntervalM: 100_000 }
  );

  expect(shortInterval.segments).toHaveLength(50);
  expect(longInterval.segments).toHaveLength(4);
});
describe("engine core (7.3)", () => {
  it("formats IST labels and handles IST midnight crossover", () => {
    expect(formatIstLabel(Date.parse("2026-12-18T00:30:00Z"))).toBe("Fri 18 Dec, 06:00 IST");
    // 18:30Z = 00:00 IST next day
    expect(formatIstLabel(Date.parse("2026-12-17T18:30:00Z"))).toBe("Fri 18 Dec, 00:00 IST");
  });

  it("rejects invalid and non-UTC departure timestamps", () => {
    const route = BASE_ROUTE;
    const plan = planSamples(route, DEFAULT_ENGINE_CONFIG);
    const forecast = makeForecast(plan, [
      { validUtc: "2026-12-18T01:00:00Z", visibilityM: 300 },
    ]);

    for (const departure of [
      "not-a-date",
      "2026-13-40T01:00:00Z",
      "2026-12-18T01:00:00",
      "2026-12-18T01:00:00+05:30",
      "",
    ]) {
      expect(() =>
        evaluate({
          route,
          plan,
          departures: [departure, departure],
          forecast,
          nowUtc: "2026-12-18T00:00:00Z",
          cfg: DEFAULT_ENGINE_CONFIG,
        })
      ).toThrow(EngineError);
    }
  });
  it("handles ETA boundary times and 30-min tie to earlier hour", () => {
    const shortRoute: NormalizedRoute = {
      routeId: "short",
      source: "osrm",
      coordinates: [
        [77.2, 28.6],
        [77.25, 28.6],
      ],
      totalDistanceM: 5000,
      totalDurationS: 0, // midpoint ETA == departureUtc
    };
    const plan = planSamples(shortRoute, DEFAULT_ENGINE_CONFIG);
    const hours = [
      { validUtc: "2026-12-18T01:00:00Z", visibilityM: 300 },
      { validUtc: "2026-12-18T02:00:00Z", visibilityM: 3000 },
    ];
    const forecast = makeForecast(plan, hours);
    const res = evaluate({
      route: shortRoute,
      plan,
      departures: ["2026-12-18T01:00:00Z", "2026-12-18T01:30:00Z"],
      forecast,
      nowUtc: "2026-12-18T00:30:00Z",
      cfg: DEFAULT_ENGINE_CONFIG,
    });
    // Exact on hour
    expect(res.departures[0].assessments[0].status).toBe("ok");
    expect(res.departures[0].assessments[0].matchOffsetMin).toBe(0);
    // Exact 30 min tie -> earlier hour (01:00Z, visibility 300)
    expect(res.departures[1].assessments[0].status).toBe("ok");
    expect(res.departures[1].assessments[0].forecastValidUtc).toBe("2026-12-18T01:00:00Z");
    expect(res.departures[1].assessments[0].visibilityM).toBe(300);

    // 29, 31, before first, after last
    const res2 = evaluate({
      route: shortRoute,
      plan,
      departures: ["2026-12-18T00:31:00Z", "2026-12-18T00:29:00Z"],
      forecast,
      nowUtc: "2026-12-18T00:30:00Z",
      cfg: DEFAULT_ENGINE_CONFIG,
    });
    expect(res2.departures[0].assessments[0].status).toBe("ok"); // 29 min before first
    expect(res2.departures[1].assessments[0].status).toBe("out_of_window"); // 31 min before first
  });

  it("rejects bad coordinates, empty/1-pt, zero-length, and enforces segment bounds", () => {
    expect(() =>
      planSamples({ ...BASE_ROUTE, coordinates: [[77.2, 28.6]] }, DEFAULT_ENGINE_CONFIG)
    ).toThrow(EngineError);
    expect(() =>
      planSamples(
        {
          ...BASE_ROUTE,
          coordinates: [
            [77.2, 28.6],
            [77.2, 28.6],
          ],
        },
        DEFAULT_ENGINE_CONFIG
      )
    ).toThrow(EngineError);
    expect(() =>
      planSamples(
        {
          ...BASE_ROUTE,
          coordinates: [
            [28.667, 77.228], // swapped Indian coords
            [27.18, 78.021],
          ],
        },
        DEFAULT_ENGINE_CONFIG
      )
    ).toThrow(EngineError);
    expect(() =>
      planSamples(
        {
          ...BASE_ROUTE,
          coordinates: [
            [Number.NaN, 28.6],
            [77.3, 28.6],
          ],
        },
        DEFAULT_ENGINE_CONFIG
      )
    ).toThrow(EngineError);

    const shortPlan = planSamples(
      { ...BASE_ROUTE, totalDistanceM: 3000 },
      DEFAULT_ENGINE_CONFIG
    );
    expect(shortPlan.segments).toHaveLength(1);
    expect(shortPlan.etaMethod).toBe("distance-proportional");
    expect(shortPlan.warnings.some((w) => w.code === "ETA_APPROXIMATED")).toBe(true);

    const spanPlan = planSamples(
      {
        ...BASE_ROUTE,
        totalDistanceM: 10_000,
        spans: [{ startM: 0, endM: 10_000, durationS: 600 }],
      },
      DEFAULT_ENGINE_CONFIG
    );
    expect(spanPlan.etaMethod).toBe("routing-spans");
    expect(spanPlan.warnings.some((w) => w.code === "ETA_APPROXIMATED")).toBe(false);

    const longPlan = planSamples(
      { ...BASE_ROUTE, totalDistanceM: 2_000_000 },
      DEFAULT_ENGINE_CONFIG
    );
    expect(longPlan.segments).toHaveLength(60);
  });

  it("validates coordinate numeric types and geographic boundaries", () => {
    const validRoutes = [
  [[-180, 0], [180, 0]],
  [[0, -90], [0, 90]],
  // GeoJSON permits an optional third elevation coordinate.
  [[77.2, 28.6, 5], [77.3, 28.6]],
];

    for (const coordinates of validRoutes) {
      expect(() =>
        planSamples(
          { ...BASE_ROUTE, coordinates, totalDistanceM: null },
          DEFAULT_ENGINE_CONFIG
        )
      ).not.toThrow();
    }

    const invalidCoordinates: unknown[] = [
      [[-180.001, 0], [0, 0]],
      [[180.001, 0], [0, 0]],
      [[0, -90.001], [0, 0]],
      [[0, 90.001], [0, 0]],
      [[Number.POSITIVE_INFINITY, 0], [0, 0]],
      [[Number.NEGATIVE_INFINITY, 0], [0, 0]],
      [[0, Number.POSITIVE_INFINITY], [0, 0]],
      [["77.2", 28.6], [77.3, 28.6]],
      [[77.2], [77.3, 28.6]],
      [null, [77.3, 28.6]],
    ];

    for (const coordinates of invalidCoordinates) {
      expect(() =>
        planSamples(
          { ...BASE_ROUTE, coordinates } as unknown as NormalizedRoute,
          DEFAULT_ENGINE_CONFIG
        )
      ).toThrow(EngineError);
    }
  });
  it("classifies band boundaries with inclusive lower bounds", () => {
    const b = DEFAULT_ENGINE_CONFIG.bandsM;
    expect(classifyVisibility(0, b)).toBe("lt200");
    expect(classifyVisibility(199, b)).toBe("lt200");
    expect(classifyVisibility(200, b)).toBe("m200_500");
    expect(classifyVisibility(499, b)).toBe("m200_500");
    expect(classifyVisibility(500, b)).toBe("m500_1000");
    expect(classifyVisibility(999, b)).toBe("m500_1000");
    expect(classifyVisibility(1000, b)).toBe("m1000_5000");
    expect(classifyVisibility(4999, b)).toBe("m1000_5000");
    expect(classifyVisibility(5000, b)).toBe("ge5000");
  });

  it("marks missing, null, stale, and malformed values as unknown", () => {
    const plan = planSamples(BASE_ROUTE, DEFAULT_ENGINE_CONFIG);
    const forecast: ForecastTable = {
      fetchedAtUtc: "2026-12-18T00:00:00Z",
      modelRunTimeUtc: "2026-12-18T00:00:00Z",
      points: plan.segments.slice(0, -1).map((s, idx) => ({
        segmentId: s.id,
        requested: s.midpoint,
        grid: s.midpoint,
        series: [
          {
            validUtc: "2026-12-18T01:00:00Z",
            visibilityM:
              idx === 0 ? null : idx === 1 ? -10 : idx === 2 ? Number.NaN : 1200,
          },
          {
            validUtc: "2026-12-18T02:00:00Z",
            visibilityM: 1200,
          },
        ],
      })),
    };
    const res = evaluate({
      route: BASE_ROUTE,
      plan,
      departures: ["2026-12-18T00:30:00Z", "2026-12-18T01:00:00Z"],
      forecast,
      nowUtc: "2026-12-18T00:30:00Z",
      cfg: DEFAULT_ENGINE_CONFIG,
    });
    expect(res.departures[0].assessments[0].status).toBe("null_value");
    expect(res.departures[0].assessments[1].status).toBe("malformed");
    expect(res.departures[0].assessments[2].status).toBe("malformed");
    expect(res.departures[0].assessments[plan.segments.length - 1].status).toBe("missing");
    for (const i of [0, 1, 2, plan.segments.length - 1]) {
      expect(res.departures[0].assessments[i].band).toBe("unknown");
      expect(res.departures[0].assessments[i].visibilityM).toBeNull();
    }

    // Stale fetch (>360 min)
    const staleRes = evaluate({
      route: BASE_ROUTE,
      plan,
      departures: ["2026-12-18T00:30:00Z", "2026-12-18T01:00:00Z"],
      forecast,
      nowUtc: "2026-12-18T06:01:00Z",
      cfg: DEFAULT_ENGINE_CONFIG,
    });
    expect(staleRes.departures[0].assessments[3].status).toBe("stale");
    expect(staleRes.warnings.some((w) => w.code === "FORECAST_STALE")).toBe(true);
  });

  it("enforces comparison rules and never uses the word safer", () => {
    const plan = planSamples(BASE_ROUTE, DEFAULT_ENGINE_CONFIG);
    const hours = [
      { validUtc: "2026-12-18T01:00:00Z", visibilityM: 300 },
      { validUtc: "2026-12-18T02:00:00Z", visibilityM: 300 },
      { validUtc: "2026-12-18T05:00:00Z", visibilityM: 6000 },
      { validUtc: "2026-12-18T06:00:00Z", visibilityM: 6000 },
    ];
    const forecast = makeForecast(plan, hours);
    const res = evaluate({
      route: BASE_ROUTE,
      plan,
      departures: ["2026-12-18T00:30:00Z", "2026-12-18T04:30:00Z"],
      forecast,
      nowUtc: "2026-12-18T00:00:00Z",
      cfg: DEFAULT_ENGINE_CONFIG,
    });
    expect(res.comparison.verdict).toBe("B_lower_forecast_exposure");
    expect(JSON.stringify(res).toLowerCase()).not.toContain("safer");

    const sameRes = evaluate({
      route: BASE_ROUTE,
      plan,
      departures: ["2026-12-18T04:30:00Z", "2026-12-18T04:45:00Z"],
      forecast,
      nowUtc: "2026-12-18T00:00:00Z",
      cfg: DEFAULT_ENGINE_CONFIG,
    });
    expect(sameRes.comparison.verdict).toBe("no_material_difference");
  });

  it("warns only when provider distance discrepancy exceeds 2%", () => {
    const baseline = planSamples(
      { ...BASE_ROUTE, totalDistanceM: null },
      DEFAULT_ENGINE_CONFIG
    ).haversineDistanceM;

    const makeRoute = (fraction: number) => ({
      ...BASE_ROUTE,
      totalDistanceM: baseline * (1 + fraction),
    });

    const belowBoundary = planSamples(
      makeRoute(0.019),
      DEFAULT_ENGINE_CONFIG
    );
    expect(belowBoundary.warnings.some(
      (w) => w.code === "DISTANCE_DISCREPANCY"
    )).toBe(false);

    const exactBoundary = planSamples(
      makeRoute(0.02),
      DEFAULT_ENGINE_CONFIG
    );
    expect(exactBoundary.distanceDiscrepancyFraction).toBeCloseTo(0.02);
    expect(exactBoundary.warnings.some(
      (w) => w.code === "DISTANCE_DISCREPANCY"
    )).toBe(false);

    const aboveBoundary = planSamples(
      makeRoute(0.021),
      DEFAULT_ENGINE_CONFIG
    );
    expect(aboveBoundary.warnings.some(
      (w) => w.code === "DISTANCE_DISCREPANCY"
    )).toBe(true);
  });
it("conserves route distance across continuous segments", () => {
  const plan = planSamples(
    { ...BASE_ROUTE, totalDistanceM: null },
    DEFAULT_ENGINE_CONFIG
  );
  const segments = plan.segments;

  expect(segments.length).toBeGreaterThan(0);
  expect(segments[0].startM).toBe(0);

  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i];

    expect(segment.lengthM).toBeCloseTo(segment.endM - segment.startM, 8);

    if (i > 0) {
      expect(segment.startM).toBeCloseTo(segments[i - 1].endM, 8);
    }
  }

  const segmentDistance = segments.reduce(
    (sum, segment) => sum + segment.lengthM,
    0
  );

  expect(segmentDistance).toBeCloseTo(plan.totalDistanceM, 6);
  expect(segments[segments.length - 1].endM).toBeCloseTo(
    plan.totalDistanceM,
    6
  );
});
  it("uses valid routing spans and falls back for incomplete spans", () => {
    const route: NormalizedRoute = {
      ...BASE_ROUTE,
      totalDistanceM: 100000,
      totalDurationS: 10000,
      spans: [
        { startM: 0, endM: 50000, durationS: 6000 },
        { startM: 50000, endM: 100000, durationS: 4000 },
      ],
    };

    const routedPlan = planSamples(route, DEFAULT_ENGINE_CONFIG);
    expect(routedPlan.etaMethod).toBe("routing-spans");
    expect(routedPlan.warnings.some(
      (w) => w.code === "ETA_APPROXIMATED"
    )).toBe(false);

    const gapRoute: NormalizedRoute = {
      ...route,
      spans: [
        { startM: 0, endM: 40000, durationS: 4000 },
        { startM: 50000, endM: 100000, durationS: 6000 },
      ],
    };

    const fallbackPlan = planSamples(gapRoute, DEFAULT_ENGINE_CONFIG);
    expect(fallbackPlan.etaMethod).toBe("distance-proportional");
    expect(fallbackPlan.warnings.some(
      (w) => w.code === "ETA_APPROXIMATED"
    )).toBe(true);
    const overlapRoute: NormalizedRoute = {
      ...route,
      spans: [
        { startM: 0, endM: 60000, durationS: 6000 },
        { startM: 50000, endM: 100000, durationS: 4000 },
      ],
    };

    const overlapPlan = planSamples(overlapRoute, DEFAULT_ENGINE_CONFIG);
    expect(overlapPlan.etaMethod).toBe("distance-proportional");

    const reversedRoute: NormalizedRoute = {
      ...route,
      spans: [
        { startM: 0, endM: 50000, durationS: 6000 },
        { startM: 60000, endM: 50000, durationS: 4000 },
      ],
    };

    const reversedPlan = planSamples(reversedRoute, DEFAULT_ENGINE_CONFIG);
    expect(reversedPlan.etaMethod).toBe("distance-proportional");
    const missingRoute: NormalizedRoute = {
      ...route,
      spans: undefined,
    };

    const missingPlan = planSamples(missingRoute, DEFAULT_ENGINE_CONFIG);
    expect(missingPlan.etaMethod).toBe("distance-proportional");
  });
  it("calculates segment ETAs using routing-span duration interpolation", () => {
    const route: NormalizedRoute = {
      ...BASE_ROUTE,
      totalDistanceM: 100000,
      totalDurationS: 10000,
      spans: [
        { startM: 0, endM: 50000, durationS: 6000 },
        { startM: 50000, endM: 100000, durationS: 4000 },
      ],
    };

    const plan = planSamples(route, DEFAULT_ENGINE_CONFIG);
    expect(plan.etaMethod).toBe("routing-spans");

    const forecast = makeForecast(plan, [
      { validUtc: "2026-12-18T01:00:00Z", visibilityM: 300 },
      { validUtc: "2026-12-18T02:00:00Z", visibilityM: 600 },
    ]);

    const result = evaluate({
      route,
      plan,
      departures: [
        "2026-12-18T01:00:00Z",
        "2026-12-18T01:00:00Z",
      ],
      forecast,
      nowUtc: "2026-12-18T00:00:00Z",
      cfg: DEFAULT_ENGINE_CONFIG,
    });

    expect(result.departures[0].assessments[0].matchOffsetMin).toBe(10);
    expect(result.departures[0].assessments[1].matchOffsetMin).toBe(30);
  });
  it("rejects duplicate forecast segment IDs", () => {
    const plan = planSamples(BASE_ROUTE, DEFAULT_ENGINE_CONFIG);
    const forecast = makeForecast(plan, [
      { validUtc: "2026-12-18T01:00:00Z", visibilityM: 300 },
    ]);

    forecast.points.push({
      ...forecast.points[0],
      series: [
        { validUtc: "2026-12-18T01:00:00Z", visibilityM: 5000 },
      ],
    });

    expect(() => evaluate({
      route: BASE_ROUTE,
      plan,
      departures: [
        "2026-12-18T01:00:00Z",
        "2026-12-18T02:00:00Z",
      ],
      forecast,
      nowUtc: "2026-12-18T00:00:00Z",
      cfg: DEFAULT_ENGINE_CONFIG,
    })).toThrow(/Duplicate forecast point/);
  });
  it("validates fixtures against contract types and distance conservation", () => {
    const req = JSON.parse(
      readFileSync(resolve(__dirname, "../../../fixtures/analyze.request.json"), "utf8")
    ) as AnalyzeRequest;
    expect(req.schemaVersion).toBe("1.0");
    expect(req.departures).toHaveLength(2);

    for (const file of ["analyze.mock.json", "analyze.partial.json"]) {
      const resp = JSON.parse(
        readFileSync(resolve(__dirname, `../../../fixtures/${file}`), "utf8")
      ) as AnalyzeResponse;
      expect(resp.schemaVersion).toBe("1.0");
      expect(resp.route.segments.length).toBeGreaterThanOrEqual(10);
      for (const dep of resp.departures) {
        const sum = Object.values(dep.totals.byBandM).reduce((a, b) => a + b, 0);
        expect(Math.abs(sum - dep.totals.totalM)).toBeLessThanOrEqual(resp.config.toleranceM);
      }
      const roundTrip = JSON.parse(JSON.stringify(resp)) as AnalyzeResponse;
      expect(roundTrip).toEqual(resp);
    }
  });
});
