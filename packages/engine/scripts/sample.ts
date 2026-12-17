import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  DEFAULT_ENGINE_CONFIG,
  evaluate,
  planSamples,
  type ForecastTable,
  type NormalizedRoute,
} from "../src/index.js";

interface SyntheticRaw {
  label: string;
  route: NormalizedRoute;
  departures: [string, string];
  nowUtc: string;
  fetchedAtUtc: string;
  modelRunTimeUtc: string | null;
  hourlyVisibilityM: { validUtc: string; visibilityM: number | null }[];
}

const rawPath = resolve(import.meta.dirname, "../../../fixtures/raw/forecast.synthetic.json");
const raw = JSON.parse(readFileSync(rawPath, "utf8")) as SyntheticRaw;
const plan = planSamples(raw.route, DEFAULT_ENGINE_CONFIG);

const forecast: ForecastTable = {
  fetchedAtUtc: raw.fetchedAtUtc,
  modelRunTimeUtc: raw.modelRunTimeUtc,
  points: plan.segments.map((seg) => ({
    segmentId: seg.id,
    requested: seg.midpoint,
    grid: seg.midpoint,
    series: raw.hourlyVisibilityM,
  })),
};

const result = evaluate({
  route: raw.route,
  plan,
  departures: raw.departures,
  forecast,
  nowUtc: raw.nowUtc,
  cfg: DEFAULT_ENGINE_CONFIG,
});

console.log(`Sample (${raw.label}) — Verdict: ${result.comparison.verdict}`);
for (const dep of result.departures) {
  console.log(`\nDeparture: ${dep.departureUtc} (${dep.departureIstLabel})`);
  console.log("id\t\t\tkmRange\t\tETA UTC\t\t\tmatchedHour\t\tvisM\tband\t\tstatus");
  for (let i = 0; i < plan.segments.length; i++) {
    const s = plan.segments[i];
    const a = dep.assessments[i];
    const kmRange = `${(s.startM / 1000).toFixed(0)}-${(s.endM / 1000).toFixed(0)}`;
    console.log(
      `${s.id}\t${kmRange}\t\t${a.etaMidpointUtc}\t${a.forecastValidUtc ?? "-"}\t${a.visibilityM ?? "-"}\t${a.band}\t\t${a.status}`
    );
  }
}
