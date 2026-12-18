# Credits & Attributions

## Data Providers & Maps

| Provider / Service | Usage | Attribution / Terms |
|---|---|---|
| Open-Meteo (`https://api.open-meteo.com/v1/forecast`) | Hourly visibility forecast (`hourly=visibility`) | CC BY 4.0 attribution in adapter (`docs/PROVIDERS.md`); commercial/rate-limit terms: PENDING verification |
| Amazon Location Service (Routes v2) | Highway route geometry, distance, and duration (`@aws-sdk/client-geo-routes`) | AWS Service Terms (India / `ap-south-1`); detailed terms capture: PENDING verification |
| OpenStreetMap (OSM) | Default raster basemap tiles (`https://tile.openstreetmap.org/{z}/{x}/{y}.png`) in `apps/web/src/components/RouteMap.tsx` | `© OpenStreetMap contributors` |

## Frontend Libraries (`apps/web/package.json`)

| Library | Version Spec | Role |
|---|---|---|
| `react` / `react-dom` | `^19.3.1` | UI rendering |
| `maplibre-gl` | `^6.22.0` | Interactive route visibility map |
| `@fogahead/contracts` | `^1.0.0` | Shared TypeScript request/response types |
| `lucide-react` | `^1.94.0` | Declared dependency (unused in `apps/web/src/`) |
| `vite` | `^8.4.3` | Frontend dev server and bundler |
| `tailwindcss` / `@tailwindcss/vite` | `^4.3.5` | Styling |
| `typescript` | `~6.0.3` | Type checking |
| `eslint` | `^10.17.0` | Linting |

## Backend, Engine & Tooling (`package.json`, `apps/api/package.json`)

| Library / Tool | Version Spec | Role |
|---|---|---|
| `@aws-sdk/client-geo-routes` | `^3.1192.0` | Amazon Location Service Routes v2 client |
| `typescript` | `^5.7.2` | Root workspace TypeScript compiler |
| `vitest` | `^3.0.5` | Unit and integration test runner |
| `tsx` | `^4.19.2` | Local TypeScript script execution (`capture`, `explore`, `local`) |
| `esbuild` | Workspace build script (`apps/api/package.json`) | Lambda ESM bundling (`dist-lambda/handler.mjs`) |
| `@types/node` | `^22.10.0` (root) / `^26.6.12` (web) | Node.js type definitions |
