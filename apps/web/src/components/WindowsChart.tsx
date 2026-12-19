import { useEffect, useState } from 'react'
import type { AnalyzeResponse, SegmentBand, WindowsResponse } from '@fogahead/contracts'
import { copy, type Language } from '../i18n'
import { formatKm } from '../lib/bands'
import { IST_OFFSET_MS, utcToIstLocal } from '../lib/departure'
import { ditherDataUrl } from '../lib/dither'
import { formatIst } from '../lib/format'
import { fetchWindows } from '../services/analyzeApi'

interface Props {
  data: AnalyzeResponse
  dateIst: string
  language: Language
  onSelectTime?: (istLocal: string) => void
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

function resolveSweepDateIst(requestedDateIst: string): string {
  const nowIst = new Date(Date.now() + IST_OFFSET_MS)
  const todayIst = nowIst.toISOString().slice(0, 10)
  // If sweeping today and morning (03:00-12:00 IST) is already in the past (>= 11:00 IST), sweep tomorrow morning
  if (requestedDateIst <= todayIst && nowIst.getUTCHours() >= 11) {
    const tomorrow = new Date(nowIst.getTime())
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1)
    return tomorrow.toISOString().slice(0, 10)
  }
  return requestedDateIst
}

function addOneDayIst(dateIst: string): string {
  const ms = Date.parse(`${dateIst}T00:00:00Z`)
  if (Number.isNaN(ms)) return dateIst
  return new Date(ms + 86_400_000).toISOString().slice(0, 10)
}

function formatSweepDateLabel(dateIst: string, language: Language): string {
  const ms = Date.parse(`${dateIst}T00:00:00Z`)
  if (Number.isNaN(ms)) return dateIst
  return new Intl.DateTimeFormat(language === 'hi' ? 'hi-IN' : 'en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(ms)).toUpperCase()
}

export function WindowsChart({ data, dateIst, language, onSelectTime }: Props) {
  const [windows, setWindows] = useState<WindowsResponse | null>(null)
  const [sweptDate, setSweptDate] = useState<string>(dateIst)
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const t = copy[language]

  useEffect(() => {
    if (data.dataMode !== 'live' || !/^\d{4}-\d{2}-\d{2}$/.test(dateIst)) {
      return
    }
    let cancelled = false
    const targetDate = resolveSweepDateIst(dateIst)
    queueMicrotask(() => {
      if (!cancelled) {
        setStatus('loading')
        setSweptDate(targetDate)
      }
    })

    const queryForDate = (d: string) => fetchWindows({
      schemaVersion: '1.0',
      originId: data.origin.id,
      destinationId: data.destination.id,
      dateIst: d,
      fromHourIst: 3,
      toHourIst: 12,
      stepMinutes: 30,
    })

    queryForDate(targetDate)
      .catch(() => {
        const nextDate = addOneDayIst(targetDate)
        if (!cancelled) setSweptDate(nextDate)
        return queryForDate(nextDate)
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

  const dateBadge = formatSweepDateLabel(sweptDate, language)

  if (status === 'loading') {
    return (
      <section className="windows-card" aria-live="polite">
        <p className="section-kicker">{t.windowsTitle} · {dateBadge}</p>
        <p className="windows-muted">{t.windowsLoading}</p>
      </section>
    )
  }

  if (status === 'error' || !windows) {
    return (
      <section className="windows-card">
        <p className="section-kicker">{t.windowsTitle} · {dateBadge}</p>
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
      aria-label={`${t.windowsTitle} ${dateBadge}: ${windows.recommendation.reason}`}
    >
      <div className="windows-head">
        <div>
          <p className="section-kicker">{t.windowsTitle} · {dateBadge}</p>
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

      <div className="windows-bars" role="group" aria-label={`${t.windowsTitle}, ${windows.departures.length} departures`}>
        {windows.departures.map((dep) => {
          const isBest = bestUtc === dep.departureUtc
          const pct = Math.max(4, Math.round((dep.reducedVisibilityM / maxExposureM) * 100))
          const band = dominantBand(dep.byBandM)
          const timeShort = formatIst(dep.departureUtc, language).replace(/.*,\s*/, '').replace(' IST', '')
          const localVal = utcToIstLocal(dep.departureUtc)
          return (
            <button
              type="button"
              className={`windows-bar-col${isBest ? ' is-best' : ''}`}
              key={dep.departureUtc}
              title={`${dep.departureIstLabel} · ${t.windowsReducedLabel}: ${formatKm(dep.reducedVisibilityM, language)} · ${t.windowsLowerLabel}: ${formatKm(dep.lowerVisibilityM, language)}`}
              aria-label={`${dep.departureIstLabel}: ${formatKm(dep.reducedVisibilityM, language)}`}
              onClick={() => onSelectTime?.(localVal)}
            >
              <span className="windows-bar-val mono-num">{formatKm(dep.reducedVisibilityM, language)}</span>
              <div className="windows-bar-track">
                <div
                  className="windows-bar-fill"
                  style={{
                    height: `${pct}%`,
                    backgroundImage: `url("${ditherDataUrl(band)}")`,
                  }}
                />
              </div>
              <span className="windows-bar-time mono-num">{timeShort}</span>
            </button>
          )
        })}
      </div>
    </section>
  )
}
