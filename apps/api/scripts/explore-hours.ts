import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { SegmentBand } from "@fogahead/contracts";
import {
  classifyVisibility,
  DEFAULT_ENGINE_CONFIG,
  formatIstLabel,
} from "@fogahead/engine";

interface OpenMeteoItem {
  hourly?: {
    time?: unknown;
    visibility?: unknown;
  };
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

const rawPath = resolve(import.meta.dirname, "../../../fixtures/raw/open-meteo.json");
const raw = JSON.parse(readFileSync(rawPath, "utf8")) as unknown;
const items = flattenItems(raw);

interface HourSummary {
  unixSec: number;
  utc: string;
  ist: string;
  byBandKm: Record<SegmentBand, number>;
  below1000Km: number;
  below5000Km: number;
}

const byHour = new Map<number, Record<SegmentBand, number>>();

for (const item of items) {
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

    const v = i < vis.length ? vis[i] : null;
    if (typeof v === "number" && Number.isFinite(v) && v >= 0) {
      const band = classifyVisibility(v, DEFAULT_ENGINE_CONFIG.bandsM);
      counts[band] += SEGMENT_KM;
    } else {
      counts.unknown += SEGMENT_KM;
    }
  }
}

const hours: HourSummary[] = Array.from(byHour.entries())
  .sort((a, b) => a[0] - b[0])
  .map(([unixSec, byBandKm]) => {
    const below1000Km = byBandKm.lt200 + byBandKm.m200_500 + byBandKm.m500_1000;
    const below5000Km = below1000Km + byBandKm.m1000_5000;
    return {
      unixSec,
      utc: toIsoUtc(unixSec),
      ist: formatIstLabel(unixSec * 1000),
      byBandKm,
      below1000Km,
      below5000Km,
    };
  });

console.log(`Points: ${items.length} | Hours: ${hours.length} | Segment: ${SEGMENT_KM} km`);
console.log("UTC | IST | lt200 | 200-500 | 500-1000 | 1000-5000 | ge5000 | unknown (km)");
for (const h of hours) {
  const cols = BANDS.map((b) => String(h.byBandKm[b]).padStart(4)).join(" | ");
  console.log(`${h.utc} | ${h.ist} | ${cols}`);
}

const topBelow1000 = [...hours]
  .sort((a, b) => b.below1000Km - a.below1000Km || a.unixSec - b.unixSec)
  .slice(0, 5);
console.log("\nTop 5 hours with most km below 1000 m:");
for (const h of topBelow1000) {
  console.log(`  ${h.utc} | ${h.ist} -> ${h.below1000Km} km`);
}

const topBelow5000 = [...hours]
  .sort((a, b) => b.below5000Km - a.below5000Km || a.unixSec - b.unixSec)
  .slice(0, 5);
console.log("\nTop 5 hours with most km below 5000 m:");
for (const h of topBelow5000) {
  console.log(`  ${h.utc} | ${h.ist} -> ${h.below5000Km} km`);
}
