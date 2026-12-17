import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AnalyzeRequest } from '@fogahead/contracts'

const request: AnalyzeRequest = {
  schemaVersion: '1.0',
  originId: 'delhi-kashmere-gate',
  destinationId: 'agra-fort',
  departures: ['2026-12-18T00:30:00Z', '2026-12-18T04:30:00Z'],
}

async function loadApi() {
  vi.resetModules()
  vi.stubEnv('VITE_API_BASE_URL', 'https://api.example.test')
  return import('./analyzeApi')
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('analyzeApi', () => {
  it('returns a valid successful API response', async () => {
    const fixture = readFileSync(new URL('../../../../fixtures/analyze.mock.json', import.meta.url), 'utf8')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(fixture, { status: 200, headers: { 'Content-Type': 'application/json' } })))
    const { analyze } = await loadApi()

    await expect(analyze(request)).resolves.toMatchObject({ schemaVersion: '1.0', requestId: 'req-fixture-mock-001' })
  })

  it('handles network failures', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('socket closed')))
    const { analyze } = await loadApi()
    await expect(analyze(request)).rejects.toThrow('Unable to reach the service')
  })

  it('handles request timeout', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn((_url, init?: RequestInit) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
    })))
    const { analyze } = await loadApi()
    const pending = analyze(request)
    const rejection = expect(pending).rejects.toThrow('timed out')
    await vi.advanceTimersByTimeAsync(20_000)
    await rejection
  })

  it.each([400, 500])('handles HTTP %i responses', async (status) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('gateway unavailable', { status })))
    const { analyze } = await loadApi()
    await expect(analyze(request)).rejects.toThrow(`could not complete the request (${status})`)
  })

  it('handles invalid JSON', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{not-json', { status: 200 })))
    const { analyze } = await loadApi()
    await expect(analyze(request)).rejects.toThrow('incomplete or unsupported')
  })

  it('handles empty success responses', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 200 })))
    const { analyze } = await loadApi()
    await expect(analyze(request)).rejects.toThrow('incomplete or unsupported')
  })

  it('handles malformed success payloads', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ schemaVersion: '1.0', departures: [] }), { status: 200 })))
    const { analyze } = await loadApi()
    await expect(analyze(request)).rejects.toThrow('incomplete or unsupported')
  })

  it('preserves structured API error messages', async () => {
    const error = { schemaVersion: '1.0', requestId: 'req-1', error: { code: 'DEPARTURE_OUT_OF_RANGE', message: 'Departures are outside the supported window.', retryable: false } }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(error), { status: 400 })))
    const { analyze } = await loadApi()
    await expect(analyze(request)).rejects.toThrow('Departures are outside the supported window.')
  })
})
