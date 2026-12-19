#Requires -Version 7.0
$ErrorActionPreference = "Stop"

if (-not $env:API_URL) {
  Write-Error "API_URL environment variable is not set."
  exit 1
}

$base = $env:API_URL.TrimEnd("/")
$results = [System.Collections.Generic.List[PSCustomObject]]::new()

function Invoke-ApiRequest {
  param(
    [Parameter(Mandatory = $true)][string]$Method,
    [Parameter(Mandatory = $true)][string]$Uri,
    [hashtable]$Headers = @{},
    [string]$Body = $null,
    [string]$ContentType = $null
  )

  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $statusCode = 0
  $respHeaders = @{}
  $respBody = ""

  try {
    $params = @{
      Method  = $Method
      Uri     = $Uri
      Headers = $Headers
    }
    if ($PSVersionTable.PSVersion.Major -ge 7) {
      $params.SkipHttpErrorCheck = $true
    } else {
      $params.UseBasicParsing = $true
    }
    if (-not [string]::IsNullOrEmpty($Body)) { $params.Body = $Body }
    if (-not [string]::IsNullOrEmpty($ContentType)) { $params.ContentType = $ContentType }

    $resp = Invoke-WebRequest @params
    $statusCode = [int]$resp.StatusCode
    foreach ($k in $resp.Headers.Keys) {
      $respHeaders[$k.ToLowerInvariant()] = ($resp.Headers[$k] -join ", ")
    }
    $respBody = $resp.Content
  } catch [System.Net.WebException] {
    $webResp = $_.Exception.Response
    if ($null -ne $webResp) {
      $statusCode = [int]$webResp.StatusCode
      foreach ($k in $webResp.Headers.AllKeys) {
        $respHeaders[$k.ToLowerInvariant()] = $webResp.Headers[$k]
      }
      $stream = $webResp.GetResponseStream()
      if ($null -ne $stream) {
        $reader = New-Object System.IO.StreamReader($stream)
        $respBody = $reader.ReadToEnd()
        $reader.Close()
      }
    } else {
      $respBody = $_.Exception.Message
    }
  } catch {
    $respBody = $_.Exception.Message
  } finally {
    $sw.Stop()
  }

  $json = $null
  if ($respBody) {
    try { $json = $respBody | ConvertFrom-Json } catch { $json = $null }
  }

  return [PSCustomObject]@{
    StatusCode = $statusCode
    Headers    = $respHeaders
    Body       = $respBody
    Json       = $json
    LatencyMs  = [Math]::Round($sw.Elapsed.TotalMilliseconds, 1)
  }
}

function Test-ErrorResponse {
  param(
    [Parameter(Mandatory = $true)]$Json,
    [string]$ExpectedCode = $null
  )
  if ($null -eq $Json) { return $false }
  if ($Json.schemaVersion -ne "1.0") { return $false }
  if ([string]::IsNullOrWhiteSpace($Json.requestId)) { return $false }
  if ($null -eq $Json.error -or [string]::IsNullOrWhiteSpace($Json.error.code)) { return $false }
  if ($ExpectedCode -and $Json.error.code -ne $ExpectedCode) { return $false }
  return $true
}

function Add-CheckResult {
  param(
    [string]$Name,
    [bool]$Passed,
    [int]$StatusCode,
    [double]$LatencyMs,
    [string]$Detail
  )
  $results.Add([PSCustomObject]@{
    Check     = $Name
    Result    = if ($Passed) { "PASS" } else { "FAIL" }
    Status    = $StatusCode
    LatencyMs = $LatencyMs
    Detail    = $Detail
  })
}

# Recompute next 06:30 and 10:00 IST at least 2h ahead
$istOffset = [TimeSpan]::FromMinutes(330)
$minIst = [DateTimeOffset]::UtcNow.AddHours(2).ToOffset($istOffset)
$depAIst = New-Object DateTimeOffset($minIst.Year, $minIst.Month, $minIst.Day, 6, 30, 0, $istOffset)
if ($depAIst -lt $minIst) {
  $depAIst = $depAIst.AddDays(1)
}
$depBIst = $depAIst.AddMinutes(210) # 10:00 IST same day
$depAUtc = $depAIst.ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
$depBUtc = $depBIst.ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")

$fixturePath = Join-Path $PSScriptRoot "../../../fixtures/analyze.request.json"
$baseReq = Get-Content -Path $fixturePath -Raw | ConvertFrom-Json

# 1. GET /v1/health -> 200
$r1 = Invoke-ApiRequest -Method "GET" -Uri "$base/v1/health"
$p1 = ($r1.StatusCode -eq 200) -and ($null -ne $r1.Json) -and ($r1.Json.status -eq "ok") -and ($r1.Json.schemaVersion -eq "1.0")
Add-CheckResult -Name "1. GET /v1/health" -Passed $p1 -StatusCode $r1.StatusCode -LatencyMs $r1.LatencyMs -Detail "status=$($r1.Json.status)"

