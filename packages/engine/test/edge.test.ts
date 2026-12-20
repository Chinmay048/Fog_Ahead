import { describe, expect, it } from "vitest";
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

const SHORT_ROUTE: NormalizedRoute = {
  routeId: "edge",
  source: "osrm",
  coordinates: [
    [77.2, 28.6],
    [77.25, 28.6],
  ],
  totalDistanceM: 5000,
  totalDurationS: 0,
};

function evalSingleVisibility(val: unknown): { status: string; band: string } {
  const plan = planSamples(SHORT_ROUTE, DEFAULT_ENGINE_CONFIG);
  const forecast: ForecastTable = {
    fetchedAtUtc: "2026-12-18T00:00:00Z",
    modelRunTimeUtc: "2026-12-18T00:00:00Z",
    points: [
      {
        segmentId: plan.segments[0].id,
        requested: plan.segments[0].midpoint,
        grid: plan.segments[0].midpoint,
        series: [{ validUtc: "2026-12-18T01:00:00Z", visibilityM: val as number }],
      },
    ],
  };
  const res = evaluate({
    route: SHORT_ROUTE,
    plan,
    departures: ["2026-12-18T01:00:00Z", "2026-12-18T01:00:00Z"],
    forecast,
    nowUtc: "2026-12-18T00:30:00Z",
    cfg: DEFAULT_ENGINE_CONFIG,
  });
  return {
    status: res.departures[0].assessments[0].status,
    band: res.departures[0].assessments[0].band,
  };
}

