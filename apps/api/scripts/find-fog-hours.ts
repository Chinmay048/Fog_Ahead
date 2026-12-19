import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { SegmentBand } from "@fogahead/contracts";
import {
  classifyVisibility,
  DEFAULT_ENGINE_CONFIG,
} from "@fogahead/engine";

interface OpenMeteoItem {
  latitude?: number;
  longitude?: number;
  hourly?: {
    time?: unknown;
    visibility?: unknown;
  };
}

interface RoutesV2 {
  Routes?: Array<{
    Legs?: Array<{
      Geometry?: {
        LineString?: Array<[number, number]>;
      };
    }>;
  }>;
}

const SEGMENT_KM = 10;
const BANDS: SegmentBand[] = [
  "lt200",
  "m200_500",
  "m500_1000",
  "m1000_5000",
  "ge5000",
  "unknown",
];

function toIsoUtc(unixSec: number): string {
  return new Date(unixSec * 1000).toISOString().replace(".000Z", "Z");
}

function toIstString(unixSec: number): string {
  const istMs = unixSec * 1000 + 330 * 60 * 1000;
  return new Date(istMs).toISOString().slice(0, 19) + "+05:30 IST";
}

function flattenItems(raw: unknown): OpenMeteoItem[] {
  const out: OpenMeteoItem[] = [];
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const child of node) visit(child);
    } else if (node && typeof node === "object") {
      out.push(node as OpenMeteoItem);
    }
  };
  visit(raw);
  return out;
}

async function fetchLiveOpenMeteo(
  waypoints: Array<{ lat: number; lon: number }>,
): Promise<OpenMeteoItem[]> {
  const results: OpenMeteoItem[] = [];
  const batchSize = 50;
  for (let i = 0; i < waypoints.length; i += batchSize) {
    const batch = waypoints.slice(i, i + batchSize);
    const lats = batch.map((w) => w.lat).join(",");
    const lons = batch.map((w) => w.lon).join(",");
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${lats}&longitude=${lons}` +
      `&hourly=visibility&timeformat=unixtime&forecast_days=7`;
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Open-Meteo HTTP ${res.status}: ${await res.text()}`);
    }
    const data = (await res.json()) as unknown;
    results.push(...flattenItems(data));
  }
  return results;
}

async function main(): Promise<void> {
  const isLive = process.argv.includes("--live");

  const routesPath = resolve(
    import.meta.dirname,
    "../../../fixtures/raw/routes-v2.json",
  );
  const routesRaw = JSON.parse(readFileSync(routesPath, "utf8")) as RoutesV2;
  const legCount = routesRaw.Routes?.[0]?.Legs?.length ?? 0;

  const omPath = resolve(
    import.meta.dirname,
    "../../../fixtures/raw/open-meteo.json",
  );
  const omRaw = JSON.parse(readFileSync(omPath, "utf8")) as unknown;
  const rawItems = flattenItems(omRaw);

  let items = rawItems;
  if (isLive) {
    const waypoints = rawItems
      .filter(
        (it): it is OpenMeteoItem & { latitude: number; longitude: number } =>
          typeof it.latitude === "number" && typeof it.longitude === "number",
      )
      .map((it) => ({ lat: it.latitude, lon: it.longitude }));
    items = await fetchLiveOpenMeteo(waypoints);
  }

  const byHour = new Map<number, Record<SegmentBand, number>>();
  let minVis = Infinity;
  let minUnixSec = 0;
  let minSegIdx = -1;
  let minLon: number | null = null;
  let minLat: number | null = null;

  for (let segIdx = 0; segIdx < items.length; segIdx++) {
    const item = items[segIdx];
    const times = item.hourly?.time;
    const vis = item.hourly?.visibility;
    if (!Array.isArray(times) || !Array.isArray(vis)) continue;

    for (let i = 0; i < times.length; i++) {
      const t = times[i];
      if (typeof t !== "number" || !Number.isFinite(t)) continue;

      let counts = byHour.get(t);
      if (!counts) {
        counts = {
          lt200: 0,
          m200_500: 0,
          m500_1000: 0,
          m1000_5000: 0,
          ge5000: 0,
          unknown: 0,
        };
        byHour.set(t, counts);
      }

      const v = vis[i];
      const numV = typeof v === "number" && Number.isFinite(v) ? v : null;
      const band: SegmentBand =
        numV === null
          ? "unknown"
          : classifyVisibility(numV, DEFAULT_ENGINE_CONFIG.bandsM);
      counts[band] += SEGMENT_KM;

      if (numV !== null && numV < minVis) {
        minVis = numV;
        minUnixSec = t;
        minSegIdx = segIdx;
        minLon = typeof item.longitude === "number" ? item.longitude : null;
        minLat = typeof item.latitude === "number" ? item.latitude : null;
      }
    }
  }

  const sortedHours = [...byHour.entries()].sort((a, b) => a[0] - b[0]);
  const fogHours = sortedHours.filter(([, counts]) => {
    const below1000 = counts.lt200 + counts.m200_500 + counts.m500_1000;
    return below1000 > 0;
  });

  console.log(
    `Source: ${isLive ? "LIVE Open-Meteo" : "fixtures/raw/open-meteo.json"} | ` +
      `Routes v2 legs: ${legCount} | Waypoints/segments: ${items.length} | ` +
      `Total hours: ${sortedHours.length}`,
  );
  console.log(`Hours with any segment <1000 m: ${fogHours.length}`);

  for (const [t, counts] of fogHours) {
    const utc = toIsoUtc(t);
    const ist = toIstString(t);
    const below1000 = counts.lt200 + counts.m200_500 + counts.m500_1000;
    const bandStr = BANDS.map((b) => `${b}=${counts[b]}km`).join(" ");
    console.log(`${utc} | ${ist} | <1000m=${below1000}km | ${bandStr}`);
  }

  if (minSegIdx >= 0) {
    const minUtc = toIsoUtc(minUnixSec);
    const minIst = toIstString(minUnixSec);
    const coordStr =
      minLon !== null && minLat !== null ? `[${minLon}, ${minLat}]` : "unknown";
    console.log(
      `Lowest visibility: ${minVis} m at ${minUtc} (${minIst}), ` +
        `segment ${minSegIdx}, coords ${coordStr}`,
    );
  } else {
    console.log("Lowest visibility: none (no finite visibility values)");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
