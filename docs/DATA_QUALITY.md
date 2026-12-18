# FogAhead Data Quality & Engine Evidence

## Measured Values (2026-12-17)

Source: `docs/evidence/explore-2026-12-17.txt`

- Forecast horizon: 96 hours
- Sample points: 19 straight-line sample points
- Visibility below 1000 m: 0 km across all 96 hours
- Visibility range: min 1020 m, median 6080 m, max 9480 m
- 1000-5000 m band contrast: up to 190 km at 05:30-08:30 IST Thu, 160-180 km at 07:30 IST Sat/Sun, near 0 km by 09:30-10:30 IST
- Max grid offset: 5.79 km
- Distinct grid cells: 19 distinct grid cells for 19 segments

### Pending

- Route-distance delta
- Stale counts
- Match offsets

## 1. Purpose

This document records the validation rules, data-quality safeguards, test evidence, and known limitations of the FogAhead route visibility engine.

The engine is deterministic: the current time is supplied through `nowUtc`, rather than read from the system clock. It does not fetch route or forecast data itself.

## 2. Route input validation

The engine validates route geometry before generating samples.

- Route coordinates use `[longitude, latitude]` order.
- Coordinates must be finite and within valid longitude and latitude ranges.
- Swapped-looking coordinates for the Indian region are rejected.
- Routes with insufficient points or zero usable length are rejected.
- Haversine distance is calculated from route geometry.
- If provider distance is available, it is retained as the selected route distance.
- A provider-versus-Haversine discrepancy greater than 2% produces `DISTANCE_DISCREPANCY`; it does not silently replace provider distance.

## 3. Sampling and geometry

- The default target sampling interval is 10 km.
- The configured interval is bounded between 2 km and 25 km.
- The number of samples is capped at 60.
- Samples divide the selected route distance into segments.
- Segment IDs are stable and derived from the route ID and segment index.
- Segment midpoints and segment geometry are interpolated along the route polyline.
- The same planned segments are used when evaluating both departure options.

## 4. ETA and routing quality

- Valid routing spans are used when they cover the route continuously within the configured tolerance.
- If routing spans are absent or incomplete, the engine falls back to distance-proportional ETA.
- The fallback is explicitly identified through `ETA_APPROXIMATED`.
- ETA calculations use the supplied route duration and segment midpoint distance.

## 5. Forecast matching and data quality

- Forecast values are matched to the nearest valid forecast time.
- The configured matching tolerance is 30 minutes.
- When two forecast times are equally close, the earlier time is preferred.
- Missing forecast points, null values, malformed values, and values outside the matching window are not treated as valid visibility observations.
- Invalid or unavailable observations produce an unknown assessment rather than an assumed visibility value.
- Forecast freshness is checked using the supplied fetch time and model-run time.
- Fetch data older than the configured 360-minute threshold is treated as stale.
- Model-run data older than the configured 24-hour threshold is treated as stale.
- Missing model-run time is surfaced through `MODEL_RUN_TIME_UNAVAILABLE`.
- Duplicate forecast segment IDs are rejected instead of silently overwriting an earlier point.

## 6. Visibility classification and totals

Visibility bands use lower-bound-inclusive classification:

| Band | Visibility |
|---|---:|
| `lt200` | 0 to below 200 m |
| `m200_500` | 200 to below 500 m |
| `m500_1000` | 500 to below 1,000 m |
| `m1000_5000` | 1,000 to below 5,000 m |
| `ge5000` | 5,000 m and above |
| `unknown` | No usable observation |

- Unknown assessments are not assigned a visibility value.
- Distance totals are maintained for each visibility band and unknown coverage.
- The engine checks that the sum of band distances equals the selected route distance within the configured distance tolerance.
- Insufficient coverage and coarse forecast-grid resolution are surfaced as warnings rather than hidden.

## 7. Comparison safeguards

The engine compares the forecast exposure of the two departure options using the configured coverage and distance thresholds.

The comparison describes lower forecast exposure. It does not claim that a departure is safe or guarantee actual road visibility.

## 8. Verification evidence

The following checks were run during Member 3 verification:

| Check | Result |
|---|---|
| Contracts package build | Passed |
| Engine package build | Passed |
| Workspace TypeScript typecheck | Passed |
| Engine test suite | 30/30 passed (70/70 repo total as of commit `f36ab80`) |
| Engine test files | 2/2 passed |
| Runnable synthetic sample | Executed successfully |

The engine tests include coverage for route validation, sampling, ETA matching, forecast status handling, visibility-band boundaries, stale data, comparison behavior, distance conservation, routing-span fallback, provider-distance discrepancy boundaries, and duplicate forecast segment IDs.

## 9. Runnable sample

Run the synthetic example from the repository root:

```powershell
npm run sample -w @fogahead/engine
```

## 10. Known limitations

- Forecast visibility is model output, not a direct road-level observation.
- Forecast grid resolution may be coarser than individual route segments.
- ETA is approximate when complete routing spans are unavailable.
- A missing or unusable forecast value remains unknown; it must not be interpreted as safe.
- Synthetic fixture results demonstrate engine behavior, not real-world forecast accuracy.
- `fixtures/analyze.recorded.json` and `fixtures/raw/predefined-route.json` are not present in the repository (deployed Lambda returns `404 SAMPLE_NOT_AVAILABLE` for `dataMode: "recorded"`).
- Provider-specific data quality and live-data reliability depend on the upstream integration.

## 11. Reproduction commands

Run from the repository root:

```powershell
npm run build -w @fogahead/contracts
npm run build -w @fogahead/engine
npm run typecheck
npm test -w @fogahead/engine
npm run sample -w @fogahead/engine
```
