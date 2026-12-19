import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { AnalyzeResponse } from "@fogahead/contracts";

const ENDPOINT =
  process.env.API_URL ??
  "https://t87nx3b2o8.execute-api.ap-south-1.amazonaws.com/v1/analyze";

const REQUEST_BODY = {
  schemaVersion: "1.0",
  originId: "delhi-kashmere-gate",
  destinationId: "agra-fort",
  departures: ["2026-12-20T01:00:00Z", "2026-12-20T04:30:00Z"],
  dataMode: "live",
} as const;

async function main() {
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(REQUEST_BODY),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Live capture failed (${res.status}): ${errText}`);
  }

  const live = (await res.json()) as AnalyzeResponse;
  const capturedAtUtc = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");

  const warnings = live.warnings.some((w) => w.code === "SAMPLE_DATA")
    ? live.warnings
    : [
        { code: "SAMPLE_DATA" as const, message: "Sample data, not a live forecast." },
        ...live.warnings,
      ];

  const recorded: AnalyzeResponse = {
    ...live,
    dataMode: "recorded",
    provenance: {
      ...live.provenance,
      mode: "recorded",
      recordedProvenance: {
        capturedAtUtc,
        note: "Recorded live response captured from fogahead-api for Delhi (Kashmere Gate) to Agra Fort.",
      },
    },
    warnings,
  };

  const outPath = resolve(import.meta.dirname, "../../../fixtures/analyze.recorded.json");
  writeFileSync(outPath, `${JSON.stringify(recorded, null, 2)}\n`, "utf8");

  console.log(`Saved ${outPath}`);
  console.log(`capturedAtUtc=${capturedAtUtc}`);
  console.log(
    `depA totalM=${recorded.departures[0].totals.totalM} lowerVisibilityM=${recorded.departures[0].totals.lowerVisibilityM} coverage=${recorded.departures[0].totals.coverage}`
  );
  console.log(
    `depB totalM=${recorded.departures[1].totals.totalM} lowerVisibilityM=${recorded.departures[1].totals.lowerVisibilityM} coverage=${recorded.departures[1].totals.coverage}`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
