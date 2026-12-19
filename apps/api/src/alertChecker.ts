import { DynamoDBClient, ScanCommand, UpdateItemCommand } from "@aws-sdk/client-dynamodb";
import { PublishCommand, SNSClient } from "@aws-sdk/client-sns";
import type { Place } from "@fogahead/contracts";
import { DEFAULT_ENGINE_CONFIG, evaluate, planSamples } from "@fogahead/engine";
import { resolveRoute } from "./routing/index.js";
import type { ResolveRouteDeps } from "./routing/index.js";
import type { RoutingResult } from "./routing/types.js";
import { fetchOpenMeteoForecast } from "./weather/openMeteo.js";
import type { DynamoDbLike, SnsLike } from "./alerts.js";

export interface StoredAlert {
  alertId: string;
  email: string;
  origin: Place;
  destination: Place;
  departureIso: string;
  departureMs: number;
  thresholdKm: number;
  notified: boolean;
}

export interface AlertCheckerDeps {
  ddb?: DynamoDbLike;
  sns?: SnsLike;
  tableName?: string;
  topicArn?: string;
  nowMs?: () => number;
  nowUtc?: () => string;
  resolveRouteFn?: (
    origin: Place,
    destination: Place,
    deps?: ResolveRouteDeps
  ) => Promise<RoutingResult>;
  fetchWeatherFn?: typeof fetchOpenMeteoForecast;
  logFn?: (line: string) => void;
}

export interface AlertCheckerSummary {
  scanned: number;
  triggered: number;
  skipped: number;
  errors: number;
}

function parseAlertItem(item: Record<string, { S?: string; N?: string; BOOL?: boolean }>): StoredAlert | null {
  try {
    const alertId = item.alertId?.S;
    const email = item.email?.S;
    const originStr = item.origin?.S;
    const destStr = item.destination?.S;
    const departureIso = item.departureIso?.S;
    const departureMs = item.departureMs?.N ? Number(item.departureMs.N) : NaN;
    const thresholdKm = item.thresholdKm?.N ? Number(item.thresholdKm.N) : 20;
    const notified = item.notified?.BOOL === true;
    if (!alertId || !email || !originStr || !destStr || !departureIso || !Number.isFinite(departureMs)) {
      return null;
    }
    return {
      alertId,
      email,
      origin: JSON.parse(originStr) as Place,
      destination: JSON.parse(destStr) as Place,
      departureIso,
      departureMs,
      thresholdKm: Number.isFinite(thresholdKm) && thresholdKm > 0 ? thresholdKm : 20,
      notified,
    };
  } catch {
    return null;
  }
}

export async function runAlertChecker(deps: AlertCheckerDeps = {}): Promise<AlertCheckerSummary> {
  const tableName = deps.tableName ?? process.env.FOG_ALERTS_TABLE?.trim();
  const topicArn = deps.topicArn ?? process.env.FOG_ALERTS_TOPIC_ARN?.trim();
  if (!tableName || !topicArn) {
    throw new Error("FOG_ALERTS_TABLE and FOG_ALERTS_TOPIC_ARN must be configured.");
  }

  const ddb = deps.ddb ?? new DynamoDBClient({});
  const sns = deps.sns ?? new SNSClient({});
  const nowMs = (deps.nowMs ?? (() => Date.now()))();
  const nowUtc = (deps.nowUtc ?? (() => new Date(nowMs).toISOString().replace(".000Z", "Z")))();
  const resolveRouteFn = deps.resolveRouteFn ?? resolveRoute;
  const fetchWeatherFn = deps.fetchWeatherFn ?? fetchOpenMeteoForecast;
  const logFn = deps.logFn ?? ((line: string) => console.log(line));

  const scanRes = (await ddb.send(
    new ScanCommand({
      TableName: tableName,
      FilterExpression: "notified = :f AND departureMs > :now",
      ExpressionAttributeValues: {
        ":f": { BOOL: false },
        ":now": { N: String(nowMs) },
      },
    })
  )) as { Items?: Record<string, { S?: string; N?: string; BOOL?: boolean }>[] };

  const items = scanRes.Items ?? [];
  const summary: AlertCheckerSummary = {
    scanned: items.length,
    triggered: 0,
    skipped: 0,
    errors: 0,
  };

  for (const raw of items) {
    const alert = parseAlertItem(raw);
    if (!alert || alert.notified) {
      summary.skipped += 1;
      continue;
    }

    try {
      const routeRes = await resolveRouteFn(alert.origin, alert.destination, { nowUtc });
      if (!routeRes.ok) {
        summary.errors += 1;
        continue;
      }

      const cfg = DEFAULT_ENGINE_CONFIG;
      const plan = planSamples(routeRes.route, cfg);
      const weatherRes = await fetchWeatherFn({ segments: plan.segments, nowUtc });
      if (!weatherRes.ok) {
        summary.errors += 1;
        continue;
      }

      // Compare departure against itself (engine expects two distinct departures)
      const companionIso = new Date(alert.departureMs + 3600 * 1000)
        .toISOString()
        .replace(".000Z", "Z");
      const evaluated = evaluate({
        route: routeRes.route,
        plan,
        departures: [alert.departureIso, companionIso],
        forecast: weatherRes.table,
        nowUtc,
        cfg,
      });
      const lowerVisM = evaluated.departures[0].totals.lowerVisibilityM;
      const lowerVisKm = lowerVisM / 1000;

      if (lowerVisKm < alert.thresholdKm) {
        summary.skipped += 1;
        continue;
      }

      const message = [
        `FogAhead Forecast Alert`,
        `Corridor: ${alert.origin.name} to ${alert.destination.name}`,
        `Planned departure: ${alert.departureIso}`,
        `Forecast visibility below 1,000 m: ${lowerVisKm.toFixed(1)} km (alert threshold: ${alert.thresholdKm} km)`,
        ``,
        `Notice: This is a model-based visibility estimate, not observed road visibility and not a safety guarantee. Always verify local conditions before traveling.`,
      ].join("\n");

      await sns.send(
        new PublishCommand({
          TopicArn: topicArn,
          Subject: `FogAhead alert: ${lowerVisKm.toFixed(0)} km forecast <1 km visibility`,
          Message: message,
          MessageAttributes: {
            alertId: {
              DataType: "String",
              StringValue: alert.alertId,
            },
          },
        })
      );

      await ddb.send(
        new UpdateItemCommand({
          TableName: tableName,
          Key: { alertId: { S: alert.alertId } },
          UpdateExpression: "SET notified = :t, notifiedAt = :at",
          ExpressionAttributeValues: {
            ":t": { BOOL: true },
            ":at": { S: nowUtc },
          },
        })
      );

      summary.triggered += 1;
    } catch (err) {
      summary.errors += 1;
      logFn(
        JSON.stringify({
          event: "alert_checker_error",
          alertId: alert.alertId,
          error: err instanceof Error ? err.message : "unknown",
        })
      );
    }
  }

  logFn(JSON.stringify({ event: "alert_checker_done", ...summary }));
  return summary;
}

export const handler = async (): Promise<AlertCheckerSummary> => {
  return runAlertChecker();
};
