import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { AnalyzeResponse } from '@fogahead/contracts'
import { shouldSuppressComparison } from './comparison'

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
