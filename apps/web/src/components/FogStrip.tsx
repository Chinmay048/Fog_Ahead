import { useEffect, useMemo, useRef, useState } from 'react'
import type { AnalyzeResponse, DepartureResult, SegmentBand } from '@fogahead/contracts'
import { copy, type Language } from '../i18n'
import { bandLabel, formatKm, formatVisibility } from '../lib/bands'
import { drawDitherRect } from '../lib/dither'
import { formatIst } from '../lib/format'

interface Props {
  data: AnalyzeResponse
  departures: DepartureResult[]
  language: Language
  onSelectDeparture?: (index: number) => void
}

interface HoveredInfo {
  rowIndex: number
  segmentIndex: number
}

const BANDS: readonly SegmentBand[] = ['lt200', 'm200_500', 'm500_1000', 'm1000_5000', 'ge5000', 'unknown']

export function FogStrip({ data, departures, language, onSelectDeparture }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [hovered, setHovered] = useState<HoveredInfo | null>(null)
  const t = copy[language]
  const totalM = Math.max(data.route.totalDistanceM, 1)
  const rowCount = departures.length
  const padX = 16
  const topY = 26
  const rowH = 28
  const rowGap = 14
  const axisY = topY + rowCount * rowH + Math.max(0, rowCount - 1) * rowGap + 14
  const logicalHeight = axisY + 26

  const ticksKm = useMemo(() => {
    const maxKm = Math.floor(totalM / 1000)
    const out: number[] = []
    for (let km = 0; km <= maxKm; km += 50) out.push(km)
    if (out[out.length - 1] !== maxKm) out.push(maxKm)
    return out
  }, [totalM])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const logicalWidth = Math.max(300, canvas.clientWidth || 640)
    canvas.width = Math.round(logicalWidth * dpr)
    canvas.height = Math.round(logicalHeight * dpr)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

    ctx.fillStyle = '#FFFFFF'
    ctx.fillRect(0, 0, logicalWidth, logicalHeight)
    const barW = logicalWidth - padX * 2

    departures.forEach((dep, rIdx) => {
      const y = topY + rIdx * (rowH + rowGap)
      ctx.fillStyle = '#0F172A'
      ctx.font = '600 11px "JetBrains Mono", monospace'
      const rowTag = rowCount > 1 ? (rIdx === 0 ? 'A' : 'B') : 'A'
      ctx.fillText(`${rowTag} · ${formatIst(dep.departureUtc, language)}`, padX, y - 6)

      data.route.segments.forEach((seg) => {
        const assessment = dep.assessments.find((a) => a.segmentId === seg.id)
        const band: SegmentBand = assessment?.band ?? 'unknown'
        const x1 = padX + (seg.startM / totalM) * barW
        const x2 = padX + (seg.endM / totalM) * barW
        drawDitherRect(ctx, band, x1, y, Math.max(1, x2 - x1), rowH, 2)
      })

      ctx.strokeStyle = hovered?.rowIndex === rIdx ? '#0D9488' : '#E2E8F0'
      ctx.lineWidth = 1
      ctx.strokeRect(padX + 0.5, y + 0.5, barW - 1, rowH - 1)
    })

    // Dynamic km ticks: skip any intermediate tick within 56px of final route-end label
    const isNarrow = logicalWidth < 480
    const stepKm = isNarrow ? 100 : 50
    const endX = padX + barW
    ctx.strokeStyle = '#CBD5E1'
    ctx.fillStyle = '#475569'
    ctx.font = '400 10px "JetBrains Mono", monospace'
    ctx.beginPath()
    ctx.moveTo(padX, axisY)
    ctx.lineTo(endX, axisY)
    ctx.stroke()

    ticksKm.forEach((km, idx) => {
      const isFirst = idx === 0
      const isLast = idx === ticksKm.length - 1
      const x = padX + ((km * 1000) / totalM) * barW

      if (!isFirst && !isLast) {
        if (km % stepKm !== 0) return
        if (endX - x < 56) return
      }

      ctx.beginPath()
      ctx.moveTo(x, axisY - 4)
      ctx.lineTo(x, axisY + 4)
      ctx.stroke()

      const label = `${km} km`
      const alignX = isLast ? Math.max(padX, x - 42) : x
      ctx.fillText(label, alignX, axisY + 15)
    })
  }, [axisY, data.route.segments, departures, hovered, language, logicalHeight, rowCount, ticksKm, totalM])

  const handlePointer = (clientX: number, clientY: number, click: boolean) => {
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const x = clientX - rect.left
    const y = clientY - rect.top
    const barW = Math.max(1, rect.width - padX * 2)
    const rowIndex = departures.findIndex((_, idx) => {
      const ry = topY + idx * (rowH + rowGap)
      return y >= ry && y <= ry + rowH
    })
    if (rowIndex < 0 || x < padX || x > padX + barW) return
    const distM = ((x - padX) / barW) * totalM
    const segmentIndex = data.route.segments.findIndex((s) => distM >= s.startM && distM <= s.endM)
    if (segmentIndex >= 0) {
      setHovered({ rowIndex, segmentIndex })
      if (click && onSelectDeparture) onSelectDeparture(rowIndex)
    }
  }

  const activeHover = hovered ?? (departures.length > 0 && data.route.segments.length > 0 ? { rowIndex: 0, segmentIndex: 0 } : null)
  const seg = activeHover ? data.route.segments[activeHover.segmentIndex] : undefined
  const assessment = activeHover && seg
    ? departures[activeHover.rowIndex]?.assessments.find((a) => a.segmentId === seg.id)
    : undefined

  const ariaSummary = `${t.stripTitle}: ${data.origin.name} to ${data.destination.name}, ${formatKm(totalM, language)}, ${departures.length} ${departures.length > 1 ? 'departures' : 'departure'}.`

  return (
    <section className="fog-strip-card" aria-label={t.stripTitle}>
      <div className="fog-strip-head">
        <div>
          <p className="section-kicker">{t.stripTitle}</p>
          <div className="fog-strip-endpoints">
            <strong>{data.origin.name}</strong>
            <span aria-hidden="true">→</span>
            <strong>{data.destination.name}</strong>
          </div>
        </div>
        <div className="fog-strip-meta">
          <span className="fog-strip-dist-pill mono-num">{formatKm(totalM, language)}</span>
          <span className="fog-strip-hint">{t.stripHint}</span>
        </div>
      </div>
      <canvas
        ref={canvasRef}
        className="fog-strip-canvas"
        style={{ height: `${logicalHeight}px` }}
        role="img"
        aria-label={ariaSummary}
        onMouseMove={(e) => handlePointer(e.clientX, e.clientY, false)}
        onClick={(e) => handlePointer(e.clientX, e.clientY, true)}
      />
      {seg && assessment && (
        <dl className="fog-strip-inspector" role="status" aria-live="polite">
          <div>
            <dt>{t.segmentLabel}</dt>
            <dd className="mono-num">
              {(seg.startM / 1000).toFixed(0)}–{(seg.endM / 1000).toFixed(0)} km · {bandLabel(BANDS.includes(assessment.band) ? assessment.band : 'unknown', language)}
            </dd>
          </div>
          <div>
            <dt>{t.visibilityLabel}</dt>
            <dd className="mono-num">{formatVisibility(assessment.visibilityM, language)}</dd>
          </div>
          <div>
            <dt>{t.arrival}</dt>
            <dd className="mono-num">{formatIst(assessment.etaMidpointUtc, language)}</dd>
          </div>
          <div>
            <dt>{t.forecastHourLabel}</dt>
            <dd className="mono-num">
              {assessment.forecastValidUtc ? formatIst(assessment.forecastValidUtc, language) : t.notSupplied}
            </dd>
          </div>
        </dl>
      )}
    </section>
  )
}
