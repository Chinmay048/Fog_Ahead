# FogAhead

**Compare the same drive at different departure times and see how many kilometres are forecast to sit in low visibility, at the moment you would actually be there.**

Built for a family leaving Delhi for Agra at dawn during winter fog.

Built during the WeMakeDevs x AWS Builder Center **Winter Hacks** (Dec 17-20, 2026). FogAhead is a **non-commercial hackathon demo** using Open-Meteo forecast data (CC BY 4.0).

- **Live application:** https://fog-ahead.amplify.app
- **Instant sample/demo mode:** https://fog-ahead.amplify.app/?demo=1
- **Demo video:** _[Demo video link — placeholder]_
- **Write-up:** _[Submission write-up link — placeholder]_

## The problem

Winter fog on Indian highways such as Delhi-Agra is a known hazard. Families check the weather at the origin and the destination, but that says nothing about the middle of the drive, which is where the fog sits. Departure time matters a lot because fog usually lifts through the morning, yet there is no easy way to see how an early-morning departure compares with a later one on the same road.

## The solution

FogAhead takes one fixed route and either two departure times (`POST /v1/analyze`) or a departure-time sweep (`POST /v1/windows`), and reports how many kilometres of the route are **forecast** to fall in each visibility band **at the estimated time of arrival at that stretch**, not at the departure hour.

## How it works

1. Resolve the route (up to **600 km**; longer routes return `400 INVALID_REQUEST`) across **8 OSM-verified northern-India fog-belt hubs** (see [docs/CORRIDORS.md](docs/CORRIDORS.md)).
2. Split the route into equal segments of about 10 km (maximum 60) and take each segment's midpoint.
3. Estimate when the vehicle reaches each midpoint for each departure time (`ETA_APPROXIMATED`).
4. Look up the forecast visibility for the nearest forecast hour (within 30 minutes). Anything missing, null, stale (> 360 min), or malformed counts as **unknown**.
5. Classify each segment into 6 visibility bands (`<200 m`, `200–500 m`, `500–1000 m`, `1–5 km` reduced visibility, `>=5 km` clear, and `unknown`) and total the kilometres per band.
6. Compare departures or recommend the lowest-exposure departure window only when known coverage and deltas are material.

## Architecture

```mermaid
flowchart TD
    W["Web app (AWS Amplify)"] -->|"POST /v1/analyze, POST /v1/windows"| G["Amazon API Gateway (HTTP API, 10 rps / 20 burst)"]
    G --> L["AWS Lambda (Node.js 22, TypeScript)"]
    L --> R["Amazon Location Service: Routes v2"]
    L --> D["Amazon DynamoDB: weather-only cache (30m bucket / 6h stale)"]
    L --> M["Open-Meteo: hourly visibility forecast"]
    L --> E["Pure engine: sample, ETA, match, bands, compare"]
    L --> C["Amazon CloudWatch Logs (structured cache status)"]
```

All analysis runs in the Lambda function, so there is one copy of the logic and no credentials in the browser. The engine is a pure function with no network access and an injected clock, which keeps results reproducible and testable.

## Where AWS fits

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the full Mermaid stack diagram, service-by-service rationale, request flows, least-privilege IAM, and reliability design, and [docs/AWS_PROOF.md](docs/AWS_PROOF.md) for the console verification checklist.

## AWS implementation

FogAhead uses AWS managed services to host the application and process route analysis requests.

| AWS service | Role in FogAhead |
|---|---|
| **AWS Amplify Hosting** | Hosts and serves the React frontend. |
| **Amazon API Gateway (HTTP API)** | Exposes `/v1/health`, `/v1/analyze`, `/v1/windows`, CORS, and `10` rps / `20` burst throttling. |
| **AWS Lambda** | Runs the TypeScript backend (`nodejs22.x`, 512 MB, 25 s timeout) and coordinates route/weather analysis. |
| **Amazon Location Service (Routes v2)** | Calculates live route geometry and duration (`geo-routes:CalculateRoutes`). Route responses are never cached. |
| **Amazon DynamoDB** | Weather-only cache (`PAY_PER_REQUEST`, `expiresAt` TTL): 30-min bucket + 6-h stale fallback, scoped to table-ARN `GetItem`/`PutItem` IAM only. |
| **Amazon CloudWatch Logs** | Stores 14-day structured request logs including `cache: "hit" | "miss" | "stale" | "bypass"`. |
| **AWS SAM** | Defines, builds and deploys the serverless backend infrastructure. |

