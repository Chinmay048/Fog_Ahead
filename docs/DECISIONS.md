# Architecture & Contract Decisions

- Contracts frozen at `SCHEMA_VERSION = "1.0"` in `packages/contracts/src/index.ts`.
- 2026-12-17 evidence (docs/evidence/explore-2026-12-17.txt): across 96 forecast hours and 19 straight-line sample points, no hour has any km below 1000 m (min visibility 1020 m, median 6080 m, max 9480 m). Contrast appears in the 1000-5000 m band (up to 190 km at 05:30-08:30 IST Thu, 160-180 km at 07:30 IST Sat/Sun, near 0 km by 09:30-10:30 IST). Frozen rule kept: lower-visibility = first three bands. Open decision: additive reduced-visibility (<5 km) metric via section 6.5; decide by Fri 12:00 IST after re-running the explorer.

2026-12-17 contract change (6.5): added WarningCode DISTANCE_DISCREPANCY (additive; emitted when provider distance differs from Haversine by more than 2%). Accepted by integration owner; tagged contract-v1.1.

- 2026-12-18 clarification: `SCHEMA_VERSION` in `packages/contracts/src/index.ts` remains `"1.0"` while `contract-v1.1` added the optional `DISTANCE_DISCREPANCY` warning code.
- 2026-12-18 hosting note: Amplify Gen 3 Console `BuildConfig` (`RootDirectory: apps/web`, monorepo `npm ci` + `contracts` build) is authoritative for `fog-ahead`, alongside root `amplify.yml`.
- 2026-12-19 recorded fixture note: `fixtures/analyze.recorded.json` is kept local-only (gitignored). AWS Service Terms URL checked: https://aws.amazon.com/service-terms/ (no exact clause number claimed). Local-data cleanup reminder: delete local `fixtures/analyze.recorded.json` and raw captures before **2027-01-18** (30 days), and also remove the bundled fixture from Lambda/S3 (redeploy without the file or run `sam delete`). Clean clones of the public repo will return `404 SAMPLE_NOT_AVAILABLE` for `dataMode: "recorded"`.
- 2026-12-19 contract amendment (D1, local tag `contract-v1.2`, not pushed): added additive `WindowsRequest`, `WindowDepartureSummary`, `WindowRecommendationStatus`, `WindowRecommendation`, and `WindowsResponse` in `packages/contracts/src/index.ts` for `POST /v1/windows` (best-departure-window sweep). Existing `AnalyzeRequest`, `AnalyzeResponse`, and `SCHEMA_VERSION = "1.0"` remain unchanged.
