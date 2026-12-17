import type { IsoUtc, Warning } from "@fogahead/contracts";
import type { NormalizedRoute } from "@fogahead/engine";

export class RoutingAdapterError extends Error {
  readonly code: "ROUTING_UNAVAILABLE" | "UPSTREAM_TIMEOUT";
  readonly retryable: boolean;

  constructor(
    code: "ROUTING_UNAVAILABLE" | "UPSTREAM_TIMEOUT",
    message: string,
    retryable = true
  ) {
    super(message);
    this.name = "RoutingAdapterError";
    this.code = code;
    this.retryable = retryable;
  }
}

export interface RoutingSuccess {
  ok: true;
  route: NormalizedRoute;
  sourceLabel: string;
  attribution: string;
  calculatedAtUtc: IsoUtc | null;
  warnings: Warning[];
  raw?: unknown;
}

export interface RoutingFailure {
  ok: false;
  code: "ROUTING_UNAVAILABLE" | "UPSTREAM_TIMEOUT";
  message: string;
  retryable: boolean;
  details?: Record<string, unknown>;
}

export type RoutingResult = RoutingSuccess | RoutingFailure;

export function isAbortOrTimeoutError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return (
    err.name === "AbortError" ||
    err.name === "TimeoutError" ||
    err.message.toLowerCase().includes("timeout") ||
    err.message.toLowerCase().includes("aborted")
  );
}
