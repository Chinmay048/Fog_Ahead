# Curated Fog-Belt Corridors & Landmarks

FogAhead v1.1 restricts route selection to 8 OSM-verified North Indian fog-belt hubs and enforces a 600 km maximum route distance.

## Curated Landmarks (`[lon, lat]`)

| ID | English | Hindi | Coordinates `[lon, lat]` |
| :--- | :--- | :--- | :--- |
| `delhi-kashmere-gate` | Delhi (Kashmere Gate) | दिल्ली (कश्मीरी गेट) | `[77.228, 28.667]` |
| `agra-fort` | Agra Fort | आगरा किला | `[78.021, 27.180]` |
| `lucknow-charbagh` | Lucknow (Charbagh) | लखनऊ (चारबाग) | `[80.9231, 26.8324]` |
| `chandigarh-isbt-17` | Chandigarh (ISBT 17) | चंडीगढ़ (आईएसबीटी 17) | `[76.7792, 30.7354]` |
| `jaipur-sindhi-camp` | Jaipur (Sindhi Camp) | जयपुर (सिंधी कैंप) | `[75.7996, 26.9225]` |
| `amritsar-junction` | Amritsar Junction | अमृतसर जंक्शन | `[74.8671, 31.6332]` |
| `bareilly-junction` | Bareilly Junction | बरेली जंक्शन | `[79.4103, 28.3381]` |
| `kanpur-central` | Kanpur Central | कानपुर सेंट्रल | `[80.3512, 26.4539]` |

- Default corridor: `delhi-kashmere-gate` → `agra-fort`.
- Requests with unknown IDs return `UNKNOWN_PLACE` (HTTP 400); requests with identical origin and destination return `INVALID_REQUEST` (HTTP 400).

## 600 km Route Cap

- After `resolveRoute` succeeds and before calling Open-Meteo, `POST /v1/analyze` checks `route.totalDistanceM > 600_000`.
- Routes exceeding 600 km are rejected with HTTP 400 and error code `INVALID_REQUEST`, naming the route distance in km and the 600 km limit, without issuing a weather forecast request.
