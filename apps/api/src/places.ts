import type { Place, Position } from "@fogahead/contracts";

export const PLACES: Record<string, Place> = {
  "delhi-kashmere-gate": {
    id: "delhi-kashmere-gate",
    name: "Delhi (Kashmere Gate)",
    position: [77.228, 28.667],
  },
  "agra-fort": {
    id: "agra-fort",
    name: "Agra Fort",
    position: [78.021, 27.18],
  },
};

export function getPlace(id: string): Place | undefined {
  return Object.prototype.hasOwnProperty.call(PLACES, id) ? PLACES[id] : undefined;
}

export function isValidCoordinate(pos: unknown): pos is Position {
  if (!Array.isArray(pos) || pos.length < 2) return false;
  const [lon, lat] = pos;
  if (typeof lon !== "number" || typeof lat !== "number") return false;
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return false;
  if (lon < -180 || lon > 180 || lat < -90 || lat > 90) return false;
  // Reject swapped-looking Indian coordinates
  if (lon >= 6 && lon <= 38 && lat >= 68 && lat <= 98) return false;
  return true;
}
