import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { DEFAULT_ENGINE_CONFIG, haversineDistanceM, planSamples } from "@fogahead/engine";
import { PLACES } from "../src/places.js";
import { resolveRoute } from "../src/routing/index.js";
import { fetchOpenMeteoForecast } from "../src/weather/openMeteo.js";

const origin = PLACES["delhi-kashmere-gate"];
const destination = PLACES["agra-fort"];
const nowUtc = new Date().toISOString().replace(".000Z", "Z");

const routeRes = await resolveRoute(origin, destination, { nowUtc });
if (!routeRes.ok) {
  console.error(`Routing failed (${routeRes.code}): ${routeRes.message}`);
  process.exit(1);
}

const plan = planSamples(routeRes.route, DEFAULT_ENGINE_CONFIG);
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

if (routeRes.raw !== undefined) {
  writeFileSync(resolve(rawDir, "routes-v2.json"), JSON.stringify(routeRes.raw, null, 2));
}
writeFileSync(resolve(rawDir, "open-meteo.json"), JSON.stringify(weatherRes.raw, null, 2));

let totalPoints = 0;
let nonNullPoints = 0;
let maxGridOffsetKm = 0;
const distinctCells = new Set<string>();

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
    }
  }
}

console.log(`route source: ${routeRes.route.source}`);
console.log(`distance km: ${(plan.totalDistanceM / 1000).toFixed(2)}`);
console.log(`duration s: ${routeRes.route.totalDurationS}`);
console.log(`segment count: ${plan.segments.length}`);
console.log(`non-null visibility: ${nonNullPoints} / ${totalPoints}`);
console.log(
  `forecast horizon UTC: ${weatherRes.provenance.validFromUtc ?? "-"} .. ${weatherRes.provenance.validToUtc ?? "-"}`
);
console.log(`max grid offset km: ${maxGridOffsetKm.toFixed(2)}`);
console.log(`distinct grid cells: ${distinctCells.size}`);
console.log("first 3 segment rows:");
for (let i = 0; i < Math.min(3, plan.segments.length); i++) {
  const seg = plan.segments[i];
  const pt = weatherRes.table.points[i];
  const firstVal = pt?.series[0];
  console.log(
    `  ${seg.id} mid=[${seg.midpoint[0].toFixed(4)},${seg.midpoint[1].toFixed(4)}] grid=${pt?.grid ? `[${pt.grid[0].toFixed(4)},${pt.grid[1].toFixed(4)}]` : "null"} first=${firstVal ? `${firstVal.validUtc}:${firstVal.visibilityM}` : "-"}`
  );
}
