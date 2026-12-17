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
    expect(response.departures[0].totals.coverage).toBe(1)
    expect(response.departures[1].totals.coverage).toBe(1)
    expect(shouldSuppressComparison(response)).toBe(false)
  })

  it('suppresses the partial forecast comparison', () => {
    const response = fixture('partial')
    expect(response.departures[0].totals.coverage).toBe(0.6)
    expect(response.departures[1].totals.coverage).toBe(1)
    expect(response.comparison.verdict).toBe('suppressed_insufficient_coverage')
    expect(shouldSuppressComparison(response)).toBe(true)
  })
})
