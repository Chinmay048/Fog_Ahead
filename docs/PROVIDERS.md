# Providers

## Endpoint
- Weather (Open-Meteo): `https://api.open-meteo.com/v1/forecast` (from `DEFAULT_BASE_URL` in `apps/api/src/weather/openMeteo.ts`; query params `hourly=visibility`, `timeformat=unixtime`, `forecast_days=4`; `model`: `null` when `WEATHER_MODEL` is unset, no `models` param sent).
- Routing (Amazon Location Routes v2): PENDING (needs AWS credentials)

## Units
- Weather visibility: metres (`m`)
- Routing: PENDING (needs AWS credentials)

## Horizon
- Weather: `2026-12-17T00:00:00Z` to `2026-12-20T23:00:00Z` (96 hourly values per point)

## Terms
- Open-Meteo usage terms: PENDING (CC BY 4.0 attribution in adapter; commercial/rate-limit terms not yet verified)
- Amazon Location Routes v2: PENDING (needs AWS credentials)

## Region
- Routing (Amazon Location Routes v2): PENDING (needs AWS credentials)

## Measured responses
- Weather (2026-12-17, straight-line smoke test, not a route):
  - Command: `npm run capture -w @fogahead/api -- --weather-only`
  - Sample points: `19`
  - Non-null visibility: `1824 / 1824`
  - Visibility (min / median / max): `1020 / 6080 / 9480 m`
  - Max grid offset: `5.79 km`
  - Distinct grid cells: `19`
  - Raw artifact: `fixtures/raw/open-meteo.json`
- Routing (Amazon Location Routes v2): PENDING (needs AWS credentials)

## Pending
- Amazon Location Routes v2 measured capture and region/terms verification (needs AWS credentials).
- Open-Meteo usage terms verification.
- End-to-end live route + weather capture.
