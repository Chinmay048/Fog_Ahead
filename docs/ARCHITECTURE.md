# FogAhead Architecture

Source of truth: [infra/template.yaml](file:///e:/Fog_Ahead/infra/template.yaml) (stack `fogahead-api`, region `ap-south-1`).

## 1. Stack diagram

```mermaid
flowchart TD
    User["User (Web / Mobile)"] --> Amplify["AWS Amplify Hosting (fog-ahead.amplify.app)"]
    Amplify -->|"HTTPS (CORS allowlist)"| Api["Amazon API Gateway HTTP API (t87nx3b2o8)"]
    Api -->|"Access logs (JSON, 14d)"| ApiLogs["CloudWatch Log Group (/aws/apigateway/fogahead-api-http-api)"]
    Api -->|"POST /v1/analyze, /v1/windows, /v1/alerts; GET /v1/health, /v1/places"| Analyze["AnalyzeFunction (Lambda, nodejs22.x, Tracing: Active)"]
    EB["EventBridge Schedule (rate(30 minutes))"] --> Checker["AlertCheckerFunction (Lambda, nodejs22.x, Tracing: Active)"]

    Analyze --> Routes["Amazon Location Service Routes v2 (CalculateRoutes)"]
    Analyze --> Places["Amazon Location Service Places v2 (SearchText)"]
    Analyze --> OpenMeteo["Open-Meteo Hourly Visibility API"]
    Analyze --> WxCache["DynamoDB: WeatherCacheTable (TTL: expiresAt)"]
    Analyze --> AlertsTbl["DynamoDB: FogAlertsTable (TTL: expiresAt)"]
    Analyze -->|"Subscribe + FilterPolicy(alertId)"| AlertsTopic["SNS: FogAlertsTopic"]

    Checker -->|"Scan + UpdateItem"| AlertsTbl
    Checker --> Routes
    Checker --> OpenMeteo
    Checker -->|"Publish + MessageAttributes.alertId"| AlertsTopic

    Analyze --> XRay["AWS X-Ray"]
    Checker --> XRay
    Analyze --> FnLogs["CloudWatch Log Group (/aws/lambda/AnalyzeFunction)"]
    Checker --> ChkLogs["CloudWatch Log Group (/aws/lambda/AlertCheckerFunction)"]
    FnLogs --> Alarms["CloudWatch Alarms (5)"]
    ChkLogs --> Alarms
    Api --> Alarms
    Alarms --> OpsTopic["SNS: FogOpsTopic (optional OpsEmail)"]
    Alarms --> Dash["CloudWatch Dashboard (FogAhead)"]
```

## 2. AWS services

| AWS service | What it does in FogAhead | Why it fits |
|---|---|---|
| **AWS Amplify Hosting** | Builds and serves the React/Vite frontend (`apps/web`). | Zero-ops static hosting with HTTPS and branch deploys. |
| **Amazon API Gateway (HTTP API)** | Exposes explicit routes with CORS, 10 rps / 20 burst throttling, and JSON access logs. | Lower latency and cost than REST API with native throttling. |
| **AWS Lambda (`AnalyzeFunction`)** | Runs routing, weather fetch, exposure engine, places search, and alert signup (`nodejs22.x`, 512 MB). | Single serverless backend with no idle compute. |
| **AWS Lambda (`AlertCheckerFunction`)** | Evaluates pending fog alerts on a 30-minute schedule (`nodejs22.x`, 512 MB). | Event-driven periodic check with pay-per-invocation billing. |
| **Amazon Location Routes v2** | Calculates live road geometry and duration (`geo-routes:CalculateRoutes`). | Managed routing in `ap-south-1` with no API keys in the browser. |
| **Amazon Location Places v2** | Autocompletes India-bounded custom origin/destination queries (`geo-places:SearchText`). | Scoped IAM access without third-party browser keys. |
| **Amazon DynamoDB (`WeatherCacheTable`)** | Caches Open-Meteo weather payloads (30-min bucket, 6-h stale fallback, `expiresAt` TTL). | Sub-millisecond key-value lookup on `PAY_PER_REQUEST` with automatic TTL cleanup. |
| **Amazon DynamoDB (`FogAlertsTable`)** | Stores pending fog alerts (`alertId` PK, 7-day `expiresAt` TTL, duplicate check). | Atomic conditional writes prevent duplicate pending alerts without extra infra. |
| **Amazon SNS (`FogAlertsTopic`)** | Delivers per-alert email notifications filtered by `alertId` message attribute. | Built-in confirmation flow and attribute filtering keep subscribers isolated. |
| **Amazon SNS (`FogOpsTopic`)** | Receives CloudWatch alarm notifications with optional `OpsEmail` subscription. | Lightweight ops alerting with no external SaaS. |
| **Amazon EventBridge** | Triggers `AlertCheckerFunction` every 30 minutes (`rate(30 minutes)`). | Managed cron schedule with zero always-on workers. |
| **Amazon CloudWatch** | Stores 14-day Lambda/API access logs, 5 alarms, and the `FogAhead` dashboard. | Unified observability for invocations, latency, errors, and DynamoDB capacity. |
| **AWS X-Ray** | Active tracing (`Tracing: Active`) on both Lambda functions. | End-to-end latency breakdown across routing, weather, and DynamoDB. |

## 3. Request flows

- **`POST /v1/analyze`**: API Gateway -> `AnalyzeFunction` -> validates request -> `ResolveRoute` (Location Routes v2) -> `planSamples` -> DynamoDB `WeatherCacheTable` (30-min hit / Open-Meteo miss / 6-h stale fallback) -> pure `evaluate` engine -> JSON response (`schemaVersion: "1.0"`).
- **`POST /v1/windows`**: API Gateway -> `AnalyzeFunction` -> resolves route & cached/fresh weather once -> sweeps departure times across the requested IST window -> returns per-departure summaries + recommendation.
- **`GET /v1/places?q=...`**: API Gateway -> `AnalyzeFunction` -> validates query -> Amazon Location Places v2 -> returns India-bounded `PlaceSuggestion[]`.
- **`POST /v1/alerts`**: API Gateway -> `AnalyzeFunction` -> validates email, corridor/points, future departure (<= 48 h) -> deterministic `alertId` -> conditional `PutItem` into `FogAlertsTable` (7-day TTL; duplicate returns typed `400`) -> `sns:Subscribe` with `FilterPolicy: {"alertId":["<id>"]}`.

## 4. Security

- **Least-privilege IAM**:
  - `AnalyzeFunction`: `dynamodb:GetItem`/`PutItem` scoped to `WeatherCacheTable.Arn`; `dynamodb:PutItem` scoped to `FogAlertsTable.Arn`; `sns:Subscribe` scoped to `FogAlertsTopic`; `geo-places:SearchText` scoped to `arn:aws:geo-places:${AWS::Region}::provider/default`.
  - `AlertCheckerFunction`: `dynamodb:Scan`/`UpdateItem` scoped to `FogAlertsTable.Arn`; `sns:Publish` scoped to `FogAlertsTopic`; `geo-routes:CalculateRoutes` scoped to `arn:aws:geo-routes:${AWS::Region}::provider/default`.
- **CORS allowlist**: `AllowedOrigins` defaults to `https://fog-ahead.amplify.app,http://localhost:5173`.
- **Throttling**: HTTP API default stage set to `10` rps / `20` burst.
- **No secrets in repo or browser**: all AWS calls run inside Lambda via execution roles; `VITE_API_BASE_URL` is public.
- **Alert privacy**: each SNS email subscription carries a `FilterPolicy` scoped to its own `alertId` (`FilterPolicyScope: "MessageAttributes"`), and DynamoDB rows expire automatically after 7 days.

## 5. Reliability

- **Timeouts**: Lambda timeout `25s`, frontend `fetchJson` abort timeout `20s` (`8s` for `/v1/places`).
- **Weather cache with stale fallback**: 30-min bucket hit (`cache: "hit"`), fresh Open-Meteo fetch on miss (`cache: "miss"`), and up to 6-h stale fallback (`cache: "stale"`) if Open-Meteo fails.
- **Typed errors**: every API error returns `{ schemaVersion, requestId, error: { code, message, retryable } }`.

## 6. Cost notes (measured only)

- Reported MTD spend in `ap-south-1` (`docs/STATUS.md`): **$0.13 MTD** during hackathon testing.
- All DynamoDB tables use `PAY_PER_REQUEST` with automatic TTL expiration (`expiresAt`).

## 7. Limitations & next steps

- Open-Meteo is forecast model output (~5.9 km grid), not observed road visibility; unknown data stays `unknown`.
- `AnalyzeFunction` IAM still has `Resource: "*"` on `geo-routes:CalculateRoutes` (tighten to `provider/default` in the next deploy).
- `geo-places` IAM policy (`SearchText`) and deployed bundle (`Suggest`) must stay aligned on redeploy.
- No WAF or reserved concurrency (intentional for hackathon cost control).
