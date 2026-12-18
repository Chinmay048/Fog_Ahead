# Member 1 Handoff (Backend, API & AWS Infra)

- **Current `HEAD` SHA at handoff prep:** `417e85d` (updated with Phase A-D commits in this branch)
- **Live API URL:** `https://t87nx3b2o8.execute-api.ap-south-1.amazonaws.com`
- **Stack / Region:** `fogahead-api` / `ap-south-1` (AWS CLI profile `fogahead`)
- **Backup Owner:** PENDING confirmation

## Verified Commands (Windows PowerShell)

```powershell
npm run typecheck
npm test
npm run build
npm run bundle -w @fogahead/api
Set-Location infra
sam validate --lint
sam build
sam deploy --no-confirm-changeset --no-fail-on-empty-changeset
```

Smoke test (requires PowerShell 7+ / `pwsh`):

```powershell
$env:API_URL = "https://t87nx3b2o8.execute-api.ap-south-1.amazonaws.com"
pwsh -File .\apps\api\scripts\smoke.ps1
```

## Known Limits & Pending Items

- Lambda runtime is `nodejs22.x` in `infra/template.yaml` (future upgrade to `nodejs24.x` pending).
- Lambda IAM policy uses `geo-routes:CalculateRoutes` with `Resource: "*"` (scope down if supported).
- API Gateway throttling is set to 5 rps / burst 10.
- `dataMode: "recorded"` returns a typed error because `fixtures/analyze.recorded.json` is not present in the repo.
- AWS Console root MFA and billing/budget alerts: PENDING manual verification.
- Availability / V1-V2 Builder Center verification: PENDING confirmation.
