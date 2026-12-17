import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { PLACES } from "../src/places.js";
import { resolveRoute } from "../src/routing/index.js";
import type { GeoRoutesClientLike } from "../src/routing/routesV2.js";

const ORIGIN = PLACES["delhi-kashmere-gate"];
const DEST = PLACES["agra-fort"];

function makeRoutesV2Client(
  impl: () => Promise<unknown>
): GeoRoutesClientLike {
  return {
    send: vi.fn().mockImplementation(impl) as GeoRoutesClientLike["send"],
  };
}

describe("routing adapters & fallback ladder", () => {
  it("succeeds with Routes v2 when valid route and spans are returned", async () => {
    const client = makeRoutesV2Client(async () => ({
      LegGeometryFormat: "Simple",
      PricingBucket: "Standard",
      Notices: [],
      Routes: [
        {
          MajorRoadLabels: [],
          Summary: { Distance: 200_000, Duration: 10_800 },
          Legs: [
            {
              TravelMode: "Car",
              Type: "Vehicle",
              Geometry: {
                LineString: [
                  [77.228, 28.667],
                  [77.6, 27.9],
                  [78.021, 27.18],
                ],
              },
              VehicleLegDetails: {
                Spans: [
                  { Distance: 100_000, Duration: 5400 },
                  { Distance: 100_000, Duration: 5400 },
                ],
              },
            },
          ],
        },
      ],
    }));

    const res = await resolveRoute(ORIGIN, DEST, {
      routesV2Client: client,
      nowUtc: "2026-12-17T12:00:00Z",
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.route.source).toBe("amazon-location-routes-v2");
      expect(res.route.totalDistanceM).toBe(200_000);
      expect(res.route.spans).toHaveLength(2);
      expect(res.warnings).toHaveLength(0);
    }
  });

  it("falls back to OSRM on Routes v2 error when ROUTING_OSRM_URL is provided", async () => {
    const client = makeRoutesV2Client(async () => {
      throw new Error("Routes v2 down");
    });
    const fetchFn = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          code: "Ok",
          routes: [
            {
              distance: 210_000,
              duration: 11_000,
              geometry: {
                type: "LineString",
                coordinates: [
                  [77.228, 28.667],
                  [78.021, 27.18],
                ],
              },
            },
          ],
        }),
        { status: 200 }
      )
    ) as unknown as typeof fetch;

    const res = await resolveRoute(ORIGIN, DEST, {
      routesV2Client: client,
      osrmBaseUrl: "https://osrm.example.com",
      fetchFn,
      predefinedPath: "/nonexistent/predefined.json",
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.route.source).toBe("osrm");
      expect(res.route.totalDistanceM).toBe(210_000);
    }
  });

  it("falls back to predefined route file when Routes v2 fails and OSRM is unset", async () => {
    const dir = mkdtempSync(join(tmpdir(), "fogahead-predef-"));
    try {
      const file = join(dir, "predefined-route.json");
      writeFileSync(
        file,
        JSON.stringify({
          routeId: "delhi-agra-v1",
          coordinates: [
            [77.228, 28.667],
            [78.021, 27.18],
          ],
          totalDistanceM: 200_000,
          totalDurationS: 10_800,
          attribution: "OSM ODbL export",
        })
      );

      const client = makeRoutesV2Client(async () => {
        throw new Error("Routes v2 unavailable");
      });
      const res = await resolveRoute(ORIGIN, DEST, {
        routesV2Client: client,
        osrmBaseUrl: "",
        predefinedPath: file,
      });
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.route.source).toBe("predefined");
        expect(res.warnings.some((w) => w.code === "ROUTE_PREDEFINED")).toBe(true);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects empty geometry, one-point geometry, and zero-length route", async () => {
    for (const lineString of [
      [],
      [[77.228, 28.667]],
      [
        [77.228, 28.667],
        [77.228, 28.667],
      ],
    ]) {
      const client = makeRoutesV2Client(async () => ({
        Routes: [
          {
            Summary: { Distance: 1000, Duration: 60 },
            Legs: [{ Geometry: { LineString: lineString } }],
          },
        ],
      }));
      const res = await resolveRoute(ORIGIN, DEST, {
        routesV2Client: client,
        osrmBaseUrl: "",
        predefinedPath: "/nonexistent/predefined.json",
      });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.code).toBe("ROUTING_UNAVAILABLE");
        expect(res.message).toContain("predefined route file missing");
      }
    }
  });

  it("reports UPSTREAM_TIMEOUT when all sources fail and a provider timed out", async () => {
    const client = makeRoutesV2Client(async () => {
      const err = new Error("Request aborted");
      err.name = "AbortError";
      throw err;
    });
    const res = await resolveRoute(ORIGIN, DEST, {
      routesV2Client: client,
      osrmBaseUrl: "",
      predefinedPath: "/nonexistent/predefined.json",
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe("UPSTREAM_TIMEOUT");
      expect(res.message).toContain("predefined route file missing");
    }
  });
});
