import { describe, expect, it } from 'vitest'
import type { SegmentBand } from '@fogahead/contracts'
import {
  bandLabel,
  buildBandBreakdown,
  formatVisibility,
  SEGMENT_BANDS,
  verdictLabel,
  warningText,
} from './bands'

describe('buildBandBreakdown', () => {
  it('formats all 6 bands and preserves totalM sum', () => {
    const byBandM: Record<SegmentBand, number> = {
      lt200: 10_000,
      m200_500: 20_000,
      m500_1000: 30_000,
      m1000_5000: 40_000,
      ge5000: 90_000,
      unknown: 10_000,
    }
    const rows = buildBandBreakdown(byBandM, 200_000, 'en')
    expect(rows.map((r) => r.band)).toEqual(SEGMENT_BANDS)
    expect(rows.reduce((sum, r) => sum + r.metres, 0)).toBe(200_000)
    expect(rows[0]).toMatchObject({ band: 'lt200', metres: 10_000, kmText: '10 km', pct: 5 })
    expect(rows[5]).toMatchObject({ band: 'unknown', metres: 10_000, kmText: '10 km', pct: 5 })
  })

  it('handles zero totalM without NaN', () => {
    const empty: Record<SegmentBand, number> = {
      lt200: 0,
      m200_500: 0,
      m500_1000: 0,
      m1000_5000: 0,
      ge5000: 0,
      unknown: 0,
    }
    const rows = buildBandBreakdown(empty, 0, 'hi')
    expect(rows).toHaveLength(6)
    expect(rows.every((r) => r.pct === 0 && r.kmText === '0 किमी')).toBe(true)
  })
})

describe('localized helpers', () => {
  it('returns EN and HI band and verdict labels', () => {
    expect(bandLabel('lt200', 'en')).toBe('Under 200 m')
    expect(bandLabel('unknown', 'hi')).toBe('जानकारी उपलब्ध नहीं')
    expect(verdictLabel('B_lower_forecast_exposure', 'en')).toContain('Departure B')
    expect(verdictLabel('B_lower_forecast_exposure', 'hi')).toContain('समय (B)')
  })

  it('returns DISTANCE_DISCREPANCY warning copy and falls back for unknown codes', () => {
    expect(warningText('DISTANCE_DISCREPANCY', 'fallback', 'en')).toContain('Haversine')
    expect(warningText('DISTANCE_DISCREPANCY', 'fallback', 'hi')).toContain('हैवरसाइन')
    expect(warningText('UNLISTED_CODE', 'Server fallback', 'en')).toBe('Server fallback')
  })

  it('formats visibility in m/km or missing message', () => {
    expect(formatVisibility(450, 'en')).toBe('450 m')
    expect(formatVisibility(2500, 'en')).toBe('2.5 km')
    expect(formatVisibility(null, 'en')).toBe('No forecast available')
    expect(formatVisibility(null, 'hi')).toBe('जानकारी उपलब्ध नहीं')
  })
})
