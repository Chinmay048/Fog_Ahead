import { describe, expect, it, vi } from "vitest";
import { createHandler } from "../src/handler.js";
import { runAlertChecker } from "../src/alertChecker.js";
import { PutItemCommand, ScanCommand, UpdateItemCommand } from "@aws-sdk/client-dynamodb";
import { PublishCommand, SubscribeCommand } from "@aws-sdk/client-sns";
import type { RouteInfo } from "@fogahead/contracts";
import type { RoutingResult } from "../src/routing/types.js";
import type { WeatherResult } from "../src/weather/openMeteo.js";

const NOW_ISO = "2026-12-20T00:00:00Z";
const NOW_MS = Date.parse(NOW_ISO);
const DEP_ISO = "2026-12-20T06:00:00Z";
const DEP_MS = Date.parse(DEP_ISO);

function makeFakeRoute() {
  return {
    routeId: "test-route",
    source: "amazon-location-routes-v2" as const,
    totalDistanceM: 40_000,
    totalDurationS: 3_600,
    coordinates: [
      [77.228, 28.667] as [number, number],
      [77.6, 28.0] as [number, number],
      [78.021, 27.18] as [number, number],
    ],
  };
}

function makeFakeWeather(visibilityM: number): WeatherResult {
  const times = Array.from({ length: 12 }, (_, i) =>
    new Date(NOW_MS + i * 3600 * 1000).toISOString().replace(".000Z", "Z")
  );
  return {
    ok: true,
    table: {
      times,
      visibilityBySegment: new Map(),
      byIndex: (idx: number) => ({
        gridPosition: [77.5, 28.0] as [number, number],
        series: times.map((t) => ({ timeUtc: t, visibilityM })),
        segmentIndex: idx,
      }),
    } as never,
    provenance: {
      mode: "live",
      provider: "open-meteo",
      endpoint: "https://api.open-meteo.com",
      model: null,
      variable: "visibility",
      unit: "m",
      fetchedAtUtc: NOW_ISO,
      modelRunTimeUtc: null,
      validFromUtc: times[0],
      validToUtc: times[times.length - 1],
      gridNote: null,
      attribution: "Open-Meteo",
    },
    warnings: [],
  };
}

describe("POST /v1/alerts", () => {
  it("stores alert in DynamoDB and subscribes email via SNS on valid request", async () => {
    const ddbSend = vi.fn().mockResolvedValue({});
    const snsSend = vi.fn().mockResolvedValue({ SubscriptionArn: "pending confirmation" });

    const handler = createHandler({
      nowMs: () => NOW_MS,
      nowUtc: () => NOW_ISO,
      createFogAlertDeps: {
        tableName: "FogAlertsTable",
        topicArn: "arn:aws:sns:ap-south-1:<REDACTED>:FogAlertsTopic",
        ddb: { send: ddbSend },
        sns: { send: snsSend },
        idFn: () => "alert-123",
      },
      logFn: () => {},
    });

    const res = await handler({
      requestContext: { requestId: "req-1", http: { method: "POST", path: "/v1/alerts" } },
      body: JSON.stringify({
        email: "Driver@Example.com",
        originId: "delhi-kashmere-gate",
        destinationId: "agra-fort",
        departureIso: DEP_ISO,
        thresholdKm: 20,
      }),
    });

    expect(res.statusCode).toBe(201);
    const body = JSON.parse(res.body) as { alertId: string; status: string; expiresAt: string };
    expect(body.alertId).toBe("alert-123");
    expect(body.status).toBe("pending_confirmation");
    expect(body.expiresAt).toBe("2026-12-27T00:00:00Z");

    expect(ddbSend).toHaveBeenCalledTimes(1);
    const putCmd = ddbSend.mock.calls[0][0] as PutItemCommand;
    expect(putCmd).toBeInstanceOf(PutItemCommand);
    expect(putCmd.input.Item?.email?.S).toBe("driver@example.com");
    expect(putCmd.input.Item?.notified?.BOOL).toBe(false);
    expect(putCmd.input.Item?.expiresAt?.N).toBe(String(Math.floor(NOW_MS / 1000) + 7 * 86400));

    expect(snsSend).toHaveBeenCalledTimes(1);
    const subCmd = snsSend.mock.calls[0][0] as SubscribeCommand;
    expect(subCmd).toBeInstanceOf(SubscribeCommand);
    expect(subCmd.input.Protocol).toBe("email");
    expect(subCmd.input.Endpoint).toBe("driver@example.com");
    expect(subCmd.input.Attributes).toEqual({
      FilterPolicy: JSON.stringify({ alertId: ["alert-123"] }),
      FilterPolicyScope: "MessageAttributes",
    });
  });

  it("rejects duplicate pending alert for same email and corridor with 400", async () => {
    const condErr = new Error("Conditional check failed");
    condErr.name = "ConditionalCheckFailedException";
    const ddbSend = vi.fn().mockRejectedValue(condErr);
    const snsSend = vi.fn();

    const handler = createHandler({
      nowMs: () => NOW_MS,
      nowUtc: () => NOW_ISO,
      createFogAlertDeps: {
        tableName: "FogAlertsTable",
        topicArn: "arn:aws:sns:ap-south-1:<REDACTED>:FogAlertsTopic",
        ddb: { send: ddbSend },
        sns: { send: snsSend },
      },
      logFn: () => {},
    });

    const res = await handler({
      requestContext: { requestId: "req-dup", http: { method: "POST", path: "/v1/alerts" } },
      body: JSON.stringify({
        email: "driver@example.com",
        originId: "delhi-kashmere-gate",
        destinationId: "agra-fort",
        departureIso: DEP_ISO,
      }),
    });

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error.code).toBe("INVALID_REQUEST");
    expect(snsSend).not.toHaveBeenCalled();
  });

  it("returns 400 on invalid email without calling DynamoDB or SNS", async () => {
    const ddbSend = vi.fn();
    const snsSend = vi.fn();

    const handler = createHandler({
      nowMs: () => NOW_MS,
      nowUtc: () => NOW_ISO,
      createFogAlertDeps: {
        tableName: "FogAlertsTable",
        topicArn: "arn:aws:sns:ap-south-1:<REDACTED>:FogAlertsTopic",
        ddb: { send: ddbSend },
        sns: { send: snsSend },
      },
      logFn: () => {},
    });

    const res = await handler({
      requestContext: { requestId: "req-2", http: { method: "POST", path: "/v1/alerts" } },
      body: JSON.stringify({
        email: "not-an-email",
        originId: "delhi-kashmere-gate",
        destinationId: "agra-fort",
        departureIso: DEP_ISO,
      }),
    });

    expect(res.statusCode).toBe(400);
    expect(ddbSend).not.toHaveBeenCalled();
    expect(snsSend).not.toHaveBeenCalled();
  });
});