describe("engine edge cases and properties", () => {
  it.each([
    [0, "ok", "lt200"],
    [199, "ok", "lt200"],
    [200, "ok", "m200_500"],
    [499, "ok", "m200_500"],
    [500, "ok", "m500_1000"],
    [999, "ok", "m500_1000"],
    [1000, "ok", "m1000_5000"],
    [4999, "ok", "m1000_5000"],
    [5000, "ok", "ge5000"],
    [-1, "malformed", "unknown"],
    [Number.NaN, "malformed", "unknown"],
    [Number.POSITIVE_INFINITY, "malformed", "unknown"],
    ["300", "malformed", "unknown"],
    [undefined, "null_value", "unknown"],
  ])("band & value handling for %p", (val, expectedStatus, expectedBand) => {
    const out = evalSingleVisibility(val);
    expect(out.status).toBe(expectedStatus);
    expect(out.band).toBe(expectedBand);
    if (expectedStatus === "ok") {
      expect(classifyVisibility(val as number, DEFAULT_ENGINE_CONFIG.bandsM)).toBe(expectedBand);
    }
  });

  it("ETA match: on-hour, +-29/30/31 min, exact tie, before first, after last, IST midnight", () => {
    const plan = planSamples(SHORT_ROUTE, DEFAULT_ENGINE_CONFIG);
    const forecast: ForecastTable = {
      fetchedAtUtc: "2026-12-18T00:00:00Z",
      modelRunTimeUtc: "2026-12-18T00:00:00Z",
      points: [
        {
          segmentId: plan.segments[0].id,
          requested: plan.segments[0].midpoint,
          grid: plan.segments[0].midpoint,
          series: [
            { validUtc: "2026-12-18T01:00:00Z", visibilityM: 250 },
            { validUtc: "2026-12-18T02:00:00Z", visibilityM: 2500 },
          ],
        },
      ],
    };

    const cases: Array<[string, string, string | null]> = [
      ["2026-12-18T01:00:00Z", "ok", "2026-12-18T01:00:00Z"],
      ["2026-12-18T00:31:00Z", "ok", "2026-12-18T01:00:00Z"], // -29
      ["2026-12-18T01:29:00Z", "ok", "2026-12-18T01:00:00Z"], // +29
      ["2026-12-18T00:30:00Z", "ok", "2026-12-18T01:00:00Z"], // -30
      ["2026-12-18T01:30:00Z", "ok", "2026-12-18T01:00:00Z"], // +30 exact tie -> earlier
      ["2026-12-18T00:29:00Z", "out_of_window", null], // -31 before first
      ["2026-12-18T02:31:00Z", "out_of_window", null], // +31 after last
    ];

    for (const [dep, status, validUtc] of cases) {
      const r = evaluate({
        route: SHORT_ROUTE,
        plan,
        departures: [dep, dep],
        forecast,
        nowUtc: "2026-12-18T00:00:00Z",
        cfg: DEFAULT_ENGINE_CONFIG,
      });
      expect(r.departures[0].assessments[0].status).toBe(status);
      expect(r.departures[0].assessments[0].forecastValidUtc).toBe(validUtc);
    }

    // Departure crossing IST midnight: 18:15Z (23:45 IST) -> 18:30Z (00:00 IST) -> 18:45Z (00:15 IST next day)
    expect(formatIstLabel(Date.parse("2026-12-17T18:15:00Z"))).toBe("Thu 17 Dec, 23:45 IST");
    expect(formatIstLabel(Date.parse("2026-12-17T18:45:00Z"))).toBe("Fri 18 Dec, 00:15 IST");
    const rIstMidnight = evaluate({
      route: SHORT_ROUTE,
      plan,
      departures: ["2026-12-17T18:30:00Z", "2026-12-18T01:00:00Z"],
      forecast,
      nowUtc: "2026-12-17T18:00:00Z",
      cfg: DEFAULT_ENGINE_CONFIG,
    });
    expect(rIstMidnight.departures[0].departureIstLabel).toBe("Fri 18 Dec, 00:00 IST");
  });

  it("freshness: fetched 359/360/361 min, model run 23h/25h, modelRunTimeUtc null", () => {
    const plan = planSamples(SHORT_ROUTE, DEFAULT_ENGINE_CONFIG);
    const makeF = (fetchedAtUtc: string, modelRunTimeUtc: string | null): ForecastTable => ({
      fetchedAtUtc,
      modelRunTimeUtc,
      points: [
        {
          segmentId: plan.segments[0].id,
          requested: plan.segments[0].midpoint,
          grid: plan.segments[0].midpoint,
          series: [{ validUtc: "2026-12-18T06:00:00Z", visibilityM: 800 }],
        },
      ],
    });

    const r359 = evaluate({
      route: SHORT_ROUTE,
      plan,
      departures: ["2026-12-18T06:00:00Z", "2026-12-18T06:00:00Z"],
      forecast: makeF("2026-12-18T00:01:00Z", "2026-12-18T00:00:00Z"),
      nowUtc: "2026-12-18T06:00:00Z",
      cfg: DEFAULT_ENGINE_CONFIG,
    });
    expect(r359.departures[0].assessments[0].status).toBe("ok");

    const r360 = evaluate({
      route: SHORT_ROUTE,
      plan,
      departures: ["2026-12-18T06:00:00Z", "2026-12-18T06:00:00Z"],
      forecast: makeF("2026-12-18T00:00:00Z", "2026-12-18T00:00:00Z"),
      nowUtc: "2026-12-18T06:00:00Z",
      cfg: DEFAULT_ENGINE_CONFIG,
    });
    expect(r360.departures[0].assessments[0].status).toBe("ok");

    const r361 = evaluate({
      route: SHORT_ROUTE,
      plan,
      departures: ["2026-12-18T06:00:00Z", "2026-12-18T06:00:00Z"],
      forecast: makeF("2026-12-17T23:59:00Z", "2026-12-18T00:00:00Z"),
      nowUtc: "2026-12-18T06:00:00Z",
      cfg: DEFAULT_ENGINE_CONFIG,
    });
    expect(r361.departures[0].assessments[0].status).toBe("stale");

    // Model run 23h vs 25h old (fetched 1 min ago)
    const r23h = evaluate({
      route: SHORT_ROUTE,
      plan,
      departures: ["2026-12-18T06:00:00Z", "2026-12-18T06:00:00Z"],
      forecast: makeF("2026-12-18T05:59:00Z", "2026-12-17T07:00:00Z"),
      nowUtc: "2026-12-18T06:00:00Z",
      cfg: DEFAULT_ENGINE_CONFIG,
    });
    expect(r23h.departures[0].assessments[0].status).toBe("ok");

    const r25h = evaluate({
      route: SHORT_ROUTE,
      plan,
      departures: ["2026-12-18T06:00:00Z", "2026-12-18T06:00:00Z"],
      forecast: makeF("2026-12-18T05:59:00Z", "2026-12-17T05:00:00Z"),
      nowUtc: "2026-12-18T06:00:00Z",
      cfg: DEFAULT_ENGINE_CONFIG,
    });
    expect(r25h.departures[0].assessments[0].status).toBe("stale");

    // modelRunTimeUtc null
    const rNull = evaluate({
      route: SHORT_ROUTE,
      plan,
      departures: ["2026-12-18T06:00:00Z", "2026-12-18T06:00:00Z"],
      forecast: makeF("2026-12-18T05:59:00Z", null),
      nowUtc: "2026-12-18T06:00:00Z",
      cfg: DEFAULT_ENGINE_CONFIG,
    });
    expect(rNull.departures[0].assessments[0].status).toBe("ok");
    expect(rNull.warnings.some((w) => w.code === "MODEL_RUN_TIME_UNAVAILABLE")).toBe(true);
  });

  it("comparison thresholds: coverage 79% vs 80%, gap 10 vs 11 pts, materiality boundary, identical", () => {
    // 100 km route -> 10 segments of 10 km each; materiality = max(5 km, 10% of 100 km) = 10 km
    const route100: NormalizedRoute = {
      routeId: "cmp",
      source: "osrm",
      coordinates: [
        [77.228, 28.667],
        [78.021, 27.18],
      ],
      totalDistanceM: 100_000,
      totalDurationS: 0,
    };
    const plan100 = planSamples(route100, DEFAULT_ENGINE_CONFIG);

    const makeTable = (
      visA: (number | null)[],
      visB: (number | null)[]
    ): ForecastTable => ({
      fetchedAtUtc: "2026-12-18T00:00:00Z",
      modelRunTimeUtc: "2026-12-18T00:00:00Z",
      points: plan100.segments.map((s, idx) => ({
        segmentId: s.id,
        requested: s.midpoint,
        grid: s.midpoint,
        series: [
          { validUtc: "2026-12-18T01:00:00Z", visibilityM: visA[idx] },
          { validUtc: "2026-12-18T03:00:00Z", visibilityM: visB[idx] },
        ],
      })),
    });

    // A 100% known, B 50% known -> suppressed
    const r50 = evaluate({
      route: route100,
      plan: plan100,
      departures: ["2026-12-18T01:00:00Z", "2026-12-18T03:00:00Z"],
      forecast: makeTable(
        Array(10).fill(300),
        [300, 300, 300, 300, 300, null, null, null, null, null]
      ),
      nowUtc: "2026-12-18T00:00:00Z",
      cfg: DEFAULT_ENGINE_CONFIG,
    });
    expect(r50.comparison.verdict).toBe("suppressed_insufficient_coverage");
    expect(r50.warnings.some((w) => w.code === "COMPARISON_SUPPRESSED")).toBe(true);

    // 79% vs 80%: use 100 segments? Simpler: 20 segments on 200 km route? Or 100 segments with interval 2000m on 200km? Max samples is 60!
    // With 50 segments (100km at 2km interval): 40/50 = 80%, 39/50 = 78%. Or custom cfg with maxSamples: 100 -> 100 segments: 79/100 = 79%, 80/100 = 80%.
    const cfg100 = { ...DEFAULT_ENGINE_CONFIG, sampleIntervalM: 2000, maxSamples: 100 };
    const route200 = { ...route100, totalDistanceM: 200_000 };
    const plan200 = planSamples(route200, cfg100); // 100 segments
    const makeTable200 = (nullA: number, nullB: number, lowA: number, lowB: number): ForecastTable => ({
      fetchedAtUtc: "2026-12-18T00:00:00Z",
      modelRunTimeUtc: "2026-12-18T00:00:00Z",
      points: plan200.segments.map((s, idx) => ({
        segmentId: s.id,
        requested: s.midpoint,
        grid: s.midpoint,
        series: [
          {
            validUtc: "2026-12-18T01:00:00Z",
            visibilityM: idx < nullA ? null : idx < nullA + lowA ? 300 : 6000,
          },
          {
            validUtc: "2026-12-18T03:00:00Z",
            visibilityM: idx < nullB ? null : idx < nullB + lowB ? 300 : 6000,
          },
        ],
      })),
    });

    // 79% known (21 nulls) vs 80% known (20 nulls) -> suppressed
    const r79 = evaluate({
      route: route200,
      plan: plan200,
      departures: ["2026-12-18T01:00:00Z", "2026-12-18T03:00:00Z"],
      forecast: makeTable200(21, 20, 50, 0),
      nowUtc: "2026-12-18T00:00:00Z",
      cfg: cfg100,
    });
    expect(r79.comparison.verdict).toBe("suppressed_insufficient_coverage");

    // 80% vs 90% (gap = 10 pts) -> allowed; 80% vs 91% (gap = 11 pts) -> suppressed
    const rGap10 = evaluate({
      route: route200,
      plan: plan200,
      departures: ["2026-12-18T01:00:00Z", "2026-12-18T03:00:00Z"],
      forecast: makeTable200(20, 10, 50, 0),
      nowUtc: "2026-12-18T00:00:00Z",
      cfg: cfg100,
    });
    expect(rGap10.comparison.verdict).toBe("B_lower_forecast_exposure");

    const rGap11 = evaluate({
      route: route200,
      plan: plan200,
      departures: ["2026-12-18T01:00:00Z", "2026-12-18T03:00:00Z"],
      forecast: makeTable200(20, 9, 50, 0),
      nowUtc: "2026-12-18T00:00:00Z",
      cfg: cfg100,
    });
    expect(rGap11.comparison.verdict).toBe("suppressed_insufficient_coverage");

    // Materiality threshold: 10% of 200km = 20km (10 segments). 9 segments (18km) -> no_material_difference; 10 segments (20km) -> B_lower_forecast_exposure
    const rJustBelow = evaluate({
      route: route200,
      plan: plan200,
      departures: ["2026-12-18T01:00:00Z", "2026-12-18T03:00:00Z"],
      forecast: makeTable200(0, 0, 9, 0),
      nowUtc: "2026-12-18T00:00:00Z",
      cfg: cfg100,
    });
    expect(rJustBelow.comparison.verdict).toBe("no_material_difference");

    const rAtThreshold = evaluate({
      route: route200,
      plan: plan200,
      departures: ["2026-12-18T01:00:00Z", "2026-12-18T03:00:00Z"],
      forecast: makeTable200(0, 0, 10, 0),
      nowUtc: "2026-12-18T00:00:00Z",
      cfg: cfg100,
    });
    expect(rAtThreshold.comparison.verdict).toBe("B_lower_forecast_exposure");

    // Identical inputs -> no_material_difference
    const rSame = evaluate({
      route: route200,
      plan: plan200,
      departures: ["2026-12-18T01:00:00Z", "2026-12-18T03:00:00Z"],
      forecast: makeTable200(0, 0, 20, 20),
      nowUtc: "2026-12-18T00:00:00Z",
      cfg: cfg100,
    });
    expect(rSame.comparison.verdict).toBe("no_material_difference");
  });

  it("sampling: short, >60 cap, zero/1-pt/dup errors, swapped coords, provider distance 1.9% vs 2.1% off", () => {
    expect(planSamples({ ...SHORT_ROUTE, totalDistanceM: 500 }, DEFAULT_ENGINE_CONFIG).segments).toHaveLength(1);
    expect(planSamples({ ...SHORT_ROUTE, totalDistanceM: 1_000_000 }, DEFAULT_ENGINE_CONFIG).segments).toHaveLength(60);

    expect(() => planSamples({ ...SHORT_ROUTE, coordinates: [] }, DEFAULT_ENGINE_CONFIG)).toThrow(EngineError);
    expect(() => planSamples({ ...SHORT_ROUTE, coordinates: [[77.2, 28.6]] }, DEFAULT_ENGINE_CONFIG)).toThrow(EngineError);
    const dupMidPlan = planSamples(
      {
        ...SHORT_ROUTE,
        coordinates: [
          [77.2, 28.6],
          [77.2, 28.6],
          [77.25, 28.6],
        ],
      },
      DEFAULT_ENGINE_CONFIG
    );
    expect(dupMidPlan.segments.length).toBeGreaterThanOrEqual(1);
    expect(() =>
      planSamples(
        {
          ...SHORT_ROUTE,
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
          ...SHORT_ROUTE,
          coordinates: [
            [28.6, 77.2],
            [27.2, 78.0],
          ],
        },
        DEFAULT_ENGINE_CONFIG
      )
    ).toThrow(EngineError);

    const basePlan = planSamples({ ...SHORT_ROUTE, totalDistanceM: null }, DEFAULT_ENGINE_CONFIG);
    const hav = basePlan.haversineDistanceM;
    const p19 = planSamples({ ...SHORT_ROUTE, totalDistanceM: hav * 1.019 }, DEFAULT_ENGINE_CONFIG);
    const p21 = planSamples({ ...SHORT_ROUTE, totalDistanceM: hav * 1.021 }, DEFAULT_ENGINE_CONFIG);
    expect(p19.distanceDiscrepancyFraction).toBeLessThan(0.02);
    expect(p21.distanceDiscrepancyFraction).toBeGreaterThan(0.02);
    expect(p21.totalDistanceM).toBeCloseTo(hav * 1.021, 3);
  });

  it("conservation and determinism across 200 seeded pseudo-random routes/forecasts", () => {
    let seed = 1337;
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    for (let trial = 0; trial < 200; trial++) {
      const pts = 2 + Math.floor(rand() * 5);
      const coords: [number, number][] = [];
      let lon = 76 + rand() * 3;
      let lat = 26 + rand() * 3;
      for (let p = 0; p < pts; p++) {
        coords.push([lon, lat]);
        lon += 0.05 + rand() * 0.25;
        lat += (rand() - 0.5) * 0.2;
      }

      const route: NormalizedRoute = {
        routeId: `lcg-${trial}`,
        source: "osrm",
        coordinates: coords,
        totalDistanceM: null,
        totalDurationS: 1800 + Math.floor(rand() * 14400),
      };
      const snapshotRoute = JSON.stringify(route);

      const plan = planSamples(route, DEFAULT_ENGINE_CONFIG);
      const forecast: ForecastTable = {
        fetchedAtUtc: "2026-12-18T00:00:00Z",
        modelRunTimeUtc: rand() < 0.2 ? null : "2026-12-18T00:00:00Z",
        points: plan.segments.map((s) => ({
          segmentId: s.id,
          requested: s.midpoint,
          grid: [s.midpoint[0] + 0.01, s.midpoint[1] - 0.01],
          series: [0, 1, 2, 3, 4, 5, 6].map((h) => ({
            validUtc: `2026-12-18T0${h}:00:00Z`,
            visibilityM: rand() < 0.15 ? null : Math.floor(rand() * 8000),
          })),
        })),
      };
      const snapshotForecast = JSON.stringify(forecast);

      const out1 = evaluate({
        route,
        plan,
        departures: ["2026-12-18T00:30:00Z", "2026-12-18T02:30:00Z"],
        forecast,
        nowUtc: "2026-12-18T00:00:00Z",
        cfg: DEFAULT_ENGINE_CONFIG,
      });
      const out2 = evaluate({
        route,
        plan,
        departures: ["2026-12-18T00:30:00Z", "2026-12-18T02:30:00Z"],
        forecast,
        nowUtc: "2026-12-18T00:00:00Z",
        cfg: DEFAULT_ENGINE_CONFIG,
      });

      expect(out1).toEqual(out2);
      expect(JSON.stringify(route)).toBe(snapshotRoute);
      expect(JSON.stringify(forecast)).toBe(snapshotForecast);

      for (const dep of out1.departures) {
        const sum = Object.values(dep.totals.byBandM).reduce((a, b) => a + b, 0);
        expect(Math.abs(sum - dep.totals.totalM)).toBeLessThanOrEqual(DEFAULT_ENGINE_CONFIG.toleranceM);
      }
      expect(out1.departures[0].assessments.map((a) => a.segmentId)).toEqual(
        out1.departures[1].assessments.map((a) => a.segmentId)
      );
    }
  });

  it("covers remaining forecast matching, unknown point, and freshness edges", () => {
    const plan = planSamples(SHORT_ROUTE, DEFAULT_ENGINE_CONFIG);
    const segment = plan.segments[0];

    const makeForecast = (
      series: ForecastTable["points"][number]["series"],
      fetchedAtUtc = "2026-12-18T05:59:00Z",
      modelRunTimeUtc: string | null = "2026-12-18T06:00:00Z"
    ): ForecastTable => ({
      fetchedAtUtc,
      modelRunTimeUtc,
      points: [{
        segmentId: segment.id,
        requested: segment.midpoint,
        grid: segment.midpoint,
        series,
      }],
    });

    const run = (forecast: ForecastTable) => evaluate({
      route: SHORT_ROUTE,
      plan,
      departures: ["2026-12-18T06:00:00Z", "2026-12-18T06:00:00Z"],
      forecast,
      nowUtc: "2026-12-18T06:00:00Z",
      cfg: DEFAULT_ENGINE_CONFIG,
    });

    // Unsorted series: nearest timestamp must still be selected.
    const unsorted = run(makeForecast([
      { validUtc: "2026-12-18T07:00:00Z", visibilityM: 2500 },
      { validUtc: "2026-12-18T06:00:00Z", visibilityM: 250 },
    ]));
    expect(unsorted.departures[0].assessments[0].forecastValidUtc)
      .toBe("2026-12-18T06:00:00Z");

    // Duplicate timestamps: first matching entry currently wins.
    const duplicateTime = run(makeForecast([
      { validUtc: "2026-12-18T06:00:00Z", visibilityM: 250 },
      { validUtc: "2026-12-18T06:00:00Z", visibilityM: 2500 },
    ]));
    expect(duplicateTime.departures[0].assessments[0].visibilityM).toBe(250);

    // Unknown segment IDs are ignored and do not change the result.
    const baseForecast = makeForecast([
      { validUtc: "2026-12-18T06:00:00Z", visibilityM: 250 },
    ]);
    const withExtraPoint = structuredClone(baseForecast);
    withExtraPoint.points.push({
      ...baseForecast.points[0],
      segmentId: "unknown-segment-id",
    });
    expect(run(withExtraPoint)).toEqual(run(baseForecast));

    // Exactly 24 hours old is not stale.
    const exactly24h = run(makeForecast(
      [{ validUtc: "2026-12-18T06:00:00Z", visibilityM: 250 }],
      "2026-12-18T05:59:00Z",
      "2026-12-17T06:00:00Z"
    ));
    expect(exactly24h.departures[0].assessments[0].status).toBe("ok");

    // Future fetch and model timestamps are currently not marked stale.
    const futureTimes = run(makeForecast(
      [{ validUtc: "2026-12-18T06:00:00Z", visibilityM: 250 }],
      "2026-12-18T07:00:00Z",
      "2026-12-18T07:00:00Z"
    ));
    expect(futureTimes.departures[0].assessments[0].status).toBe("ok");
  });
});
