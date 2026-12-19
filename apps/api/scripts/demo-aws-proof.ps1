#Requires -Version 7.0
param(
  [string]$ApiUrl = "https://t87nx3b2o8.execute-api.ap-south-1.amazonaws.com",
  [string]$LogGroup = "/aws/lambda/fogahead-api-AnalyzeFunction-JF7GAOr3Vdfk",
  [string]$AwsProfile = "fogahead",
  [string]$AwsRegion = "ap-south-1",
  [string]$OriginId = "kanpur-central",
  [string]$DestinationId = "lucknow-charbagh",
  [string]$DepartureA = "2026-12-22T01:00:00Z",
  [string]$DepartureB = "2026-12-22T04:30:00Z",
  [switch]$Fast
)

$ErrorActionPreference = "Stop"
$env:API_URL = $ApiUrl

function Redact-AwsIds {
  param([string]$Text)
  if ([string]::IsNullOrEmpty($Text)) { return $Text }
  return ($Text -replace '\b\d{12}\b', '<REDACTED>')
}

function Write-TypedCommand {
  param([string]$Command)
  Write-Host -NoNewline "PS E:\Fog_Ahead> " -ForegroundColor Green
  if ($Fast) {
    Write-Host $Command -ForegroundColor Cyan
    return
  }
  foreach ($ch in $Command.ToCharArray()) {
    Write-Host -NoNewline $ch -ForegroundColor Cyan
    Start-Sleep -Milliseconds (Get-Random -Minimum 22 -Maximum 58)
  }
  Start-Sleep -Milliseconds 350
  Write-Host ""
}

function Pause-Demo {
  param([int]$Ms = 1500)
  if (-not $Fast) { Start-Sleep -Milliseconds $Ms }
}

$runStartMs = [DateTimeOffset]::UtcNow.AddSeconds(-5).ToUnixTimeMilliseconds()

# --- Command 1: Live smoke suite (11/11) ---
$cmd1 = "pwsh -File apps/api/scripts/smoke.ps1"
Write-TypedCommand $cmd1
& pwsh -File (Join-Path $PSScriptRoot "smoke.ps1")
if ($LASTEXITCODE -ne 0) {
  Write-Host "smoke.ps1 exited with code $LASTEXITCODE (continuing to cache proof)" -ForegroundColor Yellow
}
Pause-Demo 1800

# --- Command 2: Two identical live POST /v1/analyze calls (miss -> hit) ---
$cmd2 = "POST /v1/analyze ($OriginId -> $DestinationId, 2026-12-22) x2"
Write-TypedCommand $cmd2
$body = @{
  schemaVersion = "1.0"
  originId      = $OriginId
  destinationId = $DestinationId
  departures    = @($DepartureA, $DepartureB)
  dataMode      = "live"
} | ConvertTo-Json -Depth 5

$sw1 = [System.Diagnostics.Stopwatch]::StartNew()
$resp1 = Invoke-RestMethod -Method POST -Uri "$ApiUrl/v1/analyze" -ContentType "application/json" -Body $body
$sw1.Stop()
$ms1 = [Math]::Round($sw1.Elapsed.TotalMilliseconds, 1)
Write-Host "Call #1 (cold/miss): ${ms1} ms  | requestId=$($resp1.requestId) | engineMs=$($resp1.timing.engineMs)" -ForegroundColor Yellow

Pause-Demo 800

$sw2 = [System.Diagnostics.Stopwatch]::StartNew()
$resp2 = Invoke-RestMethod -Method POST -Uri "$ApiUrl/v1/analyze" -ContentType "application/json" -Body $body
$sw2.Stop()
$ms2 = [Math]::Round($sw2.Elapsed.TotalMilliseconds, 1)
Write-Host "Call #2 (warm/hit):  ${ms2} ms  | requestId=$($resp2.requestId) | engineMs=$($resp2.timing.engineMs)" -ForegroundColor Green

Pause-Demo 1800

# --- Command 3: CloudWatch Logs proving cache: "miss" -> cache: "hit" ---
$cmd3 = "aws logs filter-log-events --log-group-name $LogGroup --filter-pattern '{ `$.cache = `"miss`" || `$.cache = `"hit`" }' --profile $AwsProfile --region $AwsRegion"
Write-TypedCommand $cmd3

# Wait briefly for CloudWatch log ingestion
Start-Sleep -Seconds 6

$rawLogs = aws logs filter-log-events `
  --log-group-name $LogGroup `
  --start-time $runStartMs `
  --filter-pattern '{ $.cache = "miss" || $.cache = "hit" }' `
  --profile $AwsProfile `
  --region $AwsRegion `
  --query "events[].message" `
  --output text

$redactedLogs = Redact-AwsIds ($rawLogs -join "`n")
if ([string]::IsNullOrWhiteSpace($redactedLogs)) {
  Write-Host "No matching CloudWatch cache events yet (log ingestion delay)." -ForegroundColor Red
} else {
  $redactedLogs -split "`r?`n" | ForEach-Object {
    if (-not [string]::IsNullOrWhiteSpace($_)) {
      Write-Host (Redact-AwsIds $_) -ForegroundColor Gray
    }
  }
}

Pause-Demo 2000
