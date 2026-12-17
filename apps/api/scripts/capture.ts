import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  DEFAULT_ENGINE_CONFIG,
  haversineDistanceM,
  planSamples,
  type NormalizedRoute,
} from "@fogahead/engine";
import { PLACES } from "../src/places.js";
import { resolveRoute } from "../src/routing/index.js";
import { fetchOpenMeteoForecast } from "../src/weather/openMeteo.js";

const weatherOnly = process.argv.includes("--weather-only");
const origin = PLACES["delhi-kashmere-gate"];
const destination = PLACES["agra-fort"];
const nowUtc = new Date().toISOString().replace(".000Z", "Z");

let route: NormalizedRoute;
let rawRoute: unknown;

if (weatherOnly) {
  route = {
    routeId: "weather-only-straight-line",
    source: "predefined",
    coordinates: [origin.position, destination.position],
    totalDistanceM: null,
    totalDurationS: 0,
  };
} else {
  const routeRes = await resolveRoute(origin, destination, { nowUtc });
  if (!routeRes.ok) {
    console.error(`Routing failed (${routeRes.code}): ${routeRes.message}`);
    process.exit(1);
  }
  route = routeRes.route;
  rawRoute = routeRes.raw;
}

const plan = planSamples(route, DEFAULT_ENGINE_CONFIG);
const weatherRes = await fetchOpenMeteoForecast({
  segments: plan.segments,
  nowUtc,
});

if (!weatherRes.ok) {
  console.error(`Weather failed (${weatherRes.code}): ${weatherRes.message}`);
  process.exit(1);
}

const rawDir = resolve(import.meta.dirname, "../../../fixtures/raw");
mkdirSync(rawDir, { recursive: true });

if (!weatherOnly && rawRoute !== undefined) {
  writeFileSync(resolve(rawDir, "routes-v2.json"), JSON.stringify(rawRoute, null, 2));
}

function trimOpenMeteoRaw(rawChunks: unknown[]): unknown {
  const trimItem = (item: unknown): unknown => {
    if (!item || typeof item !== "object") return item;
    const obj = item as Record<string, unknown>;
    const hourly = obj.hourly && typeof obj.hourly === "object"
      ? (obj.hourly as Record<string, unknown>)
      : {};
    return {
      ...(obj.location_id !== undefined ? { location_id: obj.location_id } : {}),
      latitude: obj.latitude,
      longitude: obj.longitude,
      hourly: {
        time: hourly.time,
        visibility: hourly.visibility,
      },
    };
  };
  return rawChunks.map((chunk) =>
    Array.isArray(chunk) ? chunk.map(trimItem) : trimItem(chunk)
  );
}

const rawOut = weatherOnly ? trimOpenMeteoRaw(weatherRes.raw) : weatherRes.raw;
writeFileSync(resolve(rawDir, "open-meteo.json"), JSON.stringify(rawOut, null, 2));

let totalPoints = 0;
let nonNullPoints = 0;
let maxGridOffsetKm = 0;
const distinctCells = new Set<string>();
const validVisValues: number[] = [];

for (const pt of weatherRes.table.points) {
  if (pt.grid) {
    distinctCells.add(`${pt.grid[0].toFixed(5)},${pt.grid[1].toFixed(5)}`);
    const offsetKm = haversineDistanceM(pt.requested, pt.grid) / 1000;
    if (offsetKm > maxGridOffsetKm) maxGridOffsetKm = offsetKm;
  }
  for (const s of pt.series) {
    totalPoints++;
    if (typeof s.visibilityM === "number" && Number.isFinite(s.visibilityM)) {
      nonNullPoints++;
      validVisValues.push(s.visibilityM);
    }
  }
}

validVisValues.sort((a, b) => a - b);
const minVis = validVisValues.length > 0 ? validVisValues[0] : null;
const maxVis = validVisValues.length > 0 ? validVisValues[validVisValues.length - 1] : null;
const medianVis =
  validVisValues.length === 0
    ? null
    : validVisValues.length % 2 === 1
      ? validVisValues[(validVisValues.length - 1) / 2]
      : (validVisValues[validVisValues.length / 2 - 1] + validVisValues[validVisValues.length / 2]) / 2;

if (weatherOnly) {
  console.log("SMOKE TEST ONLY: straight line, not a route");
} else {
  console.log(`route source: ${route.source}`);
  console.log(`distance km: ${(plan.totalDistanceM / 1000).toFixed(2)}`);
  console.log(`duration s: ${route.totalDurationS}`);
  console.log(`segment count: ${plan.segments.length}`);
}

console.log(
  `forecast horizon UTC: ${weatherRes.provenance.validFromUtc ?? "-"} .. ${weatherRes.provenance.validToUtc ?? "-"}`
);
console.log(`non-null visibility: ${nonNullPoints} / ${totalPoints}`);
console.log(
  `visibility m (min/median/max): ${minVis ?? "-"} / ${medianVis ?? "-"} / ${maxVis ?? "-"}`
);
console.log(`max grid offset km: ${maxGridOffsetKm.toFixed(2)}`);
console.log(`distinct grid cells: ${distinctCells.size}`);

const rowLimit = weatherOnly ? 5 : 3;
console.log(`first ${rowLimit} segment rows:`);
for (let i = 0; i < Math.min(rowLimit, plan.segments.length); i++) {
  const seg = plan.segments[i];
  const pt = weatherRes.table.points[i];
  const firstVal = pt?.series[0];
  console.log(
    `  ${seg.id} mid=[${seg.midpoint[0].toFixed(4)},${seg.midpoint[1].toFixed(4)}] grid=${pt?.grid ? `[${pt.grid[0].toFixed(4)},${pt.grid[1].toFixed(4)}]` : "null"} first=${firstVal ? `${firstVal.validUtc}:${firstVal.visibilityM}` : "-"}`
  );
}
