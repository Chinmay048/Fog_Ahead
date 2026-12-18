import { describe, expect, it } from 'vitest'
import { defaultIstDepartures, formatIst, istInputToUtcIso, utcIsoToIstInput } from './format'

describe('formatIst and IST departure helpers', () => {
  it('formats a UTC timestamp in 12-hour IST', () => {
    const formatted = formatIst('2026-12-18T00:30:00Z')
    expect(formatted).toContain('6:00')
    expect(formatted).toContain('am')
    expect(formatted).toContain('IST')
  })

  it('computes next 06:30 and 10:00 IST at least 2h ahead', () => {
    // 2026-12-18T04:00:00 IST = 2026-12-17T22:30:00Z -> +2h is 06:00 IST -> same day 06:30 & 10:00 IST
    const [a1, b1] = defaultIstDepartures(Date.parse('2026-12-17T22:30:00Z'))
    expect(a1).toBe('2026-12-18T01:00:00Z')
    expect(b1).toBe('2026-12-18T04:30:00Z')

    // 2026-12-18T05:00:00 IST = 2026-12-17T23:30:00Z -> +2h is 07:00 IST -> next day 06:30 & 10:00 IST
    const [a2, b2] = defaultIstDepartures(Date.parse('2026-12-17T23:30:00Z'))
    expect(a2).toBe('2026-12-19T01:00:00Z')
    expect(b2).toBe('2026-12-19T04:30:00Z')
  })

  it('round-trips UTC ISO and IST datetime-local input', () => {
    expect(utcIsoToIstInput('2026-12-18T01:00:00Z')).toBe('2026-12-18T06:30')
    expect(istInputToUtcIso('2026-12-18T06:30')).toBe('2026-12-18T01:00:00Z')
  })
})
