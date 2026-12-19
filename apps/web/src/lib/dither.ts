import type { SegmentBand } from '@fogahead/contracts'

// Standard 8x8 Bayer ordered-dithering matrix (values 0..63).
export const BAYER_8X8: readonly (readonly number[])[] = [
  [0, 32, 8, 40, 2, 34, 10, 42],
  [48, 16, 56, 24, 50, 18, 58, 26],
  [12, 44, 4, 36, 14, 46, 6, 38],
  [60, 28, 52, 20, 62, 30, 54, 22],
  [3, 35, 11, 43, 1, 33, 9, 41],
  [51, 19, 59, 27, 49, 17, 57, 25],
  [15, 47, 7, 39, 13, 45, 5, 37],
  [63, 31, 55, 23, 61, 29, 53, 21],
]

export const BAND_DITHER_DENSITY: Record<SegmentBand, number> = {
  ge5000: 0,
  m1000_5000: 0.25,
  m500_1000: 0.45,
  m200_500: 0.65,
  lt200: 0.9,
  unknown: -1, // Diagonal hatch sentinel (distinct from fog and clear)
}

export const WHITE_BG_RGBA: readonly [number, number, number, number] = [255, 255, 255, 255] // #FFFFFF
export const TRANSPARENT_RGBA: readonly [number, number, number, number] = [0, 0, 0, 0]
export const SLATE_DOT_RGBA: readonly [number, number, number, number] = [30, 41, 59, 255] // #1E293B
export const UNKNOWN_AMBER_RGBA: readonly [number, number, number, number] = [180, 83, 9, 255] // #B45309
export const CLEAR_TEAL_RGBA: readonly [number, number, number, number] = [13, 148, 136, 255] // #0D9488

export function bandPatternId(band: SegmentBand): string {
  return `dither-${band}`
}

export function isDitherPixelOn(band: SegmentBand | null | undefined, x: number, y: number): boolean {
  const resolved: SegmentBand = band ?? 'unknown'
  const mx = ((x % 8) + 8) % 8
  const my = ((y % 8) + 8) % 8
  if (resolved === 'unknown') {
    // Diagonal hatch: distinct from Bayer dots, clearly not clear
    return (mx + my) % 4 === 0
  }
  const density = BAND_DITHER_DENSITY[resolved]
  if (density <= 0) return false
  const threshold = (BAYER_8X8[my][mx] + 0.5) / 64
  return density > threshold
}

export function sampleBandTile(
  band: SegmentBand | null | undefined,
  width = 8,
  height = 8,
): Uint8Array {
  const out = new Uint8Array(width * height)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      out[y * width + x] = isDitherPixelOn(band, x, y) ? 1 : 0
    }
  }
  return out
}

export function countTileDots(tile: Uint8Array): number {
  let count = 0
  for (let i = 0; i < tile.length; i += 1) {
    count += tile[i]
  }
  return count
}

export function createDitherRgba(
  band: SegmentBand | null | undefined,
  width = 16,
  height = 16,
  options?: {
    fg?: readonly [number, number, number, number]
    bg?: readonly [number, number, number, number]
  },
): Uint8ClampedArray {
  const resolved: SegmentBand = band ?? 'unknown'
  const fg = options?.fg ?? (resolved === 'unknown' ? UNKNOWN_AMBER_RGBA : SLATE_DOT_RGBA)
  const bg = options?.bg ?? TRANSPARENT_RGBA
  const data = new Uint8ClampedArray(width * height * 4)

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4
      const on = isDitherPixelOn(resolved, x, y)
      const c = on ? fg : bg
      data[idx] = c[0]
      data[idx + 1] = c[1]
      data[idx + 2] = c[2]
      data[idx + 3] = c[3]
    }
  }
  return data
}

export function createDitherImageData(
  band: SegmentBand | null | undefined,
  width = 16,
  height = 16,
  options?: {
    fg?: readonly [number, number, number, number]
    bg?: readonly [number, number, number, number]
  },
): { width: number; height: number; data: Uint8ClampedArray } {
  return {
    width,
    height,
    data: createDitherRgba(band, width, height, options),
  }
}

export function drawDitherRect(
  ctx: CanvasRenderingContext2D,
  band: SegmentBand | null | undefined,
  x: number,
  y: number,
  w: number,
  h: number,
  cellSize = 2,
): void {
  const resolved: SegmentBand = band ?? 'unknown'
  ctx.fillStyle = '#FFFFFF'
  ctx.fillRect(x, y, w, h)

  if (resolved === 'ge5000') {
    ctx.fillStyle = '#0D9488'
    ctx.fillRect(x, y + Math.max(0, Math.floor(h / 2) - 1), w, Math.min(2, h))
    return
  }

  ctx.fillStyle = resolved === 'unknown' ? '#B45309' : '#1E293B'
  const cols = Math.ceil(w / cellSize)
  const rows = Math.ceil(h / cellSize)
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      if (isDitherPixelOn(resolved, col, row)) {
        const px = x + col * cellSize
        const py = y + row * cellSize
        const pw = Math.min(cellSize, x + w - px)
        const ph = Math.min(cellSize, y + h - py)
        if (pw > 0 && ph > 0) ctx.fillRect(px, py, pw, ph)
      }
    }
  }
}

export function ditherDataUrl(band: SegmentBand | null | undefined, scale = 2): string {
  const resolved: SegmentBand = band ?? 'unknown'
  const size = 8 * scale
  const fg = resolved === 'unknown' ? '#B45309' : '#1E293B'
  const rects: string[] = []
  if (resolved === 'ge5000') {
    rects.push(`<rect x="0" y="${Math.floor(size / 2) - 1}" width="${size}" height="2" fill="#0D9488"/>`)
  } else {
    for (let y = 0; y < 8; y += 1) {
      for (let x = 0; x < 8; x += 1) {
        if (isDitherPixelOn(resolved, x, y)) {
          rects.push(`<rect x="${x * scale}" y="${y * scale}" width="${scale}" height="${scale}" fill="${fg}"/>`)
        }
      }
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><rect width="${size}" height="${size}" fill="#FFFFFF"/>${rects.join('')}</svg>`
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
}
