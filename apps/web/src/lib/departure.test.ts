import { describe, expect, it } from 'vitest'
import { departureValidation, istLocalToUtc, utcToIstLocal } from './departure'

describe('IST departure handling', () => {
  it('converts IST local times to UTC without double conversion', () => {
    expect(istLocalToUtc('2026-12-18T06:00')).toBe('2026-12-18T00:30:00Z')
  })

  it('round trips UTC to IST local', () => {
    expect(utcToIstLocal('2026-12-18T00:30:00Z')).toBe('2026-12-18T06:00')
  })

  it('rejects invalid and identical departures', () => {
    expect(departureValidation('', '2026-12-18T06:00', new Date('2026-12-17T00:00:00Z'))).toBeTruthy()
    expect(departureValidation('2026-12-18T06:00', '2026-12-18T06:00', new Date('2026-12-17T00:00:00Z'))).toBe('Departure times must be different.')
  })

  it('rejects departures outside the supported horizon', () => {
    expect(departureValidation('2026-12-18T06:00', '2026-12-18T10:00', new Date('2026-12-20T00:00:00Z'), 72)).toBeTruthy()
  })
})
