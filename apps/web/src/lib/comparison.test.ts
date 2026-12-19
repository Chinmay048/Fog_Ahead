import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { AnalyzeResponse } from '@fogahead/contracts'
import { shouldSuppressComparison, summarizeVisibilityContrast } from './comparison'

const fixture = (name: 'mock' | 'partial') => JSON.parse(
  readFileSync(new URL(`../../../../fixtures/analyze.${name}.json`, import.meta.url), 'utf8'),
) as AnalyzeResponse

describe('fixture comparison coverage', () => {
  it('allows the complete forecast comparison', () => {
    const response = fixture('mock')
    expect(response.comparison.verdict).toBe('B_lower_forecast_exposure')
    expect(shouldSuppressComparison(response)).toBe(false)
  })

  it('suppresses only when comparison.verdict is suppressed_insufficient_coverage', () => {
    const partial = fixture('partial')
    expect(partial.comparison.verdict).toBe('suppressed_insufficient_coverage')
    expect(shouldSuppressComparison(partial)).toBe(true)

    const lowCoverageNotSuppressed: AnalyzeResponse = {
      ...partial,
      comparison: { ...partial.comparison, verdict: 'no_material_difference' },
    }
    expect(shouldSuppressComparison(lowCoverageNotSuppressed)).toBe(false)
  })
})

function makeContrastFixture(
  depA: { utc: string; below1KmM?: number; m1000_5000: number; totalM: number },
  depB: { utc: string; below1KmM?: number; m1000_5000: number; totalM: number },
): AnalyzeResponse {
  const base = fixture('mock')
  const makeDep = (
    template: AnalyzeResponse['departures'][number],
    cfg: { utc: string; below1KmM?: number; m1000_5000: number; totalM: number },
  ) => {
    const below1KmM = cfg.below1KmM ?? 0
    const ge5000 = Math.max(0, cfg.totalM - below1KmM - cfg.m1000_5000)
    return {
      ...template,
      departureUtc: cfg.utc,
      totals: {
        ...template.totals,
        totalM: cfg.totalM,
        lowerVisibilityM: below1KmM,
        byBandM: {
          lt200: below1KmM,
          m200_500: 0,
          m500_1000: 0,
          m1000_5000: cfg.m1000_5000,
          ge5000,
          unknown: 0,
        },
      },
    }
  }
  return {
    ...base,
    departures: [
      makeDep(base.departures[0], depA),
      makeDep(base.departures[1], depB),
    ],
  }
}

describe('summarizeVisibilityContrast', () => {
  it('computes 164.4 vs 0 km contrast and headline', () => {
    const response = makeContrastFixture(
      { utc: '2026-12-18T01:00:00Z', below1KmM: 0, m1000_5000: 164400, totalM: 213500 },
      { utc: '2026-12-18T04:30:00Z', below1KmM: 0, m1000_5000: 0, totalM: 213500 },
    )
    const en = summarizeVisibilityContrast(response, 'en')
    expect(en.departures).toEqual([
      { below1Km: 0, at1To5Km: 164.4, at1To5Pct: 77 },
      { below1Km: 0, at1To5Km: 0, at1To5Pct: 0 },
    ])
    expect(en.headline).toBe(
      'Leaving at 06:30: 164 km (77%) of the route is forecast at reduced visibility (1 to 5 km). Leaving at 10:00: 0 km.',
    )

    const hi = summarizeVisibilityContrast(response, 'hi')
    expect(hi.headline).toContain('06:30')
    expect(hi.headline).toContain('164 किमी (77%)')
    expect(hi.headline).toContain('10:00: 0 किमी')
  })

  it('handles equal non-zero and equal zero values', () => {
    const equalNonZero = makeContrastFixture(
      { utc: '2026-12-18T01:00:00Z', below1KmM: 10000, m1000_5000: 50000, totalM: 200000 },
      { utc: '2026-12-18T04:30:00Z', below1KmM: 10000, m1000_5000: 50000, totalM: 200000 },
    )
    const resNonZero = summarizeVisibilityContrast(equalNonZero, 'en')
    expect(resNonZero.departures).toEqual([
      { below1Km: 10, at1To5Km: 50, at1To5Pct: 25 },
      { below1Km: 10, at1To5Km: 50, at1To5Pct: 25 },
    ])
    expect(resNonZero.headline).toBe(
      'Both departures (06:30 and 10:00) have 50 km (25%) of the route forecast at reduced visibility (1 to 5 km).',
    )

    const equalZero = makeContrastFixture(
      { utc: '2026-12-18T01:00:00Z', below1KmM: 0, m1000_5000: 0, totalM: 200000 },
      { utc: '2026-12-18T04:30:00Z', below1KmM: 0, m1000_5000: 0, totalM: 200000 },
    )
    const resZero = summarizeVisibilityContrast(equalZero, 'en')
    expect(resZero.headline).toBe(
      'No reduced visibility (1 to 5 km) is forecast for either departure (06:30 or 10:00).',
    )
  })

  it('guards against zero totalM', () => {
    const zeroTotal = makeContrastFixture(
      { utc: '2026-12-18T01:00:00Z', below1KmM: 0, m1000_5000: 0, totalM: 0 },
      { utc: '2026-12-18T04:30:00Z', below1KmM: 0, m1000_5000: 0, totalM: 0 },
    )
    const res = summarizeVisibilityContrast(zeroTotal, 'en')
    expect(res.departures).toEqual([
      { below1Km: 0, at1To5Km: 0, at1To5Pct: 0 },
      { below1Km: 0, at1To5Km: 0, at1To5Pct: 0 },
    ])
    expect(res.headline).toBe(
      'No reduced visibility (1 to 5 km) is forecast for either departure (06:30 or 10:00).',
    )
  })
})
