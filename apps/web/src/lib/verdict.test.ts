import { describe, expect, it } from 'vitest'
import type { AnalyzeResponse } from '@fogahead/contracts'
import { getVerdict } from './verdict'

const base = {
  route: { totalDistanceM: 100000 },
  departures: [{ totals: { totalM: 100000, lowerVisibilityM: 0, coverage: 1 } }],
} as unknown as AnalyzeResponse

describe('getVerdict', () => {
  it('returns good to go with no dense fog and good coverage', () => {
    expect(getVerdict(base).title).toBe('Good to go')
  })
  it('uses caution for low coverage', () => {
    expect(getVerdict({ ...base, departures: [{ totals: { totalM: 100000, lowerVisibilityM: 0, coverage: 0.5 } }] } as unknown as AnalyzeResponse).title).toBe('Use caution')
  })
  it('never returns good to go when dense fog distance is positive', () => {
    expect(getVerdict({ ...base, departures: [{ totals: { totalM: 100000, lowerVisibilityM: 1, coverage: 1 } }] } as unknown as AnalyzeResponse).title).not.toBe('Good to go')
  })
  it('suggests delay for substantial dense fog', () => {
    expect(getVerdict({ ...base, departures: [{ totals: { totalM: 100000, lowerVisibilityM: 40000, coverage: 1 } }] } as unknown as AnalyzeResponse).title).toBe('Delay if you can')
  })
})
