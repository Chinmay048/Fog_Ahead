import { useEffect, useRef, type ReactNode } from 'react'
import type { SegmentBand } from '@fogahead/contracts'
import { ditherDataUrl } from '../lib/dither'

interface Props {
  eyebrow: string
  headline: string
  subtitle: string
  topBar: ReactNode
  legendKeys: readonly { band: SegmentBand; label: string }[]
  illustrativeLabel: string
}

// 2x2 Bayer ordered-dither matrix
const BAYER_2X2 = [
  [0, 2],
  [3, 1],
] as const

const PX_SIZE = 3
const LEVELS = 4
const CONTRAST = 15

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v
}

/**
 * Deterministic foggy-highway vanishing-road fallback source buffer
 * used if /hero-fog.webp is missing or fails to load.
 */
function buildFallbackRoadSource(cols: number, rows: number): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(cols * rows * 4)
  const horizonY = rows * 0.42
  const vanishX = cols * 0.56
  for (let y = 0; y < rows; y += 1) {
    const t = Math.max(0, (y - horizonY) / Math.max(1, rows - horizonY))
    for (let x = 0; x < cols; x += 1) {
      let lum = y < horizonY
        ? 228 - (y / Math.max(1, horizonY)) * 30
        : 196 - t * 44
      if (y >= horizonY) {
        const roadHalfW = cols * (0.03 + t * 0.36)
        const dx = Math.abs(x - vanishX)
        if (dx < roadHalfW) {
          lum = 122 - t * 40
          if (dx < Math.max(1, cols * 0.008) && Math.floor((y - horizonY) / 3) % 2 === 0) {
            lum = 230
          }
        } else if (dx < roadHalfW + 2) {
          lum = 175
        }
      }
      const postDist = Math.abs(x - (vanishX - cols * (0.08 + t * 0.42)))
      if (y > horizonY * 0.68 && y < horizonY + t * rows * 0.35 && postDist < 2.5) {
        lum = Math.min(lum, 140)
      }
      const p = (y * cols + x) * 4
      const v = clampByte(Math.round(lum))
      buf[p] = v
      buf[p + 1] = v
      buf[p + 2] = v
      buf[p + 3] = 255
    }
  }
  return buf
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

function renderBayerDither(
  canvas: HTMLCanvasElement,
  img: HTMLImageElement | null,
  phase: number,
): void {
  const parent = canvas.parentElement
  if (!parent) return
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const w = Math.max(240, parent.clientWidth || 520)
  const h = Math.max(104, parent.clientHeight || 200)
  const cw = Math.round(w * dpr)
  const ch = Math.round(h * dpr)
  if (canvas.width !== cw || canvas.height !== ch) {
    canvas.width = cw
    canvas.height = ch
  }

  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const cell = PX_SIZE * dpr
  const cols = Math.max(1, Math.ceil(cw / cell))
  const rows = Math.max(1, Math.ceil(ch / cell))

  let src: Uint8ClampedArray
  if (img && img.complete && img.naturalWidth > 0) {
    const off = document.createElement('canvas')
    off.width = cols
    off.height = rows
    const offCtx = off.getContext('2d')
    if (!offCtx) return

    const imgRatio = img.naturalWidth / Math.max(1, img.naturalHeight)
    const boxRatio = cols / rows
    let sx = 0
    let sy = 0
    let sw = img.naturalWidth
    let sh = img.naturalHeight
    if (imgRatio > boxRatio) {
      sw = img.naturalHeight * boxRatio
      sx = (img.naturalWidth - sw) / 2
    } else {
      sh = img.naturalWidth / boxRatio
      sy = (img.naturalHeight - sh) / 2
    }
    offCtx.drawImage(img, sx, sy, sw, sh, 0, 0, cols, rows)
    src = offCtx.getImageData(0, 0, cols, rows).data
  } else {
    src = buildFallbackRoadSource(cols, rows)
  }

  const contrastFactor = (259 * (CONTRAST + 255)) / (255 * (259 - CONTRAST))
  const step = 255 / (LEVELS - 1)
  const out = ctx.createImageData(cw, ch)
  const dst = out.data

  // Winter Dawn ramp: #172D46 (deep winter blue) -> #476B8A (primary blue) -> #E8F0F5 (mist blue) -> #FFF4ED / #F5CFB7 (soft peach dawn)
  for (let gy = 0; gy < rows; gy += 1) {
    const scanFactor = gy % 2 === 0 ? 1 : 0.95
    const ny = (gy / rows - 0.5) * 2
    const horizonGlow = Math.max(0, 1 - Math.abs(gy / rows - 0.36) * 2.4)
    for (let gx = 0; gx < cols; gx += 1) {
      const nx = (gx / cols - 0.5) * 2
      const dist2 = nx * nx + ny * ny
      const vignette = Math.max(0.74, 1 - dist2 * 0.18)
      const bayer = (BAYER_2X2[(gy + phase) & 1][(gx + phase) & 1] + 0.5) / 4 - 0.5

      const idxR = (gy * cols + Math.min(cols - 1, gx + 1)) * 4
      const idxG = (gy * cols + gx) * 4
      const idxB = (gy * cols + Math.max(0, gx - 1)) * 4

      const rawR = contrastFactor * (src[idxR] - 128) + 128
      const rawG = contrastFactor * (src[idxG + 1] - 128) + 128
      const rawB = contrastFactor * (src[idxB + 2] - 128) + 128

      const qR = clampByte(Math.round((rawR + bayer * step) / step) * step) * scanFactor * vignette
      const qG = clampByte(Math.round((rawG + bayer * step) / step) * step) * scanFactor * vignette
      const qB = clampByte(Math.round((rawB + bayer * step) / step) * step) * scanFactor * vignette

      const lum = (0.299 * qR + 0.587 * qG + 0.114 * qB) / 255

      let r: number
      let g: number
      let b: number
      if (lum < 0.42) {
        const t = lum / 0.42
        r = Math.round(lerp(23, 71, t))
        g = Math.round(lerp(45, 107, t))
        b = Math.round(lerp(70, 138, t))
      } else if (lum < 0.78) {
        const t = (lum - 0.42) / 0.36
        r = Math.round(lerp(71, 232, t))
        g = Math.round(lerp(107, 240, t))
        b = Math.round(lerp(138, 245, t))
      } else {
        const t = (lum - 0.78) / 0.22
        // Subtle soft peach dawn tint near the misty horizon
        const peachR = lerp(245, 255, horizonGlow * 0.5 + 0.5)
        const peachG = lerp(207, 244, horizonGlow * 0.5 + 0.5)
        const peachB = lerp(183, 237, horizonGlow * 0.5 + 0.5)
        r = Math.round(lerp(232, peachR, t))
        g = Math.round(lerp(240, peachG, t))
        b = Math.round(lerp(245, peachB, t))
      }

      const yStart = Math.floor(gy * cell)
      const yEnd = Math.min(ch, Math.ceil((gy + 1) * cell))
      const xStart = Math.floor(gx * cell)
      const xEnd = Math.min(cw, Math.ceil((gx + 1) * cell))

      for (let py = yStart; py < yEnd; py += 1) {
        for (let px = xStart; px < xEnd; px += 1) {
          const p = (py * cw + px) * 4
          dst[p] = r
          dst[p + 1] = g
          dst[p + 2] = b
          dst[p + 3] = 255
        }
      }
    }
  }

  ctx.putImageData(out, 0, 0)
}

