import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createHandler } from "../src/handler.js";
import { isWithinIndiaBbox, searchIndiaPlaces, validatePlacesQuery } from "../src/placeSearch.js";
import { validateAnalyzeRequest } from "../src/validate.js";

const NOW = "2026-12-19T12:00:00Z";

describe("placeSearch", () => {
  it("validates query length boundaries", () => {
    expect(validatePlacesQuery("").ok).toBe(false);
    expect(validatePlacesQuery("a").ok).toBe(false);
    expect(validatePlacesQuery("  a  ").ok).toBe(false);
    expect(validatePlacesQuery("x".repeat(81)).ok).toBe(false);
    expect(validatePlacesQuery("Mathura")).toEqual({ ok: true, query: "Mathura" });
  });

  it("checks India bounding box", () => {
    expect(isWithinIndiaBbox(28.61, 77.21)).toBe(true); // Delhi
    expect(isWithinIndiaBbox(51.5, -0.12)).toBe(false); // London
    expect(isWithinIndiaBbox(1.35, 103.82)).toBe(false); // Singapore
  });

  it("queries GeoPlacesClient with IND filter, bias, and max 5 results", async () => {
    const send = vi.fn().mockResolvedValue({
      ResultItems: [
        {
          Title: "Mathura, Uttar Pradesh, India",
          PlaceId: "p-mathura",
          Position: [77.6737, 27.4924],
        },
        {
          Title: "Outside India Filtered",
          PlaceId: "p-london",
          Position: [-0.1276, 51.5072],
        },
      ],
    });
    const results = await searchIndiaPlaces("Mathura", { client: { send } });
    expect(send).toHaveBeenCalledTimes(1);
    const input = send.mock.calls[0][0].input;
    expect(input.Filter).toEqual({ IncludeCountries: ["IND"] });
    expect(input.MaxResults).toBe(5);
    expect(input.BiasPosition).toEqual([77.21, 28.61]);
    expect(results).toEqual([
      {
        placeId: "p-mathura",
        label: "Mathura, Uttar Pradesh, India",
        lat: 27.4924,
        lon: 77.6737,
      },
    ]);
  });

  it("falls back to curated landmarks when SearchText returns empty results", async () => {
    const send = vi.fn().mockResolvedValue({ ResultItems: [] });
    const results = await searchIndiaPlaces("lucknow", { client: { send } });
    expect(results.length).toBeGreaterThanOrEqual(1);
    expect(results[0].placeId).toBe("lucknow-charbagh");
  });

  it("falls back to curated landmarks when SearchText throws an error", async () => {
    const send = vi.fn().mockRejectedValue(new Error("AccessDeniedException"));
    const results = await searchIndiaPlaces("jaipur", { client: { send } });
    expect(results.length).toBeGreaterThanOrEqual(1);
    expect(results[0].placeId).toBe("jaipur-sindhi-camp");
  });

  it("returns 400 on short or empty GET /v1/places?q=", async () => {
    const handle = createHandler({ weatherCache: null, logFn: () => {} });
    const res = await handle({
      rawPath: "/v1/places",
      requestContext: { http: { method: "GET", path: "/v1/places" } },
      queryStringParameters: { q: "a" },
    });
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error.code).toBe("INVALID_REQUEST");
  });

  it("returns 200 with suggestions on valid GET /v1/places?q=", async () => {
    const handle = createHandler({
      weatherCache: null,
      logFn: () => {},
      searchPlacesFn: vi.fn().mockResolvedValue([
        { placeId: "p-1", label: "Mathura, UP", lat: 27.4924, lon: 77.6737 },
      ]),
    });
    const res = await handle({
      rawPath: "/v1/places",
      requestContext: { http: { method: "GET", path: "/v1/places" } },
      queryStringParameters: { q: "Mathura" },
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.suggestions).toHaveLength(1);
    expect(body.suggestions[0].placeId).toBe("p-1");
  });

  it("rejects non-India originPoint/destinationPoint coordinates", () => {
    const res = validateAnalyzeRequest(
      JSON.stringify({
        schemaVersion: "1.0",
        originPoint: { lat: 51.5, lon: -0.12, label: "London" },
        destinationId: "agra-fort",
        departures: ["2026-12-20T01:00:00Z", "2026-12-20T04:00:00Z"],
      }),
      { requestId: "r-1", nowUtc: NOW }
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.statusCode).toBe(400);
      expect(res.body.error.code).toBe("INVALID_REQUEST");
    }
  });

  it("enforces 600 km route cap on custom India points", async () => {
    const handle = createHandler({
      weatherCache: null,
      logFn: () => {},
      nowUtc: () => NOW,
      resolveRouteFn: async () => ({
        ok: true,
        route: {
          routeId: "custom-long",
          source: "amazon-location-routes-v2",
          coordinates: [
            [77.21, 28.61],
            [72.87, 19.07],
          ],
          totalDistanceM: 1_400_000,
          totalDurationS: 80_000,
        },
        sourceLabel: "Amazon Location",
        calculatedAtUtc: NOW,
        attribution: "AWS",
        warnings: [],
      }),
    });
    const res = await handle({
      rawPath: "/v1/analyze",
      requestContext: { http: { method: "POST", path: "/v1/analyze" } },
      body: JSON.stringify({
        schemaVersion: "1.0",
        originPoint: { lat: 28.61, lon: 77.21, label: "Delhi" },
        destinationPoint: { lat: 19.07, lon: 72.87, label: "Mumbai" },
        departures: ["2026-12-20T01:00:00Z", "2026-12-20T04:00:00Z"],
      }),
    });
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error.message).toContain("600 km");
  });

  it("allows every geo-places command used in placeSearch.ts in infra/template.yaml IAM", () => {
    const src = readFileSync(resolve(process.cwd(), "apps/api/src/placeSearch.ts"), "utf8");
    const tpl = readFileSync(resolve(process.cwd(), "infra/template.yaml"), "utf8");
    const importMatch = src.match(/import\s+\{([^}]+)\}\s+from\s+"@aws-sdk\/client-geo-places"/);
    expect(importMatch).not.toBeNull();
    const commands = importMatch![1]
      .split(",")
      .map((s) => s.trim())
      .filter((s) => /^[A-Z]\w+Command$/.test(s))
      .map((s) => `geo-places:${s.replace(/Command$/, "")}`);
    expect(commands.length).toBeGreaterThan(0);
    for (const action of commands) {
      expect(tpl).toContain(`- ${action}`);
    }
  });
});
