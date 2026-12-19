import { useEffect, useRef, type ReactNode } from 'react'

interface Props {
  eyebrow: string
  headline: string
  subtitle: string
  topBar: ReactNode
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

function renderBayerDither(
  canvas: HTMLCanvasElement,
  img: HTMLImageElement,
  phase: number,
): void {
  const parent = canvas.parentElement
  if (!parent) return
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const w = Math.max(240, parent.clientWidth || 540)
  const h = Math.max(120, parent.clientHeight || 200)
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

  const off = document.createElement('canvas')
  off.width = cols
  off.height = rows
  const offCtx = off.getContext('2d')
  if (!offCtx) return

  // Cover-fit source image into offscreen grid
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

  const src = offCtx.getImageData(0, 0, cols, rows).data
  const contrastFactor = (259 * (CONTRAST + 255)) / (255 * (259 - CONTRAST))
  const step = 255 / (LEVELS - 1)
  const out = ctx.createImageData(cw, ch)
  const dst = out.data

  for (let gy = 0; gy < rows; gy += 1) {
    const scanFactor = gy % 2 === 0 ? 1 : 0.94
    const ny = (gy / rows - 0.5) * 2
    for (let gx = 0; gx < cols; gx += 1) {
      const nx = (gx / cols - 0.5) * 2
      const dist2 = nx * nx + ny * ny
      const vignette = Math.max(0.68, 1 - dist2 * 0.22)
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

      // High-key blend into pure #FFFFFF so the misty road feels like a Swiss meteorological print
      const r = Math.round(qR * 0.52 + 255 * 0.48)
      const g = Math.round(qG * 0.52 + 255 * 0.48)
      const b = Math.round(qB * 0.52 + 255 * 0.48)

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

export function HeroDitherBanner({ eyebrow, headline, subtitle, topBar }: Props) {
  const heroRef = useRef<HTMLElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const hero = heroRef.current
    if (!canvas || !hero) return

    const img = new Image()
    img.src = '/hero-fog.webp'

    let visible = true
    let phase = 0
    let rafId = 0
    let lastTick = 0
    const reduceMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches

    const draw = () => {
      if (img.complete && img.naturalWidth > 0) {
        renderBayerDither(canvas, img, phase)
      }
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

    img.onload = () => {
      draw()
      if (!reduceMotion) {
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
        </div>
        <div className="hero-art-col" aria-hidden="true">
          <canvas ref={canvasRef} className="hero-banner-canvas" />
        </div>
      </section>
    </header>
  )
}
