import type { AnalyzeRequest, AnalyzeResponse } from '@fogahead/contracts'

const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') ?? ''
const REQUEST_TIMEOUT_MS = 30_000

export async function analyze(request: AnalyzeRequest): Promise<AnalyzeResponse> {
  if (!apiBaseUrl) throw new Error('Live API is not configured. Add VITE_API_BASE_URL or use a sample scenario.')

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)

  let response: Response
  try {
    response = await fetch(`${apiBaseUrl}/v1/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      signal: controller.signal,
    })
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Request timed out after 30 seconds. Please try again.', { cause: err })
    }
    throw new Error('Could not reach the analysis service. Check your network connection and try again.', { cause: err })
  } finally {
    clearTimeout(timer)
  }

  const rawText = await response.text()
  let payload: unknown = null
  if (rawText) {
    try {
      payload = JSON.parse(rawText)
    } catch {
      payload = null
    }
  }

  if (!response.ok) {
    if (isRecord(payload) && isRecord(payload.error) && typeof payload.error.message === 'string') {
      const code = typeof payload.error.code === 'string' ? payload.error.code : `HTTP_${response.status}`
      const requestId = typeof payload.requestId === 'string' && payload.requestId ? payload.requestId : ''
      const suffix = requestId ? `${code}, requestId: ${requestId}` : code
      throw new Error(`${payload.error.message} (${suffix})`)
    }
    throw new Error(`Analysis request failed with HTTP ${response.status} (non-JSON response).`)
  }

  if (!isRecord(payload) || payload.schemaVersion !== '1.0' || !Array.isArray(payload.departures)) {
    throw new Error('The API returned an incomplete or unsupported response.')
  }
  return payload as unknown as AnalyzeResponse
}

export async function loadFixture(name: 'mock' | 'partial'): Promise<AnalyzeResponse> {
  const response = await fetch(`/analyze.${name}.json`)
  if (!response.ok) throw new Error('The sample scenario could not be loaded.')
  const rawText = await response.text()
  let payload: unknown
  try {
    payload = JSON.parse(rawText)
  } catch (err) {
    throw new Error('The sample scenario is not valid JSON.', { cause: err })
  }
  if (!isRecord(payload) || payload.schemaVersion !== '1.0' || !Array.isArray(payload.departures)) {
    throw new Error('The sample scenario is incomplete.')
  }
  return payload as unknown as AnalyzeResponse
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}
