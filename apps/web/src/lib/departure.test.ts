import { describe, expect, it } from 'vitest'
import { defaultDepartureLocals, departureValidation, istLocalToUtc, utcToIstLocal } from './departure'

describe('IST departure handling', () => {
  it('uses fixed IST wall-clock conversion under a non-IST timezone', () => {
    const previous = process.env.TZ
    process.env.TZ = 'America/New_York'
    expect(istLocalToUtc('2026-12-18T06:00')).toBe('2026-12-18T00:30:00Z')
    expect(utcToIstLocal('2026-12-18T00:30:00Z')).toBe('2026-12-18T06:00')
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  })

  it('defaults to rounded now and now plus four hours', () => {
    const [a, b] = defaultDepartureLocals(new Date('2026-12-18T00:07:12Z'))
    expect(a).toBe('2026-12-18T06:00')
    expect(b).toBe('2026-12-18T10:00')
  })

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
