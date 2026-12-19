# FogAhead

**Compare the same drive at two departure times and see how many kilometres are forecast to sit in low visibility, at the moment you would actually be there.**

Built during the WeMakeDevs x AWS Builder Center **Winter Hacks** (Dec 17-20, 2026). FogAhead is a deployed web application that helps drivers compare forecast visibility conditions across different departure times on the same route.

**Live application:** https://fog-ahead.amplify.app

## The problem

Winter fog on Indian highways such as Delhi-Agra is a known hazard. Families check the weather at the origin and the destination, but that says nothing about the middle of the drive, which is where the fog sits. Departure time matters a lot because fog usually lifts through the morning, yet there is no easy way to see how a 6 AM departure compares with a 10 AM one on the same road.

## The solution

FogAhead takes one fixed route and two departure times, and reports how many kilometres of the route are **forecast** to fall in each visibility band **at the estimated time of arrival at that stretch**, not at the departure hour. The two departures are shown side by side so a family can choose.

## How it works

1. Split the route into equal segments of about 10 km (maximum 60) and take each segment's midpoint.
2. Estimate when the vehicle reaches each midpoint for each departure time.
3. Look up the forecast visibility for the nearest forecast hour (within 30 minutes). Anything missing, null, stale or malformed counts as **unknown**.
4. Classify each segment into a visibility band and total the kilometres per band, including unknown.
5. Compare the two departures. A conclusion such as "lower forecast exposure" is drawn only when both have enough known coverage and the difference is material. Otherwise only the breakdown is shown.

## Architecture

```mermaid
flowchart TD
    W["Web app (AWS Amplify)"] -->|"POST /v1/analyze"| G["Amazon API Gateway (HTTP API)"]
    G --> L["AWS Lambda (Node.js, TypeScript)"]
    L --> R["Amazon Location Service: Routes v2"]
    L --> M["Open-Meteo: hourly visibility forecast"]
    L --> E["Pure engine: sample, ETA, match, bands, compare"]
    L --> C["Amazon CloudWatch Logs"]
```

All analysis runs in the Lambda function, so there is one copy of the logic and no credentials in the browser. The engine is a pure function with no network access and an injected clock, which keeps results reproducible and testable.

## AWS implementation

FogAhead uses AWS managed services to host the application and process route analysis requests.

| AWS service | Role in FogAhead |
|---|---|
| **AWS Amplify Hosting** | Hosts and serves the React frontend. |
| **Amazon API Gateway (HTTP API)** | Exposes the backend endpoints and handles HTTP requests, CORS and request throttling. |
| **AWS Lambda** | Runs the TypeScript backend and coordinates route analysis. |
| **Amazon Location Service (Routes v2)** | Calculates route information and supports route-distance estimation. |
| **Amazon CloudWatch Logs** | Stores structured backend logs for monitoring and debugging. |
| **AWS SAM** | Defines, builds and deploys the serverless backend infrastructure. |

**Lambda configuration:** Node.js 22 runtime, 512 MB memory and a 25-second timeout. CloudWatch log retention is configured for 14 days. API throttling is configured with a rate limit of 5 requests per second and a burst limit of 10.

The Lambda function retrieves routing information and Open-Meteo visibility forecasts, then passes the data through the shared exposure engine to generate the comparison. API credentials and backend configuration remain server-side.

## What FogAhead does not claim

- It does not measure road visibility. It shows **forecast** visibility from a weather model whose grid is coarser than the road.
- It does not predict accidents or say a route is safe.
- Arrival times are estimates.
- "Unknown" means no usable data. It never means safe.
- Fog is not assumed to be the cause of every low reading.

## Data modes

Every result is labelled as one of: **live**, **recorded** (a genuinely captured past forecast), or **Synthetic illustration** (`synthetic` mode). Recorded and synthetic results are shown only when the user explicitly opens them.

Note: The deployed Lambda API returns `404 SAMPLE_NOT_AVAILABLE` for API-side `dataMode: "synthetic"` or `"recorded"` because sample fixtures are served statically by the frontend (`/analyze.mock.json` and `/analyze.partial.json`).

## Tech stack

- Frontend: React, Vite, TypeScript, Tailwind, MapLibre GL JS
- Backend: Node.js and TypeScript on AWS Lambda
- AWS: Lambda, API Gateway, Amplify Hosting, Amazon Location Service (Routes v2), CloudWatch, SAM
- Data: Open-Meteo hourly visibility
- Tests: Vitest

