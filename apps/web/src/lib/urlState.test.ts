import { afterEach, describe, expect, it, vi } from 'vitest'
import { locations } from '../config/locations'
import { canShowCompareResults, parseAppSearch, serializeAppSearch, shareOrCopy, visibleDepartures } from './urlState'

const places = locations.map((place) => place.id)
const fallback = {
  mode: 'single' as const,
  origin: 'delhi-kashmere-gate',
  dest: 'agra-fort',
  time: '2026-12-18T06:00',
  timeB: '2026-12-18T10:00',
  lang: 'en' as const,
}

describe('curated locations & URL state', () => {
  it('exposes all 8 curated fog-belt landmarks with default Delhi -> Agra first', () => {
    expect(places).toEqual([
      'delhi-kashmere-gate',
      'agra-fort',
      'lucknow-charbagh',
      'chandigarh-isbt-17',
      'jaipur-sindhi-camp',
      'amritsar-junction',
      'bareilly-junction',
      'kanpur-central',
    ])
  })

  it('round-trips new landmark IDs through serializeAppSearch and parseAppSearch', () => {
    for (const [origin, dest] of [
      ['bareilly-junction', 'lucknow-charbagh'],
      ['chandigarh-isbt-17', 'jaipur-sindhi-camp'],
      ['amritsar-junction', 'kanpur-central'],
    ] as const) {
      const state = {
        demo: false,
        mode: 'compare' as const,
        origin,
        dest,
        time: '2026-12-20T06:00',
        timeB: '2026-12-20T09:30',
        lang: 'en' as const,
      }
      const query = serializeAppSearch(state)
      expect(parseAppSearch(query, places, fallback)).toEqual(state)
    }
  })
})

describe('URL state', () => {
  it('hydrates mode, places, time, lang and demo', () => {
    const parsed = parseAppSearch(
      '?demo=1&mode=compare&origin=agra-fort&dest=delhi-kashmere-gate&time=2026-12-19T07:00&timeB=2026-12-19T11:00&lang=hi',
      places,
      fallback,
    )
    expect(parsed).toEqual({
      demo: true,
      mode: 'compare',
      origin: 'agra-fort',
      dest: 'delhi-kashmere-gate',
      time: '2026-12-19T07:00',
      timeB: '2026-12-19T11:00',
      lang: 'hi',
    })
  })

  it('omits synthetic departure B from a Single-mode share URL', () => {
    const query = serializeAppSearch({
      demo: true,
      mode: 'single',
      origin: 'delhi-kashmere-gate',
      dest: 'agra-fort',
      time: '2026-12-18T06:00',
      timeB: '2026-12-18T07:00',
      lang: 'en',
    })
    expect(query).toBe('?demo=1&mode=single&origin=delhi-kashmere-gate&dest=agra-fort&time=2026-12-18T06:00&lang=en')
    expect(query).not.toContain('timeB')
  })
})

describe('single to compare result gating', () => {
  it('never surfaces synthetic B from a Single-mode response', () => {
    const departures = [
      { departureUtc: '2026-12-18T00:30:00Z' },
      { departureUtc: '2026-12-18T01:30:00Z' },
    ]
    expect(visibleDepartures(departures, 'single', 'single').map((item) => item.departureUtc)).toEqual(['2026-12-18T00:30:00Z'])
    expect(canShowCompareResults('compare', 'single')).toBe(false)
  })

  it('hides departure B when switching Compare results into Single mode', () => {
    const departures = [{ id: 'a' }, { id: 'b' }]
    expect(visibleDepartures(departures, 'single', 'compare')).toEqual([{ id: 'a' }])
  })

  it('shows both departures only after a Compare analyze', () => {
    const departures = [{ id: 'a' }, { id: 'b' }]
    expect(visibleDepartures(departures, 'compare', 'compare')).toEqual(departures)
    expect(canShowCompareResults('compare', 'compare')).toBe(true)
  })
})

describe('shareOrCopy', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('uses navigator.share when available', async () => {
    const share = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { share, clipboard: { writeText: vi.fn() } })
    await expect(shareOrCopy('https://example.test/?mode=single', 'FogAhead', 'Fog forecast')).resolves.toBe('shared')
    expect(share).toHaveBeenCalled()
  })

  it('falls back to clipboard copy', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    await expect(shareOrCopy('https://example.test/?mode=single&lang=en', 'FogAhead', 'Fog forecast')).resolves.toBe('copied')
    expect(writeText).toHaveBeenCalledWith('https://example.test/?mode=single&lang=en')
  })
})
