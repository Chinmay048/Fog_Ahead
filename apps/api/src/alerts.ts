import { randomUUID } from "node:crypto";
import { DynamoDBClient, PutItemCommand } from "@aws-sdk/client-dynamodb";
import { SNSClient, SubscribeCommand } from "@aws-sdk/client-sns";
import type {
  CreateAlertRequest,
  CreateAlertResponse,
  ErrorCode,
  IsoUtc,
  Place,
  PlacePoint,
} from "@fogahead/contracts";
import { getPlace } from "./places.js";

export const DEFAULT_ALERT_THRESHOLD_KM = 20;
export const MAX_ALERT_HORIZON_MS = 48 * 3600 * 1000;
export const ALERT_TTL_AFTER_DEPARTURE_S = 24 * 3600;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ISO_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;

export interface ValidatedAlertInput {
  email: string;
  origin: Place;
  destination: Place;
  departureIso: IsoUtc;
  departureMs: number;
  thresholdKm: number;
}

export type AlertValidationResult =
  | { ok: true; value: ValidatedAlertInput }
  | { ok: false; code: ErrorCode; message: string };

export interface DynamoDbLike {
  send(command: unknown): Promise<unknown>;
}

export interface SnsLike {
  send(command: unknown): Promise<unknown>;
}

export interface CreateFogAlertDeps {
  ddb?: DynamoDbLike;
  sns?: SnsLike;
  tableName?: string;
  topicArn?: string;
  nowMs?: number;
  idFn?: () => string;
}

function isValidPlacePoint(p: unknown): p is PlacePoint {
  if (!p || typeof p !== "object") return false;
  const pt = p as Record<string, unknown>;
  if (typeof pt.lat !== "number" || typeof pt.lon !== "number") return false;
  if (!Number.isFinite(pt.lat) || !Number.isFinite(pt.lon)) return false;
  if (typeof pt.label !== "string" || pt.label.trim().length === 0) return false;
  if (pt.lat < 6 || pt.lat > 38 || pt.lon < 68 || pt.lon > 98) return false;
  return true;
}

function resolvePlace(
  id: unknown,
  point: unknown,
  role: "origin" | "destination"
): { ok: true; place: Place } | { ok: false; code: ErrorCode; message: string } {
  if (point !== undefined) {
    if (!isValidPlacePoint(point)) {
      return {
        ok: false,
        code: "INVALID_REQUEST",
        message: `Invalid ${role}Point: must have finite India-bounded lat/lon and non-empty label.`,
      };
    }
    return {
      ok: true,
      place: {
        id: `${role}-custom`,
        name: point.label.trim().slice(0, 120),
        position: [point.lon, point.lat],
      },
    };
  }
  if (typeof id !== "string" || id.trim().length === 0) {
    return {
      ok: false,
      code: "INVALID_REQUEST",
      message: `${role}Id or ${role}Point is required.`,
    };
  }
  const place = getPlace(id.trim());
  if (!place) {
    return {
      ok: false,
      code: "UNKNOWN_PLACE",
      message: `Unknown ${role}Id: ${id.trim()}`,
    };
  }
  return { ok: true, place };
}

