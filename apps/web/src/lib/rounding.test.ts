import { describe, expect, it } from 'vitest'
import { largestRemainderRound, roundBandKilometres, roundPercentages } from './rounding'

describe('largest-remainder rounding', () => {
  it('keeps integer allocations at the requested total', () => {
    expect(largestRemainderRound([774, 1354], 2127).reduce((a, b) => a + b, 0)).toBe(2127)
  })

  it('rounds band kilometres to tenths and keeps their sum', () => {
    const bands = roundBandKilometres([77400, 135400])
    expect(bands.reduce((a, b) => a + b, 0)).toBe(2128)
  })

  it('makes percentages sum to 100', () => {
    const percentages = roundPercentages([1, 1, 1])
    expect(percentages).toEqual([34, 33, 33])
    expect(percentages.reduce((a, b) => a + b, 0)).toBe(100)
  })
})
