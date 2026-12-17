import { describe, expect, it } from 'vitest'
import { formatIst } from './format'

describe('formatIst', () => {
  it('formats a UTC timestamp in 12-hour IST', () => {
    const formatted = formatIst('2026-12-18T00:30:00Z')
    expect(formatted).toContain('6:00')
    expect(formatted).toContain('am')
    expect(formatted).toContain('IST')
  })
})
