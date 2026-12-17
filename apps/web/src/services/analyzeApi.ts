import type { AnalyzeRequest, AnalyzeResponse } from '@fogahead/contracts'

const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') ?? ''
const REQUEST_TIMEOUT_MS = 20_000

async function fetchJson(url: string, init?: RequestInit, timeoutMs = REQUEST_TIMEOUT_MS): Promise<{ response: Response; payload: unknown }> {
  const controller = new AbortController()
  const timeout = globalThis.setTimeout(() => controller.abort(), timeoutMs)
  let response: Response
  try {
    response = await fetch(url, { ...init, signal: controller.signal })
  } catch (error) {
    if (controller.signal.aborted) throw new Error('The request timed out. Please try again.', { cause: error })
    throw new Error('Unable to reach the service. Check your connection and try again.', { cause: error })
  } finally {
    globalThis.clearTimeout(timeout)
  }
  const text = await response.text()
  let payload: unknown = null
  if (text.trim()) {
    try { payload = JSON.parse(text) } catch {
      payload = null
    }
  }
  return { response, payload }
}

export async function analyze(request: AnalyzeRequest): Promise<AnalyzeResponse> {
  if (!apiBaseUrl) throw new Error('Live API is not configured. Add VITE_API_BASE_URL or use a sample scenario.')
  const { response, payload } = await fetchJson(`${apiBaseUrl}/v1/analyze`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  })
  if (!response.ok) {
    if (isRecord(payload) && isRecord(payload.error) && typeof payload.error.message === 'string') {
      throw new Error(payload.error.message)
    }
    throw new Error(`The service could not complete the request (${response.status}).`)
  }
  if (!isAnalyzeResponse(payload)) {
    throw new Error('The API returned an incomplete or unsupported response.')
  }
  return payload
}

export async function loadFixture(name: 'mock' | 'partial'): Promise<AnalyzeResponse> {
  const { response, payload } = await fetchJson(`/analyze.${name}.json`)
  if (!response.ok) throw new Error(`The sample scenario could not be loaded (${response.status}).`)
  if (payload === null) throw new Error('The sample scenario contains invalid or empty data.')
  if (!isAnalyzeResponse(payload)) {
    throw new Error('The sample scenario is incomplete.')
  }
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
      !Array.isArray(value.route.segments) ||
      !value.route.segments.every((segment) => isRecord(segment) && typeof segment.id === 'string' &&
        isRecord(segment.geometry) && Array.isArray(segment.geometry.coordinates))) return false
  if (typeof value.forecast.provider !== 'string' || typeof value.forecast.mode !== 'string' ||
      typeof value.forecast.fetchedAtUtc !== 'string' || typeof value.forecast.attribution !== 'string') return false
  if (!value.departures.every((departure) => isRecord(departure) && typeof departure.departureUtc === 'string' &&
      typeof departure.arrivalUtc === 'string' && isRecord(departure.totals) &&
      Array.isArray(departure.assessments) &&
      departure.assessments.every((assessment) => isRecord(assessment) && typeof assessment.segmentId === 'string'))) return false
  if (!isRecord(value.origin) || !isRecord(value.destination) ||
      !Array.isArray(value.origin.position) || !Array.isArray(value.destination.position)) return false
  return value.warnings.every((warning) => isRecord(warning) && typeof warning.code === 'string' && typeof warning.message === 'string') &&
    value.limitations.every((limitation) => typeof limitation === 'string')
}