# 2. POST /v1/analyze live happy path
$req2 = [PSCustomObject]@{
  schemaVersion = $baseReq.schemaVersion
  originId      = $baseReq.originId
  destinationId = $baseReq.destinationId
  departures    = @($depAUtc, $depBUtc)
  dataMode      = "live"
}
$r2 = Invoke-ApiRequest -Method "POST" -Uri "$base/v1/analyze" -ContentType "application/json" -Body ($req2 | ConvertTo-Json -Depth 5)
$p2 = $false
$d2 = "invalid response"
if ($r2.StatusCode -eq 200 -and $null -ne $r2.Json) {
  $j2 = $r2.Json
  $bandsOk = $true
  $routeLen = [double]$j2.route.totalDistanceM
  foreach ($dep in $j2.departures) {
    $sumM = 0.0
    foreach ($prop in $dep.totals.byBandM.PSObject.Properties) {
      $sumM += [double]$prop.Value
    }
    if ([Math]::Abs($sumM - $routeLen) -gt 1.0) {
      $bandsOk = $false
    }
  }
  $timingOk = ($null -ne $j2.timing) -and ($null -ne $j2.timing.totalMs) -and ($null -ne $j2.timing.engineMs)
  $p2 = ($j2.schemaVersion -eq "1.0") -and ($j2.dataMode -eq "live") -and ($j2.route.segments.Count -gt 0) -and $bandsOk -and $timingOk
  $d2 = "mode=$($j2.dataMode) segs=$($j2.route.segments.Count) distM=$routeLen bandsOk=$bandsOk timingOk=$timingOk"
}
Add-CheckResult -Name "2. POST /v1/analyze (live)" -Passed $p2 -StatusCode $r2.StatusCode -LatencyMs $r2.LatencyMs -Detail $d2

# 3. Departure beyond horizon -> 400 DEPARTURE_OUT_OF_RANGE
$req3 = [PSCustomObject]@{
  schemaVersion = "1.0"
  originId      = $baseReq.originId
  destinationId = $baseReq.destinationId
  departures    = @("2030-01-01T00:30:00Z", "2030-01-01T04:30:00Z")
  dataMode      = "live"
}
$r3 = Invoke-ApiRequest -Method "POST" -Uri "$base/v1/analyze" -ContentType "application/json" -Body ($req3 | ConvertTo-Json -Depth 5)
$p3 = ($r3.StatusCode -eq 400) -and (Test-ErrorResponse -Json $r3.Json -ExpectedCode "DEPARTURE_OUT_OF_RANGE")
Add-CheckResult -Name "3. Departure beyond horizon" -Passed $p3 -StatusCode $r3.StatusCode -LatencyMs $r3.LatencyMs -Detail "code=$($r3.Json.error.code)"

# 4. Malformed JSON -> 400 INVALID_REQUEST
$r4 = Invoke-ApiRequest -Method "POST" -Uri "$base/v1/analyze" -ContentType "application/json" -Body "{not-json"
$p4 = ($r4.StatusCode -eq 400) -and (Test-ErrorResponse -Json $r4.Json -ExpectedCode "INVALID_REQUEST")
Add-CheckResult -Name "4. Malformed JSON" -Passed $p4 -StatusCode $r4.StatusCode -LatencyMs $r4.LatencyMs -Detail "code=$($r4.Json.error.code)"

# 5. Unknown place -> 400 UNKNOWN_PLACE
$req5 = [PSCustomObject]@{
  schemaVersion = "1.0"
  originId      = "unknown-origin"
  destinationId = $baseReq.destinationId
  departures    = @($depAUtc, $depBUtc)
  dataMode      = "live"
}
$r5 = Invoke-ApiRequest -Method "POST" -Uri "$base/v1/analyze" -ContentType "application/json" -Body ($req5 | ConvertTo-Json -Depth 5)
$p5 = ($r5.StatusCode -eq 400) -and (Test-ErrorResponse -Json $r5.Json -ExpectedCode "UNKNOWN_PLACE")
Add-CheckResult -Name "5. Unknown place" -Passed $p5 -StatusCode $r5.StatusCode -LatencyMs $r5.LatencyMs -Detail "code=$($r5.Json.error.code)"

