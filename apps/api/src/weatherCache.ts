import { createHash } from "node:crypto";
import { DynamoDBClient, GetItemCommand, PutItemCommand } from "@aws-sdk/client-dynamodb";
import type {
  ForecastProvenance,
  IsoUtc,
  RouteSegment,
  Warning,
} from "@fogahead/contracts";
import type { ForecastTable } from "@fogahead/engine";
import type { WeatherResult } from "./weather/openMeteo.js";

export type CacheStatus = "hit" | "miss" | "stale" | "bypass";

export const WEATHER_CACHE_BUCKET_MS = 30 * 60_000;
export const WEATHER_CACHE_TTL_S = 30 * 60;
export const WEATHER_STALE_MAX_AGE_MS = 6 * 3600 * 1000;
export const WEATHER_STALE_TTL_S = 6 * 3600;

export interface CachedWeatherPayload {
  table: ForecastTable;
  provenance: ForecastProvenance;
  warnings: Warning[];
  cachedAtMs: number;
}

export interface DynamoDbLike {
  send(command: unknown): Promise<unknown>;
}

export interface WeatherCacheClient {
  getWithCache(args: {
    segments: RouteSegment[];
    nowUtc: IsoUtc;
    forecastDays?: number;
    model?: string | null;
    fetchFresh: () => Promise<WeatherResult>;
  }): Promise<{ result: WeatherResult; cache: CacheStatus }>;
}

export function roundCoord(n: number): string {
  return n.toFixed(3);
}

export function computeWeatherCacheKeys(args: {
  segments: RouteSegment[];
  nowMs: number;
  forecastDays?: number;
  model?: string | null;
}): { bucketKey: string; latestKey: string } {
  const forecastDays = args.forecastDays ?? 4;
  const model = args.model && args.model.trim().length > 0 ? args.model.trim() : null;
  const coords = args.segments.map((s) => `${roundCoord(s.midpoint[0])},${roundCoord(s.midpoint[1])}`);
  const bucket = Math.floor(args.nowMs / WEATHER_CACHE_BUCKET_MS);

  const bucketHash = createHash("sha256")
    .update(JSON.stringify({ model, coords, forecastDays, bucket }))
    .digest("hex");

  const latestHash = createHash("sha256")
    .update(JSON.stringify({ model, coords, forecastDays }))
    .digest("hex");

  return {
    bucketKey: `wx:v1:${bucketHash}`,
    latestKey: `wx:latest:v1:${latestHash}`,
  };
}

function parseCachedItem(resp: unknown): CachedWeatherPayload | null {
  if (!resp || typeof resp !== "object") return null;
  const item = (resp as { Item?: Record<string, { S?: string; N?: string }> }).Item;
  if (!item) return null;
  const payloadStr = item.payload?.S;
  if (typeof payloadStr !== "string" || payloadStr.length === 0) return null;

  const parsed = JSON.parse(payloadStr) as Partial<CachedWeatherPayload>;
  if (!parsed || !parsed.table || !parsed.provenance || !Array.isArray(parsed.warnings)) {
    return null;
  }
  const cachedAtMs =
    typeof parsed.cachedAtMs === "number" && Number.isFinite(parsed.cachedAtMs)
      ? parsed.cachedAtMs
      : Number(item.cachedAtMs?.N ?? NaN);
  if (!Number.isFinite(cachedAtMs)) return null;

  return {
    table: parsed.table,
    provenance: parsed.provenance,
    warnings: parsed.warnings,
    cachedAtMs,
  };
}

export function createWeatherCache(opts: {
  tableName: string;
  ddb?: DynamoDbLike;
  region?: string;
}): WeatherCacheClient {
  const { tableName } = opts;
  const ddb: DynamoDbLike =
    opts.ddb ?? new DynamoDBClient({ region: opts.region || process.env.TARGET_AWS_REGION || undefined });

  async function safeGet(pk: string): Promise<CachedWeatherPayload | null> {
    try {
      const resp = await ddb.send(
        new GetItemCommand({
          TableName: tableName,
          Key: { pk: { S: pk } },
        })
      );
      return parseCachedItem(resp);
    } catch {
      return null;
    }
  }

  async function safePut(pk: string, payload: CachedWeatherPayload, expiresAtSec: number): Promise<void> {
    try {
      await ddb.send(
        new PutItemCommand({
          TableName: tableName,
          Item: {
            pk: { S: pk },
            payload: { S: JSON.stringify(payload) },
            cachedAtMs: { N: String(payload.cachedAtMs) },
            expiresAt: { N: String(expiresAtSec) },
          },
        })
      );
    } catch {
      // Cache write failures must never fail a user request.
    }
  }

  return {
    async getWithCache({ segments, nowUtc, forecastDays, model, fetchFresh }) {
      const nowMs = Date.parse(nowUtc);
      const resolvedModel =
        model === undefined ? (process.env.WEATHER_MODEL?.trim() || null) : model;
      const { bucketKey, latestKey } = computeWeatherCacheKeys({
        segments,
        nowMs: Number.isFinite(nowMs) ? nowMs : Date.now(),
        forecastDays,
        model: resolvedModel,
      });

      const hit = await safeGet(bucketKey);
      if (hit) {
        return {
          cache: "hit",
          result: {
            ok: true,
            table: hit.table,
            provenance: hit.provenance,
            warnings: hit.warnings,
            raw: [],
          },
        };
      }

      const fresh = await fetchFresh();
      if (fresh.ok) {
        const effectiveNowMs = Number.isFinite(nowMs) ? nowMs : Date.now();
        const nowSec = Math.floor(effectiveNowMs / 1000);
        const payload: CachedWeatherPayload = {
          table: fresh.table,
          provenance: fresh.provenance,
          warnings: fresh.warnings,
          cachedAtMs: effectiveNowMs,
        };
        await Promise.all([
          safePut(bucketKey, payload, nowSec + WEATHER_CACHE_TTL_S),
          safePut(latestKey, payload, nowSec + WEATHER_STALE_TTL_S),
        ]);
        return { cache: "miss", result: fresh };
      }

      // Open-Meteo failed: attempt stale fallback <= 6 hours old.
      const stale = await safeGet(latestKey);
      const effectiveNowMs = Number.isFinite(nowMs) ? nowMs : Date.now();
      if (stale && effectiveNowMs - stale.cachedAtMs <= WEATHER_STALE_MAX_AGE_MS) {
        return {
          cache: "stale",
          result: {
            ok: true,
            table: stale.table,
            provenance: stale.provenance,
            warnings: stale.warnings,
            raw: [],
          },
        };
      }

      return { cache: "miss", result: fresh };
    },
  };
}
