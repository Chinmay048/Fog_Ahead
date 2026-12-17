import type { AnalyzeRequest, AnalyzeResponse } from '@fogahead/contracts'

const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') ?? ''

export async function analyze(request: AnalyzeRequest): Promise<AnalyzeResponse> {
  if (!apiBaseUrl) throw new Error('Live API is not configured. Add VITE_API_BASE_URL or use a sample scenario.')
  const response = await fetch(`${apiBaseUrl}/v1/analyze`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  })
  const payload: unknown = await response.json()
  if (!response.ok) {
    const message = isRecord(payload) && isRecord(payload.error) && typeof payload.error.message === 'string'
      ? payload.error.message
      : `Analysis request failed (${response.status}).`
    throw new Error(message)
  }
  if (!isRecord(payload) || payload.schemaVersion !== '1.0' || !Array.isArray(payload.departures)) {
    throw new Error('The API returned an incomplete or unsupported response.')
  }
  return payload as unknown as AnalyzeResponse
}

export async function loadFixture(name: 'mock' | 'partial'): Promise<AnalyzeResponse> {
  const response = await fetch(`/analyze.${name}.json`)
  if (!response.ok) throw new Error('The sample scenario could not be loaded.')
  const payload: unknown = await response.json()
  if (!isRecord(payload) || payload.schemaVersion !== '1.0' || !Array.isArray(payload.departures)) {
    throw new Error('The sample scenario is incomplete.')
  }
  return payload as unknown as AnalyzeResponse
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}
