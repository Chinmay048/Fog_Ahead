import { describe, expect, it } from "vitest";
import { PLACES, isValidCoordinate } from "../src/places.js";
import { errorHttpStatus, validateAnalyzeRequest } from "../src/validate.js";

const NOW = "2026-12-17T12:00:00Z";
const VALID_BODY = {
  schemaVersion: "1.0",
  originId: "delhi-kashmere-gate",
  destinationId: "agra-fort",
  departures: ["2026-12-18T00:30:00Z", "2026-12-18T04:30:00Z"],
};

function run(body: string | null | undefined, maxHorizonH?: number) {
  return validateAnalyzeRequest(body, {
    requestId: "req-test",
    nowUtc: NOW,
    maxHorizonH,
  });
}

describe("places & request validation", () => {
  it("exposes all 8 curated places in [lon, lat] order", () => {
    expect(Object.keys(PLACES)).toEqual([
      "delhi-kashmere-gate",
      "agra-fort",
      "lucknow-charbagh",
      "chandigarh-isbt-17",
      "jaipur-sindhi-camp",
      "amritsar-junction",
      "bareilly-junction",
      "kanpur-central",
    ]);
    expect(PLACES["delhi-kashmere-gate"].position).toEqual([77.228, 28.667]);
    expect(PLACES["agra-fort"].position).toEqual([78.021, 27.18]);
    expect(PLACES["lucknow-charbagh"].position).toEqual([80.9231, 26.8324]);
    expect(PLACES["chandigarh-isbt-17"].position).toEqual([76.7792, 30.7354]);
    expect(PLACES["jaipur-sindhi-camp"].position).toEqual([75.7996, 26.9225]);
    expect(PLACES["amritsar-junction"].position).toEqual([74.8671, 31.6332]);
    expect(PLACES["bareilly-junction"].position).toEqual([79.4103, 28.3381]);
    expect(PLACES["kanpur-central"].position).toEqual([80.3512, 26.4539]);
  });

  it("accepts all 8 curated place IDs and rejects same-place requests", () => {
    const ids = Object.keys(PLACES);
    for (let i = 0; i < ids.length; i += 1) {
      const originId = ids[i];
      const destinationId = ids[(i + 1) % ids.length];
      const res = run(JSON.stringify({ ...VALID_BODY, originId, destinationId }));
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.origin.id).toBe(originId);
        expect(res.destination.id).toBe(destinationId);
      }
    }

    const samePlace = run(
      JSON.stringify({
        ...VALID_BODY,
        originId: "bareilly-junction",
        destinationId: "bareilly-junction",
      })
    );
    expect(samePlace.ok).toBe(false);
    if (!samePlace.ok) {
      expect(samePlace.statusCode).toBe(400);
      expect(samePlace.body.error.code).toBe("INVALID_REQUEST");
    }
  });

  it("accepts a valid AnalyzeRequest", () => {
    const res = run(JSON.stringify(VALID_BODY));
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.origin.id).toBe("delhi-kashmere-gate");
      expect(res.destination.id).toBe("agra-fort");
    }
  });

  it("rejects empty body", () => {
    const res = run("");
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.statusCode).toBe(400);
      expect(res.body.error.code).toBe("INVALID_REQUEST");
    }
  });

  it("rejects non-JSON body", () => {
    const res = run("{not-json");
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.body.error.code).toBe("INVALID_REQUEST");
  });

  it("rejects oversize body (>10 KB)", () => {
    const big = JSON.stringify({ ...VALID_BODY, extra: "x".repeat(11 * 1024) });
    const res = run(big);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.body.error.code).toBe("INVALID_REQUEST");
  });

  it("rejects array instead of object", () => {
    const res = run(JSON.stringify([VALID_BODY]));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.body.error.code).toBe("INVALID_REQUEST");
  });

  it("rejects missing or mistyped fields", () => {
    const res = run(JSON.stringify({ schemaVersion: "1.0", originId: 123 }));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.body.error.code).toBe("INVALID_REQUEST");
  });

  it("rejects wrong schemaVersion", () => {
    const res = run(JSON.stringify({ ...VALID_BODY, schemaVersion: "2.0" }));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.body.error.code).toBe("INVALID_REQUEST");
  });

  it("rejects same departure twice", () => {
    const res = run(
      JSON.stringify({
        ...VALID_BODY,
        departures: ["2026-12-18T00:30:00Z", "2026-12-18T00:30:00Z"],
      })
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.body.error.code).toBe("INVALID_REQUEST");
  });

  it("rejects unparseable time", () => {
    const res = run(
      JSON.stringify({
        ...VALID_BODY,
        departures: ["2026-99-99T00:30:00Z", "2026-12-18T04:30:00Z"],
      })
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.body.error.code).toBe("INVALID_REQUEST");
  });

  it("rejects time without Z", () => {
    const res = run(
      JSON.stringify({
        ...VALID_BODY,
        departures: ["2026-12-18T00:30:00+05:30", "2026-12-18T04:30:00Z"],
      })
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.body.error.code).toBe("INVALID_REQUEST");
  });

  it("rejects unknown place with UNKNOWN_PLACE", () => {
    const res = run(JSON.stringify({ ...VALID_BODY, originId: "mumbai" }));
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.statusCode).toBe(400);
      expect(res.body.error.code).toBe("UNKNOWN_PLACE");
    }
  });

  it("rejects departure beyond MAX_HORIZON_H and in the past beyond 1h", () => {
    const tooFar = run(
      JSON.stringify({
        ...VALID_BODY,
        departures: ["2026-12-21T12:00:01Z", "2026-12-18T04:30:00Z"],
      }),
      72
    );
    expect(tooFar.ok).toBe(false);
    if (!tooFar.ok) expect(tooFar.body.error.code).toBe("DEPARTURE_OUT_OF_RANGE");

    const tooPast = run(
      JSON.stringify({
        ...VALID_BODY,
        departures: ["2026-12-17T10:59:59Z", "2026-12-18T04:30:00Z"],
      }),
      72
    );
    expect(tooPast.ok).toBe(false);
    if (!tooPast.ok) expect(tooPast.body.error.code).toBe("DEPARTURE_OUT_OF_RANGE");
  });

  it("rejects bad or swapped coordinates", () => {
    expect(isValidCoordinate([77.228, 28.667])).toBe(true);
    expect(isValidCoordinate([28.667, 77.228])).toBe(false);
    expect(isValidCoordinate([Number.NaN, 28.6])).toBe(false);
    expect(isValidCoordinate([181, 28.6])).toBe(false);
    expect(isValidCoordinate([77.2, -91])).toBe(false);
  });

  it("maps error codes to expected HTTP statuses", () => {
    expect(errorHttpStatus("INVALID_REQUEST")).toBe(400);
    expect(errorHttpStatus("RATE_LIMITED")).toBe(429);
    expect(errorHttpStatus("ROUTING_UNAVAILABLE")).toBe(502);
    expect(errorHttpStatus("UPSTREAM_TIMEOUT")).toBe(504);
    expect(errorHttpStatus("SAMPLE_NOT_AVAILABLE")).toBe(404);
    expect(errorHttpStatus("INTERNAL")).toBe(500);
  });
});
