import { useEffect, useState } from 'react'
import type { AnalyzeResponse, SegmentBand, WindowsResponse } from '@fogahead/contracts'
import { copy, type Language } from '../i18n'
import { formatKm } from '../lib/bands'
import { ditherDataUrl } from '../lib/dither'
import { formatIst } from '../lib/format'
import { fetchWindows } from '../services/analyzeApi'

interface Props {
  data: AnalyzeResponse
  dateIst: string
  language: Language
}

function dominantBand(byBandM: Record<SegmentBand, number>): SegmentBand {
  const order: SegmentBand[] = ['lt200', 'm200_500', 'm500_1000', 'm1000_5000', 'ge5000', 'unknown']
  let best: SegmentBand = 'ge5000'
  let bestM = -1
  for (const band of order) {
    if (band === 'ge5000') continue
    if ((byBandM[band] ?? 0) > bestM) {
      bestM = byBandM[band] ?? 0
      best = band
    }
  }
  return bestM > 0 ? best : 'ge5000'
}

export function WindowsChart({ data, dateIst, language }: Props) {
  const [windows, setWindows] = useState<WindowsResponse | null>(null)
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const t = copy[language]

  useEffect(() => {
    if (data.dataMode !== 'live' || !/^\d{4}-\d{2}-\d{2}$/.test(dateIst)) {
      return
    }
    let cancelled = false
    queueMicrotask(() => {
      if (!cancelled) setStatus('loading')
    })
    fetchWindows({
      schemaVersion: '1.0',
      originId: data.origin.id,
      destinationId: data.destination.id,
      dateIst,
      fromHourIst: 3,
      toHourIst: 12,
      stepMinutes: 30,
    })
      .then((res) => {
        if (!cancelled) {
          setWindows(res)
          setStatus('ready')
        }
      })
      .catch(() => {
        if (!cancelled) setStatus('error')
      })
    return () => {
      cancelled = true
    }
  }, [data.dataMode, data.destination.id, data.origin.id, dateIst])

  if (data.dataMode !== 'live') return null

  if (status === 'loading') {
    return (
      <section className="windows-card" aria-live="polite">
        <p className="section-kicker">{t.windowsTitle}</p>
        <p className="windows-muted">{t.windowsLoading}</p>
      </section>
    )
  }

  if (status === 'error' || !windows) {
    return (
      <section className="windows-card">
        <p className="section-kicker">{t.windowsTitle}</p>
        <p className="windows-muted">{t.windowsUnavailable}</p>
      </section>
    )
  }

  const maxExposureM = Math.max(
    1,
    ...windows.departures.map((d) => d.reducedVisibilityM),
    windows.route.totalDistanceM * 0.25,
  )
  const bestUtc = windows.recommendation.bestDepartureUtc

  return (
    <section
      className="windows-card"
      aria-label={`${t.windowsTitle}: ${windows.recommendation.reason}`}
    >
      <div className="windows-head">
        <div>
          <p className="section-kicker">{t.windowsTitle}</p>
          <h2>{windows.recommendation.status === 'no_material_difference' ? t.windowsNoDiff : windows.recommendation.reason}</h2>
        </div>
        {windows.recommendation.bestDepartureIstLabel && (
          <span className="windows-best-pill">
            {t.windowsBest}: <b className="mono-num">{windows.recommendation.bestDepartureIstLabel}</b>
          </span>
        )}
      </div>

      {windows.recommendation.status === 'no_material_difference' && (
        <p className="windows-reason">{windows.recommendation.reason}</p>
      )}

      <div className="windows-bars" role="img" aria-label={`${t.windowsTitle}, ${windows.departures.length} departures`}>
        {windows.departures.map((dep) => {
          const isBest = bestUtc === dep.departureUtc
          const pct = Math.max(4, Math.round((dep.reducedVisibilityM / maxExposureM) * 100))
          const band = dominantBand(dep.byBandM)
          const timeShort = formatIst(dep.departureUtc, language).replace(/.*,\s*/, '')
          return (
            <div className={`windows-bar-col${isBest ? ' is-best' : ''}`} key={dep.departureUtc}>
              <span className="windows-bar-val mono-num">{formatKm(dep.reducedVisibilityM, language)}</span>
              <div className="windows-bar-track">
                <div
                  className="windows-bar-fill"
                  style={{
                    height: `${pct}%`,
                    backgroundImage: `url("${ditherDataUrl(band)}")`,
                  }}
                  title={`${dep.departureIstLabel} · ${t.windowsReducedLabel}: ${formatKm(dep.reducedVisibilityM, language)} · ${t.windowsLowerLabel}: ${formatKm(dep.lowerVisibilityM, language)}`}
                />
              </div>
              <span className="windows-bar-time mono-num">{timeShort.replace(' IST', '')}</span>
            </div>
          )
        })}
      </div>
    </section>
  )
}
