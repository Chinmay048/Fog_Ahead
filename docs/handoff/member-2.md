# Member 2 Handoff (Frontend & Hosting)

- **Current `HEAD` SHA at handoff prep:** `72fccd735d73a97bf781cfcb00fab6e9309a423b` (`main`)
- **Member 2 branch commit:** `707f822` — **PENDING push to `origin/feat/m2-web`** (NOT merged)
- **Live Frontend URL:** `https://fog-ahead.amplify.app`
- **Amplify Gen 3 App:** `fog-ahead` (`ap-south-1`, `production` env)
- **Backup Owner:** PENDING confirmation

## Verified Commands (Windows PowerShell)

```powershell
npm run lint -w apps/web
npm run typecheck
npm test -w apps/web
npm run build -w apps/web
```

Environment variables (Amplify `production` / local `.env`):
- `VITE_API_BASE_URL=https://t87nx3b2o8.execute-api.ap-south-1.amazonaws.com` (public endpoint URL only; never put secrets in `VITE_*`).
- `VITE_MAP_STYLE_URL` (optional; defaults to OpenStreetMap raster tiles in `apps/web/src/components/RouteMap.tsx`).

## Known Limits & Pending Items

- `apps/web/src/App.tsx` renders the 4 limitations strings inline under "Data source & freshness" rather than behind a separate "About this forecast" toggle.
- `lucide-react` is listed in `apps/web/package.json` but unused in `apps/web/src/`.
- Amplify response headers currently include `Strict-Transport-Security` and `X-Content-Type-Options`, but lack `X-Frame-Options`, `Referrer-Policy`, and `Content-Security-Policy`.
- Phone visual check (`V6`), Niyati's Sat/Sun availability window, and backup UI recording link (`V9`): PENDING.
