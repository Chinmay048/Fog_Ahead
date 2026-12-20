# Project Status

| Area | Status | Notes |
|---|---|---|
| Contracts & fixtures | Frozen | `SCHEMA_VERSION = "1.0"` (`contract-v1.1` with `DISTANCE_DISCREPANCY`); `analyze.recorded.json` and `raw/predefined-route.json` not present |
| Engine | Complete | Deterministic exposure engine + Vitest suite (`packages/engine`) |
| API & Infra | Deployed | Stack `fogahead-api` in `ap-south-1` (`https://t87nx3b2o8.execute-api.ap-south-1.amazonaws.com`); CORS allows `http://localhost:5173` and `https://fog-ahead.amplify.app`; smoke 10/10 PASS via `pwsh`; soak 30/30 seq + 10/10 burst PASS (`docs/evidence/soak-2026-12-19.txt`); CloudWatch structured invocation log verified (`docs/evidence/cloudwatch-2026-12-19.txt`) |
| Web & Hosting | Deployed | Amplify Gen 3 (`amplifygen3`) app `fog-ahead` in `ap-south-1` (`https://fog-ahead.amplify.app`); live JS bundle `/assets/index--vLWQghE.js` verified containing API URL (`true`); `vite.config.ts` production build guard verified (unset -> exit 1, `ALLOW_NO_API=1` -> exit 0, `VITE_API_BASE_URL` set -> exit 0) |
| Release Hygiene | PASS | Latest full test suite 149/149 PASS (2026-12-20); historical release check 137/137 PASS and 0 secrets (`docs/evidence/release-check-2026-12-19.txt`) |
| Credits & Handoff | Updated | Root `CREDITS.md` created; 40-char SHAs populated in `docs/handoff/member-{1,2,3}.md` (T1 merged `origin/feat/m2-web` `707f822bda8691bea07938862be758179e613e4b` into `main` at `8069f68`) |
| Repo-clock audit | PASS | First commit `1d4f4ad` at `2026-12-17T11:10:29+05:30` (after `2026-12-17T08:00+05:30`) |

## Completed & Pending Manual / Team Checks

- `V1` / `V2` AWS Builder Center verification: DONE
- `V3` AWS cost/budget check (\$0.13 MTD in `ap-south-1`): DONE
- `V6` Phone / mobile data test + live Places v2 ("Meerut") verification: DONE
- Open-Meteo non-commercial hackathon demo notice: DONE
- `V9` Demo video link / final form submission: DONE (`https://youtu.be/Z6F8E_ElJZo`)
