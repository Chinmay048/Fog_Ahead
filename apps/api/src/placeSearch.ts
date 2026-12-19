import { GeoPlacesClient, SuggestCommand, type SuggestResponse } from "@aws-sdk/client-geo-places";
import type { PlaceSuggestion } from "@fogahead/contracts";

export const PLACES_MIN_QUERY_LEN = 2;
export const PLACES_MAX_QUERY_LEN = 80;
export const PLACES_MAX_RESULTS = 5;
export const INDIA_BIAS_POSITION: [number, number] = [77.21, 28.61];

export const INDIA_BBOX = {
  minLat: 6,
  maxLat: 38,
  minLon: 68,
  maxLon: 98,
} as const;

export function isWithinIndiaBbox(lat: number, lon: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= INDIA_BBOX.minLat &&
    lat <= INDIA_BBOX.maxLat &&
    lon >= INDIA_BBOX.minLon &&
    lon <= INDIA_BBOX.maxLon
  );
}

export type PlaceSearchClientLike = {
  send(command: SuggestCommand): Promise<SuggestResponse>;
};

let defaultClient: GeoPlacesClient | null = null;

function getDefaultClient(): GeoPlacesClient {
  if (!defaultClient) {
    const region = process.env.TARGET_AWS_REGION || process.env.AWS_REGION || "ap-south-1";
    defaultClient = new GeoPlacesClient({ region });
  }
  return defaultClient;
}

export function validatePlacesQuery(
  rawQuery: string | undefined | null
): { ok: true; query: string } | { ok: false; message: string } {
  const query = typeof rawQuery === "string" ? rawQuery.trim() : "";
  if (query.length < PLACES_MIN_QUERY_LEN) {
    return {
      ok: false,
      message: `Query parameter "q" must be at least ${PLACES_MIN_QUERY_LEN} characters.`,
    };
  }
  if (query.length > PLACES_MAX_QUERY_LEN) {
    return {
      ok: false,
      message: `Query parameter "q" must be at most ${PLACES_MAX_QUERY_LEN} characters.`,
    };
  }
  return { ok: true, query };
}

/**
 * Search Indian places using Amazon Location Service Places v2 (Suggest).
 * Responses are NEVER cached in DynamoDB (weather-only caching rule).
 */
export async function searchIndiaPlaces(
  query: string,
  deps: { client?: PlaceSearchClientLike } = {}
): Promise<PlaceSuggestion[]> {
  const client = deps.client ?? getDefaultClient();
  const cmd = new SuggestCommand({
    QueryText: query,
    MaxResults: PLACES_MAX_RESULTS,
    BiasPosition: INDIA_BIAS_POSITION,
    Filter: {
      IncludeCountries: ["IND"],
    },
  });

  const resp = await client.send(cmd);
  const items = resp.ResultItems ?? [];
  const suggestions: PlaceSuggestion[] = [];

  for (const item of items) {
    const place = item.Place;
    const pos = place?.Position;
    const placeId = place?.PlaceId;
    const label = item.Title?.trim();
    if (!placeId || !label || !pos || pos.length < 2) continue;
    const [lon, lat] = pos;
    if (!isWithinIndiaBbox(lat, lon)) continue;
    suggestions.push({ placeId, label, lat, lon });
  }

  return suggestions;
}