## Honesty & limitations

- **Real-world sanity check:** In the live Dec 22, 2026 Delhi–Agra morning fog window, FogAhead showed `190 km` of `< 200 m` dense fog at `07:30 IST` vs `20 km` at `13:30 IST`, matching typical IMD dense-fog advisory windows on the Yamuna Expressway.
- **Forecast != observation:** It shows **forecast** visibility from a weather model (~5.9 km grid, coarser than the road), not observed road visibility.
- **Unknown != safe:** Anything missing, null, stale (> 360 min), or malformed counts as **unknown**, never safe.
- **1–5 km reduced visibility vs <1 km fog:** `<1 km` bands represent dense-to-moderate fog; `1–5 km` represents reduced visibility / haze contrast.
- **Approximate ETAs (`ETA_APPROXIMATED`):** Arrival times at segment midpoints are estimates based on route duration or fallback speed.
- **Safety:** FogAhead does not predict accidents or declare any route safe.

## Data modes

Every result is labelled as one of: **live**, **recorded** (a genuinely captured past forecast), or **Synthetic illustration** (`synthetic` mode). Recorded and synthetic results are shown only when explicitly requested.

Note: `fixtures/analyze.recorded.json` is gitignored/untracked in clean clones, so `POST /v1/analyze` with `dataMode: "recorded"` returns `404 SAMPLE_NOT_AVAILABLE` on clean clones. Frontend sample mode serves static `/analyze.mock.json` and `/analyze.partial.json`.

## Tech stack

- Frontend: React, Vite, TypeScript, Tailwind, MapLibre GL JS
- Backend: Node.js 22 and TypeScript on AWS Lambda
- AWS: Amplify Hosting, API Gateway (HTTP API), Lambda, Location Service (Routes v2), DynamoDB, CloudWatch, SAM
- Data: Open-Meteo hourly visibility
- Tests: Vitest

## Repository structure

```
apps/api          Lambda handler, validation, routing, weather, DynamoDB cache
apps/web          Phone-first web app
packages/contracts  Shared request/response types
packages/engine   Pure exposure engine
infra             AWS SAM template
fixtures          Request/response fixtures and captured provider samples
docs              Decisions, data quality notes, corridors, AI disclosure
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
| `WEATHER_CACHE_TABLE` | DynamoDB table name for weather-only cache (Lambda) | SAM-managed |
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
- Check live fog hours across corridors (read-only):
  ```powershell
  $env:AWS_PROFILE = "fogahead"
  $env:AWS_REGION = "ap-south-1"
  npx tsx apps/api/scripts/find-fog-hours.ts --live
  ```

## API summary

- `GET /v1/health` -> `{ "status": "ok", "schemaVersion": "1.0" }`
- `POST /v1/analyze` -> Compares two departure times on a route (`AnalyzeRequest` -> `AnalyzeResponse` or typed `ErrorResponse`).
- `POST /v1/windows` -> Sweeps departure windows across a date/hour range (`WindowsRequest` -> `WindowsResponse` with `recommendation`).

## Deploy (AWS SAM & Amplify)

```powershell
npm run build
npm run bundle -w @fogahead/api
Push-Location infra
sam validate --lint
sam build
sam deploy --no-confirm-changeset --no-fail-on-empty-changeset --profile fogahead --region ap-south-1
Pop-Location
$env:API_URL = "<ApiUrl>"
pwsh -File apps/api/scripts/smoke.ps1
```

Frontend is hosted on AWS Amplify Hosting at `https://fog-ahead.amplify.app`.

## Credits, terms, and AI disclosure

- **Weather data:** Weather data by [Open-Meteo.com](https://open-meteo.com/) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)) — used for non-commercial hackathon/research demonstration in accordance with Open-Meteo terms.
- **Routing:** Amazon Location Service (Routes v2).
- **Basemap:** OpenStreetMap contributors.

FogAhead was developed with assistance from AI tools for implementation, debugging, code review, testing, deployment support, and documentation. For the detailed tool-wise activity log, see [docs/AI_DISCLOSURE.md](docs/AI_DISCLOSURE.md). See also [docs/CREDITS.md](docs/CREDITS.md) and [docs/CONTRIBUTIONS.md](docs/CONTRIBUTIONS.md).
