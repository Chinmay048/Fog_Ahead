# AWS Proof Checklist (Demo Video)

Stack: `fogahead-api` | Region: `ap-south-1` | Account ID: `<REDACTED>`

Use this checklist when recording the AWS console walkthrough. All resource names below come from `aws cloudformation describe-stack-resources --stack-name fogahead-api --profile fogahead --region ap-south-1`.

- [ ] **CloudFormation Stack (`fogahead-api`)** — Show `UPDATE_COMPLETE` status and outputs (`ApiUrl`, `DashboardUrl`, table names, topic ARNs).
- [ ] **API Gateway HTTP API (`t87nx3b2o8`)** — Show explicit routes (`POST /v1/analyze`, `/v1/windows`, `/v1/alerts`, `GET /v1/health`, `/v1/places`), CORS allowlist, throttling (`10` rps / `20` burst), and `$default` stage access logs.
- [ ] **API Access Log Group (`/aws/apigateway/fogahead-api-http-api`)** — Show structured JSON access log lines (`requestId`, `ip`, `method`, `path`, `status`, `latency`, `integrationError`).
- [ ] **Lambda (`fogahead-api-AnalyzeFunction-JF7GAOr3Vdfk`)** — Show `nodejs22.x`, `Tracing: Active`, env vars (`WEATHER_CACHE_TABLE`, `FOG_ALERTS_TABLE`, `FOG_ALERTS_TOPIC_ARN`), and X-Ray traces.
- [ ] **Lambda (`fogahead-api-AlertCheckerFunction-xVteuINvKTEf`)** — Show `nodejs22.x`, `Tracing: Active`, and EventBridge trigger.
- [ ] **EventBridge Rule (`fogahead-api-AlertCheckerFunctionCheckAlertsSchedul-wNlfdZywJY6N`)** — Show `rate(30 minutes)` schedule targeting `AlertCheckerFunction`.
- [ ] **DynamoDB (`fogahead-api-WeatherCacheTable-TS5PST8HVXZI`)** — Show `PAY_PER_REQUEST`, PK `pk`, TTL `expiresAt` enabled, and cached items.
- [ ] **DynamoDB (`fogahead-api-FogAlertsTable-CTUOPJWNXJO9`)** — Show `PAY_PER_REQUEST`, PK `alertId`, TTL `expiresAt` enabled.
- [ ] **SNS (`FogAlertsTopic`)** — `arn:aws:sns:ap-south-1:<REDACTED>:fogahead-api-FogAlertsTopic-0veYiFGR9RKx` — show subscription `FilterPolicy` scoped to `alertId`.
- [ ] **SNS (`FogOpsTopic`)** — `arn:aws:sns:ap-south-1:<REDACTED>:fogahead-api-FogOpsTopic-eSfOp2hZZsdp` — show ops alarm target.
- [ ] **CloudWatch Dashboard (`FogAhead`)** — Show Lambda invocations/errors/p95 duration, HTTP API 4xx/5xx/latency, and DynamoDB consumed read/write capacity.
- [ ] **CloudWatch Alarms (5)** —
  - `fogahead-api-AnalyzeFunctionErrorsAlarm-JaQQJ8Qp5epG`
  - `fogahead-api-HttpApi5xxAlarm-b3l5DHKUyBLp`
  - `fogahead-api-AnalyzeFunctionThrottlesAlarm-EAyLKyzEBKx8`
  - `fogahead-api-AnalyzeFunctionDurationP95Alarm-51KMGHjKa1hY`
  - `fogahead-api-AlertCheckerFunctionErrorsAlarm-NvbBtPtHbxYi`
- [ ] **Lambda Log Groups** —
  - `/aws/lambda/fogahead-api-AnalyzeFunction-JF7GAOr3Vdfk` (show `cache:"miss"` -> `cache:"hit"` lines)
  - `/aws/lambda/fogahead-api-AlertCheckerFunction-xVteuINvKTEf`
- [ ] **Amplify Hosting (`https://fog-ahead.amplify.app`)** — Show live production deployment.