# 6. Same departure twice -> 400
$req6 = [PSCustomObject]@{
  schemaVersion = "1.0"
  originId      = $baseReq.originId
  destinationId = $baseReq.destinationId
  departures    = @($depAUtc, $depAUtc)
  dataMode      = "live"
}
$r6 = Invoke-ApiRequest -Method "POST" -Uri "$base/v1/analyze" -ContentType "application/json" -Body ($req6 | ConvertTo-Json -Depth 5)
$p6 = ($r6.StatusCode -eq 400) -and (Test-ErrorResponse -Json $r6.Json -ExpectedCode "INVALID_REQUEST")
Add-CheckResult -Name "6. Same departure twice" -Passed $p6 -StatusCode $r6.StatusCode -LatencyMs $r6.LatencyMs -Detail "code=$($r6.Json.error.code)"

# 7. Unknown path -> 404 (API Gateway native 404 since /{proxy+} is removed)
$r7 = Invoke-ApiRequest -Method "GET" -Uri "$base/v1/does-not-exist"
$p7 = ($r7.StatusCode -eq 404)
Add-CheckResult -Name "7. Unknown path" -Passed $p7 -StatusCode $r7.StatusCode -LatencyMs $r7.LatencyMs -Detail "status=$($r7.StatusCode)"

# 7b. GET /v1/places?q=Meerut -> 200 with India suggestions
$r7b = Invoke-ApiRequest -Method "GET" -Uri "$base/v1/places?q=Meerut"
$p7b = ($r7b.StatusCode -eq 200) -and ($null -ne $r7b.Json) -and ($r7b.Json.schemaVersion -eq "1.0") -and ($r7b.Json.suggestions.Count -gt 0)
Add-CheckResult -Name "7b. GET /v1/places?q=Meerut" -Passed $p7b -StatusCode $r7b.StatusCode -LatencyMs $r7b.LatencyMs -Detail "count=$($r7b.Json.suggestions.Count)"

# 8. Wrong method -> 404 (API Gateway native 404 since /{proxy+} is removed) or 405 typed
$r8 = Invoke-ApiRequest -Method "POST" -Uri "$base/v1/health" -ContentType "application/json" -Body "{}"
$p8 = ($r8.StatusCode -eq 404) -or (($r8.StatusCode -eq 405) -and (Test-ErrorResponse -Json $r8.Json))
Add-CheckResult -Name "8. Wrong method" -Passed $p8 -StatusCode $r8.StatusCode -LatencyMs $r8.LatencyMs -Detail "status=$($r8.StatusCode)"

# 9a. OPTIONS preflight allowed origin
$r9a = Invoke-ApiRequest -Method "OPTIONS" -Uri "$base/v1/analyze" -Headers @{
  "Origin"                        = "http://localhost:5173"
  "Access-Control-Request-Method" = "POST"
}
$acoAllowed = $r9a.Headers["access-control-allow-origin"]
$p9a = ($r9a.StatusCode -in 200, 204) -and ($acoAllowed -eq "http://localhost:5173")
Add-CheckResult -Name "9a. CORS allowed origin" -Passed $p9a -StatusCode $r9a.StatusCode -LatencyMs $r9a.LatencyMs -Detail "acao=$acoAllowed"

# 9b. OPTIONS preflight disallowed origin
$r9b = Invoke-ApiRequest -Method "OPTIONS" -Uri "$base/v1/analyze" -Headers @{
  "Origin"                        = "https://evil.example"
  "Access-Control-Request-Method" = "POST"
}
$acoEvil = $r9b.Headers["access-control-allow-origin"]
$p9b = [string]::IsNullOrWhiteSpace($acoEvil)
Add-CheckResult -Name "9b. CORS disallowed origin" -Passed $p9b -StatusCode $r9b.StatusCode -LatencyMs $r9b.LatencyMs -Detail "acao=$acoEvil"

# 10. POST /v1/windows -> 200 sweep
$winReq = [PSCustomObject]@{
  schemaVersion = "1.0"
  originId      = $baseReq.originId
  destinationId = $baseReq.destinationId
  startUtc      = $depAUtc
  fromHourIst   = 3
  toHourIst     = 6
  stepMinutes   = 60
}
$r10 = Invoke-ApiRequest -Method "POST" -Uri "$base/v1/windows" -ContentType "application/json" -Body ($winReq | ConvertTo-Json -Depth 5)
$p10 = ($r10.StatusCode -eq 200) -and ($null -ne $r10.Json) -and ($r10.Json.departures.Count -eq 4) -and ($null -ne $r10.Json.recommendation.status)
Add-CheckResult -Name "10. POST /v1/windows (live)" -Passed $p10 -StatusCode $r10.StatusCode -LatencyMs $r10.LatencyMs -Detail "deps=$($r10.Json.departures.Count) status=$($r10.Json.recommendation.status)"

$results | Format-Table -AutoSize

$failed = @($results | Where-Object { $_.Result -eq "FAIL" })
if ($failed.Count -gt 0) {
  exit 1
}
exit 0
