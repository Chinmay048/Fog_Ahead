import type {
  AnalyzeRequest,
  AnalyzeResponse,
  PlaceSuggestion,
  PlacesResponse,
  WindowsRequest,
  WindowsResponse,
} from '@fogahead/contracts'

const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') ?? ''
const REQUEST_TIMEOUT_MS = 20_000

export type ApiErrorCode = 'timeout' | 'network' | 'not_configured' | 'server' | 'invalid_response'

export class ApiRequestError extends Error {
  readonly code: ApiErrorCode
  readonly detail?: string
  readonly status?: number
  constructor(code: ApiErrorCode, detail?: string, status?: number) {
    super(detail || code)
    this.code = code
    this.detail = detail
    this.status = status
  }
}

async function fetchJson(url: string, init?: RequestInit, timeoutMs = REQUEST_TIMEOUT_MS): Promise<unknown> {
  const controller = new AbortController()
  const timeout = globalThis.setTimeout(() => controller.abort(), timeoutMs)
  try {
    let response: Response
    try {
      response = await fetch(url, { ...init, signal: controller.signal })
    } catch (error) {
      if (controller.signal.aborted) throw new ApiRequestError('timeout')
      throw new ApiRequestError(error instanceof Error ? 'network' : 'network')
    }
    const text = await response.text()
    if (!response.ok) {
      if (response.status === 400 && text.trim()) {
        try {
          const errJson = JSON.parse(text) as { error?: { message?: unknown } }
          if (typeof errJson?.error?.message === 'string' && errJson.error.message.trim().length > 0) {
            throw new ApiRequestError('server', errJson.error.message.trim(), response.status)
          }
        } catch (parseErr) {
          if (parseErr instanceof ApiRequestError) throw parseErr
        }
      }
      throw new ApiRequestError('server', undefined, response.status)
    }
    if (!text.trim()) throw new ApiRequestError('invalid_response')
    try { return JSON.parse(text) as unknown } catch { throw new ApiRequestError('invalid_response') }
  } finally {
    globalThis.clearTimeout(timeout)
  }
}

export async function analyze(request: AnalyzeRequest): Promise<AnalyzeResponse> {
  if (!apiBaseUrl) {
    if (import.meta.env.DEV) console.warn('[FogAhead] Forecast API base URL is not configured.')
    throw new ApiRequestError('not_configured')
  }
  const payload = await fetchJson(`${apiBaseUrl}/v1/analyze`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  })
  if (!isAnalyzeResponse(payload)) throw new ApiRequestError('invalid_response')
  return payload
}

export async function fetchWindows(request: WindowsRequest): Promise<WindowsResponse> {
  if (!apiBaseUrl) {
    throw new ApiRequestError('not_configured')
  }
  const payload = await fetchJson(`${apiBaseUrl}/v1/windows`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  })
  if (!isWindowsResponse(payload)) throw new ApiRequestError('invalid_response')
  return payload
}

export async function searchPlaces(query: string): Promise<PlaceSuggestion[]> {
  if (!apiBaseUrl) return []
  const payload = await fetchJson(`${apiBaseUrl}/v1/places?q=${encodeURIComponent(query)}`, undefined, 8_000)
  if (!isPlacesResponse(payload)) return []
  return payload.suggestions
}

export async function loadFixture(name: 'mock' | 'partial'): Promise<AnalyzeResponse> {
  const payload = await fetchJson(`/analyze.${name}.json`)
  if (!isAnalyzeResponse(payload)) throw new ApiRequestError('invalid_response')
  return payload
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isAnalyzeResponse(value: unknown): value is AnalyzeResponse {
  if (!isRecord(value) || value.schemaVersion !== '1.0' ||
      !Array.isArray(value.departures) || value.departures.length !== 2 ||
      !Array.isArray(value.warnings) || !Array.isArray(value.limitations) ||
      !isRecord(value.route) || !isRecord(value.forecast) || !isRecord(value.comparison)) return false
  if (typeof value.route.sourceLabel !== 'string' || typeof value.route.source !== 'string' ||
      typeof value.route.etaMethod !== 'string' || typeof value.route.attribution !== 'string' ||
      !isRecord(value.route.geometry) || !Array.isArray(value.route.geometry.coordinates) ||
      !Array.isArray(value.route.segments)) return false
  if (typeof value.forecast.provider !== 'string' || typeof value.forecast.mode !== 'string' ||
      typeof value.forecast.fetchedAtUtc !== 'string' || typeof value.forecast.attribution !== 'string') return false
  if (!value.departures.every((departure) => isRecord(departure) && typeof departure.departureUtc === 'string' &&
      typeof departure.arrivalUtc === 'string' && isRecord(departure.totals) && Array.isArray(departure.assessments))) return false
  if (!isRecord(value.origin) || !isRecord(value.destination) ||
      !Array.isArray(value.origin.position) || !Array.isArray(value.destination.position)) return false
  return value.warnings.every((warning) => isRecord(warning) && typeof warning.code === 'string' && typeof warning.message === 'string') &&
    value.limitations.every((limitation) => typeof limitation === 'string')
}

function isWindowsResponse(value: unknown): value is WindowsResponse {
  if (!isRecord(value) || value.schemaVersion !== '1.0' ||
      !Array.isArray(value.departures) || !isRecord(value.recommendation) ||
      !Array.isArray(value.warnings) || !Array.isArray(value.limitations)) return false
  return typeof value.recommendation.status === 'string' &&
    typeof value.recommendation.reason === 'string' &&
    value.departures.every((d) => isRecord(d) && typeof d.departureUtc === 'string' &&
      typeof d.reducedVisibilityM === 'number' && typeof d.lowerVisibilityM === 'number')
}

function isPlacesResponse(value: unknown): value is PlacesResponse {
  if (!isRecord(value) || value.schemaVersion !== '1.0' || !Array.isArray(value.suggestions)) return false
  return value.suggestions.every((s) => isRecord(s) && typeof s.placeId === 'string' &&
    typeof s.label === 'string' && typeof s.lat === 'number' && typeof s.lon === 'number')
}