export function HeroDitherBanner({
  eyebrow,
  headline,
  subtitle,
  topBar,
  legendKeys,
  illustrativeLabel,
}: Props) {
  const heroRef = useRef<HTMLElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const hero = heroRef.current
    if (!canvas || !hero) return

    const img = new Image()
    let useFallback = false
    img.src = '/hero-fog.webp'

    let visible = true
    let phase = 0
    let rafId = 0
    let lastTick = 0
    const reduceMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches

    const draw = () => {
      renderBayerDither(canvas, useFallback ? null : img, phase)
    }

    const tick = (now: number) => {
      if (!reduceMotion && visible && now - lastTick >= 720) {
        lastTick = now
        phase = (phase + 1) & 1
        draw()
      }
      if (!reduceMotion) {
        rafId = window.requestAnimationFrame(tick)
      }
    }

    draw()

    img.onload = () => {
      useFallback = false
      draw()
      if (!reduceMotion && !rafId) {
        rafId = window.requestAnimationFrame(tick)
      }
    }

    img.onerror = () => {
      useFallback = true
      draw()
      if (!reduceMotion && !rafId) {
        rafId = window.requestAnimationFrame(tick)
      }
    }

    const onResize = () => draw()
    window.addEventListener('resize', onResize)

    const observer =
      typeof IntersectionObserver === 'function'
        ? new IntersectionObserver((entries) => {
            visible = entries[0]?.isIntersecting ?? true
          })
        : null
    observer?.observe(hero)

    return () => {
      window.removeEventListener('resize', onResize)
      observer?.disconnect()
      if (rafId) window.cancelAnimationFrame(rafId)
    }
  }, [])

  return (
    <header className="site-header">
      <div className="top-bar">
        <div className="top-bar-inner">{topBar}</div>
      </div>
      <section ref={heroRef} className="editorial-hero" aria-label={headline}>
        <div className="hero-copy-col">
          <p className="eyebrow">{eyebrow}</p>
          <h1>{headline}</h1>
          <p className="hero-subtitle">{subtitle}</p>
          <div className="hero-vis-key" aria-label="Visibility key">
            {legendKeys.map((item) => (
              <span className="hero-vis-pill" key={item.band}>
                <i
                  className="hero-vis-swatch"
                  style={{ backgroundImage: `url("${ditherDataUrl(item.band)}")` }}
                  aria-hidden="true"
                />
                <span>{item.label}</span>
              </span>
            ))}
          </div>
        </div>
        <div className="hero-art-col" aria-label={illustrativeLabel} role="img">
          <canvas ref={canvasRef} className="hero-banner-canvas" />
          <span className="hero-art-caption">{illustrativeLabel}</span>
        </div>
      </section>
    </header>
  )
}
