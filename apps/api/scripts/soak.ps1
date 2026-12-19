param(
  [string]$Endpoint = "https://t87nx3b2o8.execute-api.ap-south-1.amazonaws.com/v1/analyze",
  [string]$WindowsEndpoint = "https://t87nx3b2o8.execute-api.ap-south-1.amazonaws.com/v1/windows",
  [int]$SequentialCount = 30,
  [int]$SpacingSeconds = 4,
  [int]$BurstCount = 10,
  [string]$OutFile = "docs/evidence/soak-2026-12-19.txt"
)

$ErrorActionPreference = "Continue"
$istOffset = [TimeSpan]::FromMinutes(330)
$nowIst = [DateTimeOffset]::UtcNow.ToOffset($istOffset)
$targetIst = if ($nowIst.Hour -ge 12) { $nowIst.AddDays(1) } else { $nowIst }
$dateIst = $targetIst.ToString("yyyy-MM-dd")
$body = '{"schemaVersion":"1.0","originId":"delhi-kashmere-gate","destinationId":"agra-fort","departures":["' + $dateIst + 'T01:00:00Z","' + $dateIst + 'T04:30:00Z"],"dataMode":"live"}'
$windowsBody = '{"schemaVersion":"1.0","originId":"delhi-kashmere-gate","destinationId":"agra-fort","dateIst":"' + $dateIst + '","fromHourIst":5,"toHourIst":10,"stepMinutes":60}'

function Redact-Text([string]$s) {
  if (-not $s) { return $s }
  return ($s -replace '\b\d{12}\b', '<REDACTED_ACCOUNT_ID>')
}

function Get-Percentile([double[]]$sorted, [double]$p) {
  if ($sorted.Count -eq 0) { return 0 }
  $idx = [Math]::Ceiling(($p / 100.0) * $sorted.Count) - 1
  if ($idx -lt 0) { $idx = 0 }
  if ($idx -ge $sorted.Count) { $idx = $sorted.Count - 1 }
  return [Math]::Round($sorted[$idx], 0)
}

function Invoke-Probe([string]$phase, [int]$n, [string]$url = $Endpoint, [string]$payload = $body) {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $status = 0
  $err = ""
  $content = ""
  try {
    $resp = Invoke-WebRequest -Uri $url -Method POST -ContentType "application/json" -Body $payload -UseBasicParsing -TimeoutSec 30
    $status = [int]$resp.StatusCode
    $content = [string]$resp.Content
  } catch {
    if ($_.Exception.Response) {
      $status = [int]$_.Exception.Response.StatusCode
      try {
        $reader = New-Object System.IO.StreamReader($_.Exception.Response.GetResponseStream())
        $content = $reader.ReadToEnd()
      } catch {}
    }
    $err = Redact-Text ($_.Exception.Message)
  }
  $sw.Stop()
  [PSCustomObject]@{
    Phase   = $phase
    Index   = $n
    Status  = $status
    Ms      = [int]$sw.ElapsedMilliseconds
    Error   = $err
    Content = $content
  }
}

$seqResults = @()
for ($i = 1; $i -le $SequentialCount; $i++) {
  $seqResults += Invoke-Probe -phase "seq" -n $i
  if ($i -lt $SequentialCount) { Start-Sleep -Seconds $SpacingSeconds }
}

$winResults = @()
if ($WindowsEndpoint) {
  $wr = Invoke-Probe -phase "windows" -n 1 -url $WindowsEndpoint -payload $windowsBody
  Write-Host "POST /v1/windows response (status=$($wr.Status)): $(Redact-Text $wr.Content)"
  if ($wr.Status -ne 200) {
    throw "POST /v1/windows returned $($wr.Status): $(Redact-Text $wr.Content)"
  }
  $wJson = $wr.Content | ConvertFrom-Json
  if (-not $wJson.recommendation -or -not $wJson.recommendation.status) {
    throw "POST /v1/windows returned empty recommendation"
  }
  $winResults += $wr
}

$burstJobs = @()
for ($i = 1; $i -le $BurstCount; $i++) {
  $burstJobs += Start-Job -ScriptBlock {
    param($ep, $payload, $idx)
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $status = 0
    $err = ""
    try {
      $resp = Invoke-WebRequest -Uri $ep -Method POST -ContentType "application/json" -Body $payload -UseBasicParsing -TimeoutSec 30
      $status = [int]$resp.StatusCode
    } catch {
      if ($_.Exception.Response) {
        $status = [int]$_.Exception.Response.StatusCode
      }
      $err = ($_.Exception.Message -replace '\b\d{12}\b', '<REDACTED_ACCOUNT_ID>')
    }
    $sw.Stop()
    [PSCustomObject]@{
      Phase  = "burst"
      Index  = $idx
      Status = $status
      Ms     = [int]$sw.ElapsedMilliseconds
      Error  = $err
    }
  } -ArgumentList $Endpoint, $body, $i
}

$burstResults = $burstJobs | Wait-Job | Receive-Job
$burstJobs | Remove-Job -Force

function Summarize([string]$label, $rows) {
  $ms = @($rows | ForEach-Object { [double]$_.Ms } | Sort-Object)
  $ok = @($rows | Where-Object { $_.Status -eq 200 }).Count
  $fail = $rows.Count - $ok
  $codes = ($rows | Group-Object Status | Sort-Object Name | ForEach-Object { "$($_.Name):$($_.Count)" }) -join ", "
  $p50 = Get-Percentile $ms 50
  $p95 = Get-Percentile $ms 95
  $min = if ($ms.Count) { [int]$ms[0] } else { 0 }
  $max = if ($ms.Count) { [int]$ms[$ms.Count - 1] } else { 0 }
  return @(
    "$label ($($rows.Count) calls): 200=$ok, non-200=$fail, codes=[$codes]"
    "  latency ms: min=$min p50=$p50 p95=$p95 max=$max"
  )
}

$ts = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
$lines = @(
  "Soak Test Evidence — 2026-12-19"
  "Timestamp (UTC): $ts"
  "Endpoint: $Endpoint"
  "Request body: $body"
  ""
)
$lines += Summarize "Sequential (spacing ${SpacingSeconds}s)" $seqResults
$lines += Summarize "Parallel burst" $burstResults
if ($winResults.Count -gt 0) {
  $lines += Summarize "POST /v1/windows ($WindowsEndpoint)" $winResults
}
$allFail = @($seqResults + $burstResults + $winResults | Where-Object { $_.Status -ne 200 })
$lines += ""
if ($allFail.Count -eq 0) {
  $lines += "Failures: 0"
} else {
  $lines += "Failures ($($allFail.Count)):"
  foreach ($f in $allFail) {
    $lines += "  [$($f.Phase)#$($f.Index)] status=$($f.Status) ms=$($f.Ms) err=$(Redact-Text $f.Error)"
  }
}

$outDir = Split-Path -Parent $OutFile
if ($outDir -and -not (Test-Path $outDir)) { New-Item -ItemType Directory -Path $outDir -Force | Out-Null }
$lines | Set-Content -Path $OutFile -Encoding UTF8
$lines | ForEach-Object { Write-Host $_ }