export function validateCreateAlertRequest(
  rawBody: unknown,
  nowMs: number = Date.now()
): AlertValidationResult {
  if (!rawBody || typeof rawBody !== "object") {
    return { ok: false, code: "INVALID_REQUEST", message: "Request body must be a JSON object." };
  }
  const body = rawBody as Partial<CreateAlertRequest>;

  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!EMAIL_RE.test(email) || email.length > 254) {
    return { ok: false, code: "INVALID_REQUEST", message: "A valid email address is required." };
  }

  const originRes = resolvePlace(body.originId, body.originPoint, "origin");
  if (!originRes.ok) return originRes;

  const destRes = resolvePlace(body.destinationId, body.destinationPoint, "destination");
  if (!destRes.ok) return destRes;

  if (
    originRes.place.position[0] === destRes.place.position[0] &&
    originRes.place.position[1] === destRes.place.position[1]
  ) {
    return {
      ok: false,
      code: "INVALID_REQUEST",
      message: "Origin and destination must be distinct.",
    };
  }

  const departureIso = typeof body.departureIso === "string" ? body.departureIso.trim() : "";
  if (!ISO_UTC_RE.test(departureIso)) {
    return {
      ok: false,
      code: "INVALID_REQUEST",
      message: "departureIso must be a valid UTC ISO timestamp ending in Z.",
    };
  }
  const departureMs = Date.parse(departureIso);
  if (!Number.isFinite(departureMs)) {
    return {
      ok: false,
      code: "INVALID_REQUEST",
      message: "departureIso could not be parsed as a valid date.",
    };
  }
  if (departureMs <= nowMs) {
    return {
      ok: false,
      code: "DEPARTURE_OUT_OF_RANGE",
      message: "departureIso must be in the future.",
    };
  }
  if (departureMs > nowMs + MAX_ALERT_HORIZON_MS) {
    return {
      ok: false,
      code: "DEPARTURE_OUT_OF_RANGE",
      message: "departureIso must be within 48 hours of now.",
    };
  }

  const thresholdKm =
    body.thresholdKm === undefined ? DEFAULT_ALERT_THRESHOLD_KM : Number(body.thresholdKm);
  if (!Number.isFinite(thresholdKm) || thresholdKm <= 0 || thresholdKm > 600) {
    return {
      ok: false,
      code: "INVALID_REQUEST",
      message: "thresholdKm must be a positive number up to 600.",
    };
  }

  return {
    ok: true,
    value: {
      email,
      origin: originRes.place,
      destination: destRes.place,
      departureIso: new Date(departureMs).toISOString().replace(".000Z", "Z"),
      departureMs,
      thresholdKm,
    },
  };
}

export async function createFogAlert(
  input: ValidatedAlertInput,
  deps: CreateFogAlertDeps = {}
): Promise<CreateAlertResponse> {
  const tableName = deps.tableName ?? process.env.FOG_ALERTS_TABLE?.trim();
  const topicArn = deps.topicArn ?? process.env.FOG_ALERTS_TOPIC_ARN?.trim();
  if (!tableName || !topicArn) {
    throw new Error("FOG_ALERTS_TABLE and FOG_ALERTS_TOPIC_ARN must be configured.");
  }

  const nowMs = deps.nowMs ?? Date.now();
  const alertId = (deps.idFn ?? randomUUID)();
  const expiresAtEpochS = Math.floor(input.departureMs / 1000) + ALERT_TTL_AFTER_DEPARTURE_S;
  const expiresAtIso = new Date(expiresAtEpochS * 1000).toISOString().replace(".000Z", "Z");
  const createdAtIso = new Date(nowMs).toISOString().replace(".000Z", "Z");

  const ddb = deps.ddb ?? new DynamoDBClient({});
  const sns = deps.sns ?? new SNSClient({});

  await ddb.send(
    new PutItemCommand({
      TableName: tableName,
      Item: {
        alertId: { S: alertId },
        email: { S: input.email },
        origin: { S: JSON.stringify(input.origin) },
        destination: { S: JSON.stringify(input.destination) },
        departureIso: { S: input.departureIso },
        departureMs: { N: String(input.departureMs) },
        thresholdKm: { N: String(input.thresholdKm) },
        notified: { BOOL: false },
        createdAt: { S: createdAtIso },
        expiresAt: { N: String(expiresAtEpochS) },
      },
    })
  );

  await sns.send(
    new SubscribeCommand({
      TopicArn: topicArn,
      Protocol: "email",
      Endpoint: input.email,
    })
  );

  return {
    alertId,
    status: "pending_confirmation",
    expiresAt: expiresAtIso,
  };
}
