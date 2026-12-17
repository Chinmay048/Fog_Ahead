import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { AnalyzeRequest, AnalyzeResponse, ErrorResponse } from "@fogahead/contracts";
import { handler } from "../src/handler.js";

const reqPath = resolve(import.meta.dirname, "../../../fixtures/analyze.request.json");
const reqJson = JSON.parse(readFileSync(reqPath, "utf8")) as AnalyzeRequest;

// Run with live providers when invoked locally
const liveReq: AnalyzeRequest = { ...reqJson, dataMode: "live" };

const res = await handler({
  rawPath: "/v1/analyze",
  requestContext: {
    requestId: "local-run-001",
    http: { method: "POST", path: "/v1/analyze" },
  },
  body: JSON.stringify(liveReq),
});

if (res.statusCode !== 200) {
  const err = JSON.parse(res.body) as ErrorResponse;
  console.error(`HTTP ${res.statusCode} ${err.error.code}: ${err.error.message}`);
  process.exitCode = 1;
} else {
  const ok = JSON.parse(res.body) as AnalyzeResponse;
  console.log(`status: ${res.statusCode}`);
  console.log(`schemaVersion: ${ok.schemaVersion}`);
  console.log(`dataMode: ${ok.dataMode}`);
  console.log(`segments: ${ok.route.segments.length}`);
  console.log(`coverageA: ${(ok.departures[0].totals.coverage * 100).toFixed(1)}%`);
  console.log(`coverageB: ${(ok.departures[1].totals.coverage * 100).toFixed(1)}%`);
  console.log(`verdict: ${ok.comparison.verdict}`);
}