## Repository structure

```
apps/api          Lambda handler, validation, routing and weather adapters
apps/web          Phone-first web app
packages/contracts  Shared request/response types
packages/engine   Pure exposure engine
infra             AWS SAM template
fixtures          Request/response fixtures and captured provider samples
docs              Decisions, data quality notes, AI disclosure
```

## Quick start (Windows PowerShell)

```powershell
git clone https://github.com/Chinmay048/Fog_Ahead.git
cd Fog_Ahead
npm ci
npm run typecheck
npm test
npm run build
```

## Environment variables

| Variable | Description | Default / Example |
|---|---|---|
| `TARGET_AWS_REGION` | AWS region for Amazon Location Routes v2 (Lambda) | `ap-south-1` |
| `MAX_HORIZON_H` | Maximum forecast horizon in hours (Lambda) | `72` |
| `WEATHER_MODEL` | Optional Open-Meteo model override (Lambda) | unset |
| `ROUTING_OSRM_URL` | Optional OSRM fallback base URL (Lambda) | unset |
| `VITE_API_BASE_URL` | Public API base URL for `apps/web` (no secrets) | unset (use sample mode) |
| `VITE_MAP_STYLE_URL` | Optional MapLibre style JSON URL for `apps/web` | OpenStreetMap raster tiles |

## Running locally

- Engine sample table (synthetic fixture):
  ```powershell
  npm run sample -w @fogahead/engine
  ```
- Local API handler against `fixtures/analyze.request.json` (live providers):
  ```powershell
  npx tsx apps/api/scripts/local.ts
  ```

## API summary

- `GET /v1/health` -> `{ "status": "ok", "schemaVersion": "1.0" }`
- `POST /v1/analyze` -> Accepts `AnalyzeRequest` and returns `AnalyzeResponse` (or typed `ErrorResponse`). See `docs/PROVIDERS.md` for provider details.

Example request (`fixtures/analyze.request.json`, `dataMode: "synthetic"`):

```json
{
  "schemaVersion": "1.0",
  "originId": "delhi-kashmere-gate",
  "destinationId": "agra-fort",
  "departures": ["2026-12-18T00:30:00Z", "2026-12-18T04:30:00Z"],
  "dataMode": "synthetic"
}
```

Example response summary (`fixtures/analyze.mock.json`, `dataMode: "synthetic"`):

```json
{
  "schemaVersion": "1.0",
  "requestId": "req-fixture-mock-001",
  "dataMode": "synthetic",
  "comparison": {
    "verdict": "B_lower_forecast_exposure",
    "lowerVisibilityDeltaM": 60000,
    "coverageA": 1,
    "coverageB": 1
  }
}
```

## Deploy (AWS SAM & Amplify)

```powershell
npm run build
npm run bundle -w @fogahead/api
Set-Location infra
sam validate --lint
sam build
sam deploy --no-confirm-changeset --no-fail-on-empty-changeset
$env:API_URL = "<ApiUrl>"
pwsh -File ..\apps\api\scripts\smoke.ps1
```

Frontend is hosted on AWS Amplify Hosting at `https://fog-ahead.amplify.app`.

## Roadmap

- [x] Shared contracts and fixtures
- [x] Deterministic exposure engine with tests
- [x] Routing and weather adapters with fallbacks
- [x] Analyze handler and typed errors
- [x] Deployment on AWS (SAM) and deployed smoke test
- [x] Web app deployed on AWS Amplify (`https://fog-ahead.amplify.app`)
- [ ] Demo video

## Credits and AI disclosure

FogAhead was developed with assistance from AI tools for implementation,
debugging, code review, testing, deployment support, and documentation.
Tools used included Antigravity (Gemini), ChatGPT, GitHub Copilot SDK,
Gemini Chat, Claude, and Cursor (Grok 4.6).

AI tools were used as development aids; implementation and verification
were performed against the project's code, tests, and deployment evidence.
For the detailed tool-wise activity log, see
[AI Tool Disclosure](docs/AI_DISCLOSURE.md).

Weather data: [Open-Meteo](https://open-meteo.com/).
Routing: Amazon Location Service.
Basemap: OpenStreetMap contributors.

See also [Credits](docs/CREDITS.md) and
[Contributions](docs/CONTRIBUTIONS.md).