describe("runAlertChecker", () => {
  const storedItem = {
    alertId: { S: "alert-1" },
    email: { S: "driver@example.com" },
    origin: { S: JSON.stringify({ id: "delhi-kashmere-gate", name: "Delhi", position: [77.228, 28.667] }) },
    destination: { S: JSON.stringify({ id: "agra-fort", name: "Agra", position: [78.021, 27.18] }) },
    departureIso: { S: DEP_ISO },
    departureMs: { N: String(DEP_MS) },
    thresholdKm: { N: "20" },
    notified: { BOOL: false },
  };

  it("triggers SNS publish and marks notified=true when fog >= threshold", async () => {
    const ddbSend = vi.fn().mockImplementation(async (cmd: unknown) => {
      if (cmd instanceof ScanCommand) return { Items: [storedItem] };
      return {};
    });
    const snsSend = vi.fn().mockResolvedValue({});

    const summary = await runAlertChecker({
      tableName: "FogAlertsTable",
      topicArn: "arn:aws:sns:ap-south-1:<REDACTED>:FogAlertsTopic",
      ddb: { send: ddbSend },
      sns: { send: snsSend },
      nowMs: () => NOW_MS,
      nowUtc: () => NOW_ISO,
      resolveRouteFn: async (): Promise<RoutingResult> => ({
        ok: true,
        route: makeFakeRoute(),
        attribution: "test",
      }),
      fetchWeatherFn: async ({ segments }) => {
        const times = Array.from({ length: 12 }, (_, i) =>
          new Date(NOW_MS + i * 3600 * 1000).toISOString().replace(".000Z", "Z")
        );
        return {
          ...makeFakeWeather(400),
          table: {
            fetchedAtUtc: NOW_ISO,
            modelRunTimeUtc: null,
            points: segments.map((s) => ({
              segmentId: s.id,
              requested: s.midpoint,
              grid: s.midpoint,
              series: times.map((t) => ({ validUtc: t, visibilityM: 400 })),
            })),
          },
        };
      },
      logFn: () => {},
    });

    expect(summary.scanned).toBe(1);
    expect(summary.triggered).toBe(1);
    expect(snsSend).toHaveBeenCalledTimes(1);
    const pubCmd = snsSend.mock.calls[0][0] as PublishCommand;
    expect(pubCmd).toBeInstanceOf(PublishCommand);
    expect(pubCmd.input.MessageAttributes).toEqual({
      alertId: { DataType: "String", StringValue: "alert-1" },
    });
    const updateCall = ddbSend.mock.calls.find((c) => c[0] instanceof UpdateItemCommand);
    expect(updateCall).toBeDefined();
  });

  it("skips SNS publish when fog < threshold", async () => {
    const ddbSend = vi.fn().mockImplementation(async (cmd: unknown) => {
      if (cmd instanceof ScanCommand) return { Items: [storedItem] };
      return {};
    });
    const snsSend = vi.fn().mockResolvedValue({});

    const summary = await runAlertChecker({
      tableName: "FogAlertsTable",
      topicArn: "arn:aws:sns:ap-south-1:<REDACTED>:FogAlertsTopic",
      ddb: { send: ddbSend },
      sns: { send: snsSend },
      nowMs: () => NOW_MS,
      nowUtc: () => NOW_ISO,
      resolveRouteFn: async (): Promise<RoutingResult> => ({
        ok: true,
        route: makeFakeRoute(),
        attribution: "test",
      }),
      fetchWeatherFn: async ({ segments }) => {
        const times = Array.from({ length: 12 }, (_, i) =>
          new Date(NOW_MS + i * 3600 * 1000).toISOString().replace(".000Z", "Z")
        );
        return {
          ...makeFakeWeather(5000),
          table: {
            fetchedAtUtc: NOW_ISO,
            modelRunTimeUtc: null,
            points: segments.map((s) => ({
              segmentId: s.id,
              requested: s.midpoint,
              grid: s.midpoint,
              series: times.map((t) => ({ validUtc: t, visibilityM: 5000 })),
            })),
          },
        };
      },
      logFn: () => {},
    });

    expect(summary.scanned).toBe(1);
    expect(summary.triggered).toBe(0);
    expect(summary.skipped).toBe(1);
    expect(snsSend).not.toHaveBeenCalled();
    const updateCall = ddbSend.mock.calls.find((c) => c[0] instanceof UpdateItemCommand);
    expect(updateCall).toBeUndefined();
  });
});
