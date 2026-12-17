import { describe, expect, it, vi } from "vitest";
import type { RouteSegment } from "@fogahead/contracts";
import { fetchOpenMeteoForecast } from "../src/weather/openMeteo.js";

function makeSegments(count: number): RouteSegment[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `r-s${String(i).padStart(3, "0")}`,
    index: i,
    startM: i * 10000,
    endM: (i + 1) * 10000,
    lengthM: 10000,
    midpoint: [77.2 + i * 0.05, 28.6 - i * 0.05],
    geometry: {
      type: "LineString",
      coordinates: [
        [77.2 + i * 0.05, 28.6 - i * 0.05],
        [77.25 + i * 0.05, 28.55 - i * 0.05],
      ],
    },
  }));
}

const NOW = "2026-12-17T12:00:00Z";
const T0 = Math.floor(Date.parse("2026-12-18T00:00:00Z") / 1000);
const T1 = T0 + 3600;

describe("open-meteo weather adapter", () => {
  it("succeeds on batched request and emits MODEL_RUN_TIME_UNAVAILABLE and GRID_COARSER_THAN_SAMPLING", async () => {
    const segs = makeSegments(2);
    const fetchFn = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            latitude: 28.5,
            longitude: 77.25,
            hourly: { time: [T0, T1], visibility: [300, 1200] },
          },
          {
            latitude: 28.5,
            longitude: 77.25,
            hourly: { time: [T0, T1], visibility: [400, 1500] },
          },
        ]),
        { status: 200 }
      )
    ) as unknown as typeof fetch;

    const res = await fetchOpenMeteoForecast({ segments: segs, nowUtc: NOW, fetchFn });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.table.fetchedAtUtc).toBe(NOW);
      expect(res.table.modelRunTimeUtc).toBeNull();
      expect(res.table.points).toHaveLength(2);
      expect(res.table.points[0].grid).toEqual([77.25, 28.5]);
      expect(res.warnings.some((w) => w.code === "MODEL_RUN_TIME_UNAVAILABLE")).toBe(true);
      expect(res.warnings.some((w) => w.code === "GRID_COARSER_THAN_SAMPLING")).toBe(true);
    }
  });

  it("preserves nulls when some values are null", async () => {
    const segs = makeSegments(1);
    const fetchFn = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          latitude: 28.6,
          longitude: 77.2,
          hourly: { time: [T0, T1], visibility: [null, 900] },
        }),
        { status: 200 }
      )
    ) as unknown as typeof fetch;

    const res = await fetchOpenMeteoForecast({ segments: segs, nowUtc: NOW, fetchFn });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.table.points[0].series[0].visibilityM).toBeNull();
      expect(res.table.points[0].series[1].visibilityM).toBe(900);
    }
  });

  it("returns FORECAST_UNAVAILABLE when all values are null", async () => {
    const segs = makeSegments(1);
    const fetchFn = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          latitude: 28.6,
          longitude: 77.2,
          hourly: { time: [T0, T1], visibility: [null, null] },
        }),
        { status: 200 }
      )
    ) as unknown as typeof fetch;

    const res = await fetchOpenMeteoForecast({ segments: segs, nowUtc: NOW, fetchFn });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("FORECAST_UNAVAILABLE");
  });

  it("retries once on timeout and succeeds on second attempt", async () => {
    const segs = makeSegments(1);
    const err = new Error("Aborted");
    err.name = "AbortError";
    const fetchFn = vi
      .fn()
      .mockRejectedValueOnce(err)
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            latitude: 28.6,
            longitude: 77.2,
            hourly: { time: [T0], visibility: [500] },
          }),
          { status: 200 }
        )
      ) as unknown as typeof fetch;

    const res = await fetchOpenMeteoForecast({ segments: segs, nowUtc: NOW, fetchFn });
    expect(res.ok).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("returns UPSTREAM_TIMEOUT after two timeouts", async () => {
    const segs = makeSegments(1);
    const err = new Error("Aborted");
    err.name = "AbortError";
    const fetchFn = vi.fn().mockRejectedValue(err) as unknown as typeof fetch;

    const res = await fetchOpenMeteoForecast({ segments: segs, nowUtc: NOW, fetchFn });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("UPSTREAM_TIMEOUT");
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("returns RATE_LIMITED on HTTP 429 without retry", async () => {
    const segs = makeSegments(1);
    const fetchFn = vi.fn().mockResolvedValue(new Response("rate limit", { status: 429 })) as unknown as typeof fetch;

    const res = await fetchOpenMeteoForecast({ segments: segs, nowUtc: NOW, fetchFn });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("RATE_LIMITED");
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("retries once on HTTP 500 and succeeds", async () => {
    const segs = makeSegments(1);
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(new Response("err", { status: 500 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            latitude: 28.6,
            longitude: 77.2,
            hourly: { time: [T0], visibility: [1000] },
          }),
          { status: 200 }
        )
      ) as unknown as typeof fetch;

    const res = await fetchOpenMeteoForecast({ segments: segs, nowUtc: NOW, fetchFn });
    expect(res.ok).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("returns FORECAST_UNAVAILABLE on missing visibility variable or malformed JSON", async () => {
    const segs = makeSegments(1);
    const fetchMissing = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ latitude: 28.6, longitude: 77.2, hourly: { time: [T0] } }), {
        status: 200,
      })
    ) as unknown as typeof fetch;
    const r1 = await fetchOpenMeteoForecast({ segments: segs, nowUtc: NOW, fetchFn: fetchMissing });
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.code).toBe("FORECAST_UNAVAILABLE");

    const fetchBadJson = vi.fn().mockResolvedValue(new Response("{bad", { status: 200 })) as unknown as typeof fetch;
    const r2 = await fetchOpenMeteoForecast({ segments: segs, nowUtc: NOW, fetchFn: fetchBadJson });
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.code).toBe("FORECAST_UNAVAILABLE");
  });

  it("handles reordered location_id and short visibility arrays", async () => {
    const segs = makeSegments(2);
    const fetchFn = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            location_id: 1,
            latitude: 28.55,
            longitude: 77.25,
            hourly: { time: [T0, T1], visibility: [2000] }, // short array
          },
          {
            location_id: 0,
            latitude: 28.6,
            longitude: 77.2,
            hourly: { time: [T0, T1], visibility: [300, 400] },
          },
        ]),
        { status: 200 }
      )
    ) as unknown as typeof fetch;

    const res = await fetchOpenMeteoForecast({ segments: segs, nowUtc: NOW, fetchFn });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.table.points[0].series[0].visibilityM).toBe(300);
      expect(res.table.points[1].series[0].visibilityM).toBe(2000);
      expect(res.table.points[1].series[1].visibilityM).toBeNull();
    }
  });

  it("chunks requests when segment count exceeds chunkSize", async () => {
    const segs = makeSegments(5);
    const fetchFn = vi.fn().mockImplementation(async (url: string) => {
      const parsed = new URL(url);
      const count = parsed.searchParams.get("latitude")!.split(",").length;
      const body = Array.from({ length: count }, (_, idx) => ({
        latitude: 28.5 + idx * 0.01,
        longitude: 77.2 + idx * 0.01,
        hourly: { time: [T0], visibility: [1500] },
      }));
      return new Response(JSON.stringify(body), { status: 200 });
    }) as unknown as typeof fetch;

    const res = await fetchOpenMeteoForecast({
      segments: segs,
      nowUtc: NOW,
      fetchFn,
      chunkSize: 2,
    });
    expect(res.ok).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(3); // 2 + 2 + 1
    if (res.ok) {
      expect(res.table.points).toHaveLength(5);
    }
  });
});
