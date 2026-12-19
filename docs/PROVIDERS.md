# Providers

## Endpoint
- Weather (Open-Meteo): `https://api.open-meteo.com/v1/forecast` (from `DEFAULT_BASE_URL` in `apps/api/src/weather/openMeteo.ts`; query params `hourly=visibility`, `timeformat=unixtime`, `forecast_days=4`; `model`: `null` when `WEATHER_MODEL` is unset, no `models` param sent).
- Routing (Amazon Location Routes v2): `@aws-sdk/client-geo-routes` (`CalculateRoutes`, `ap-south-1`, `10_000 ms` timeout in `apps/api/src/routing/routesV2.ts` and `osrm.ts`)

## Units
- Weather visibility: metres (`m`)
- Routing: metres (`m`) and seconds (`s`) — verified in `fixtures/raw/routes-v2.json`

## Horizon
- Weather: `2026-12-17T00:00:00Z` to `2026-12-20T23:00:00Z` (96 hourly values per point)

## Terms
- Open-Meteo usage terms: PENDING (CC BY 4.0 attribution in adapter; commercial/rate-limit terms URL not yet verified)
- Amazon Location Routes v2: AWS Service Terms (https://aws.amazon.com/service-terms/ — no exact clause number claimed; `ap-south-1`, `PricingBucket: Core` in `fixtures/raw/routes-v2.json`). Local-data cleanup reminder: delete local `fixtures/analyze.recorded.json` (gitignored) and raw captures before **2027-01-18** (30 days). Clean clones of the public repo will return `404 SAMPLE_NOT_AVAILABLE` for `dataMode: "recorded"`.

## Region
- Routing (Amazon Location Routes v2): `ap-south-1`

## Measured responses
- Weather (2026-12-17, straight-line smoke test, not a route):
  - Command: `npm run capture -w @fogahead/api -- --weather-only`
  - Sample points: `19`
  - Non-null visibility: `1824 / 1824`
  - Visibility (min / median / max): `1020 / 6080 / 9480 m`
  - Max grid offset: `5.79 km`
  - Distinct grid cells: `19`
  - Raw artifact: `fixtures/raw/open-meteo.json`
- Routing (Amazon Location Routes v2, verified):
  - Raw artifact: `fixtures/raw/routes-v2.json` (`PricingBucket: Core`, `LegGeometryFormat: Simple`, `ap-south-1`)
  - Live `fogahead-api` stack smoke test (`POST /v1/analyze`): `212,726 m` Delhi–Agra / `209,042 m` Agra–Delhi

## Pending
- Open-Meteo commercial/rate-limit licence/terms URL verification (still PENDING).
