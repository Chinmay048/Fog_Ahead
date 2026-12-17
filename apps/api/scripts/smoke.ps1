$ErrorActionPreference = "Stop"

if (-not $env:API_URL) {
  Write-Error "API_URL environment variable is not set."
  exit 1
}

$base = $env:API_URL.TrimEnd("/")

try {
  $healthResp = Invoke-WebRequest -Method Get -Uri "$base/v1/health" -UseBasicParsing
  $healthJson = $healthResp.Content | ConvertFrom-Json
  Write-Host "GET /v1/health -> HTTP $($healthResp.StatusCode) status=$($healthJson.status) schemaVersion=$($healthJson.schemaVersion)"

  $body = Get-Content -Path (Join-Path $PSScriptRoot "../../../fixtures/analyze.request.json") -Raw
  $analyzeResp = Invoke-WebRequest -Method Post -Uri "$base/v1/analyze" -ContentType "application/json" -Body $body -UseBasicParsing
  $analyzeJson = $analyzeResp.Content | ConvertFrom-Json
  Write-Host "POST /v1/analyze -> HTTP $($analyzeResp.StatusCode) schemaVersion=$($analyzeJson.schemaVersion) dataMode=$($analyzeJson.dataMode) segments=$($analyzeJson.route.segments.Count)"
} catch {
  Write-Error "Smoke check failed: $_"
  exit 1
}
