import { describe, expect, it } from 'vitest'
import type { SegmentBand } from '@fogahead/contracts'
import {
  bandPatternId,
  countTileDots,
  createDitherImageData,
  ditherDataUrl,
  sampleBandTile,
} from './dither'

describe('Bayer 8x8 dither generator', () => {
  it('produces deterministic 8x8 tiles for every band', () => {
    const bands: SegmentBand[] = ['ge5000', 'm1000_5000', 'm500_1000', 'm200_500', 'lt200', 'unknown']
    for (const band of bands) {
      expect(sampleBandTile(band)).toEqual(sampleBandTile(band))
      expect(ditherDataUrl(band)).toBe(ditherDataUrl(band))
      expect(bandPatternId(band)).toBe(`dither-${band}`)
    }
  })

  it('strictly increases dot density across clear -> 1-5 km -> 500-1000 m -> 200-500 m -> <200 m', () => {
    const ordered: SegmentBand[] = ['ge5000', 'm1000_5000', 'm500_1000', 'm200_500', 'lt200']
    const counts = ordered.map((band) => countTileDots(sampleBandTile(band, 8, 8)))
    expect(counts[0]).toBe(0)
    for (let i = 1; i < counts.length; i += 1) {
      expect(counts[i]).toBeGreaterThan(counts[i - 1])
    }
    expect(counts[counts.length - 1]).toBeLessThan(64)
  })

  it('renders unknown/null as a distinct diagonal hatch pattern (not clear, not fog)', () => {
    const unknownTile = sampleBandTile('unknown', 8, 8)
    const nullTile = sampleBandTile(null, 8, 8)
    expect(unknownTile).toEqual(nullTile)
    expect(countTileDots(unknownTile)).toBe(16)
    expect(unknownTile).not.toEqual(sampleBandTile('ge5000', 8, 8))
    expect(unknownTile).not.toEqual(sampleBandTile('m1000_5000', 8, 8))
    const img = createDitherImageData('unknown', 16, 16)
    expect(img.width).toBe(16)
    expect(img.height).toBe(16)
    expect(img.data.length).toBe(16 * 16 * 4)
  })
})
