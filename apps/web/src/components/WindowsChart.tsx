import { useEffect, useState } from 'react'
import type { AnalyzeResponse, SegmentBand, WindowsResponse } from '@fogahead/contracts'
import { copy, type Language } from '../i18n'
import { BAND_COLORS, formatKm } from '../lib/bands'
import { IST_OFFSET_MS, utcToIstLocal } from '../lib/departure'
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
  }).format(new Date(ms))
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
    return null
  }

  const maxExposureM = Math.max(
    1,
    ...windows.departures.map((d) => d.reducedVisibilityM),
    windows.route.totalDistanceM * 0.25,
  )
  const bestUtc = windows.recommendation.bestDepartureUtc
  const minCoverage = 0.5

  return (
    <section
      className="windows-card"
      aria-label={`${t.windowsTitle} ${dateBadge}: ${windows.recommendation.reason}`}
    >
      <div className="windows-head">
        <div>
          <p className="section-kicker">{t.windowsTitle} · {dateBadge}</p>
          <h2>{windows.recommendation.status === 'no_material_difference' ? t.windowsNoDiff : windows.recommendation.reason}</h2>
          <p className="windows-metric-note">
            {t.windowsReducedLabel} · {language === 'hi' ? 'नीचे दी गई पट्टी पर क्लिक करके प्रस्थान चुनें' : 'Click any bar to inspect that departure'}
          </p>
        </div>
        {windows.recommendation.bestDepartureIstLabel && (
          <span className="windows-best-pill">
            {t.windowsBest}: <b className="tabular-num">{windows.recommendation.bestDepartureIstLabel}</b>
          </span>
        )}
      </div>

      {windows.recommendation.status === 'no_material_difference' && (
        <p className="windows-reason">{windows.recommendation.reason}</p>
      )}

      <div className="windows-rows" role="group" aria-label={`${t.windowsTitle}, ${windows.departures.length} departures`}>
        {(() => {
          const half = Math.ceil(windows.departures.length / 2)
          const rowSlices = [windows.departures.slice(0, half), windows.departures.slice(half)].filter((r) => r.length > 0)
          return rowSlices.map((rowDeps, rowIdx) => (
            <div className="windows-chart-frame" key={rowIdx}>
              <div className="windows-y-scale" aria-hidden="true">
                <span className="tabular-num">{formatKm(Math.round(maxExposureM), language)}</span>
                <span className="tabular-num">{formatKm(Math.round(maxExposureM / 2), language)}</span>
                <span className="tabular-num">0</span>
              </div>
              <div className="windows-bars">
                {rowDeps.map((dep) => {
                  const isBest = bestUtc === dep.departureUtc
                  const isUnavailable = dep.coverage < minCoverage || dep.coverage === 0
                  const isZero = !isUnavailable && dep.reducedVisibilityM === 0
                  const pct = isUnavailable
                    ? 0
                    : isZero
                      ? 0
                      : Math.max(5, Math.round((dep.reducedVisibilityM / maxExposureM) * 100))
                  const band = dominantBand(dep.byBandM)
                  const timeShort = formatIst(dep.departureUtc, language).replace(/.*,\s*/, '').replace(' IST', '')
                  const localVal = utcToIstLocal(dep.departureUtc)
                  const band1To5M = dep.byBandM.m1000_5000 ?? 0

                  return (
                    <button
                      type="button"
                      className={`windows-bar-col${isBest ? ' is-best' : ''}${isUnavailable ? ' is-unavailable' : ''}${isZero ? ' is-zero' : ''}`}
                      key={dep.departureUtc}
                      title={`${dep.departureIstLabel} · ${t.windowsReducedLabel}: ${isUnavailable ? t.unknownLabel : formatKm(dep.reducedVisibilityM, language)} (1–5 km: ${formatKm(band1To5M, language)}, ${t.windowsLowerLabel}: ${formatKm(dep.lowerVisibilityM, language)})`}
                      aria-label={`${dep.departureIstLabel}: ${isUnavailable ? t.unknownLabel : formatKm(dep.reducedVisibilityM, language)}`}
                      onClick={() => onSelectTime?.(localVal)}
                    >
                      <span className="windows-bar-val tabular-num">
                        {isUnavailable ? '—' : isZero ? '0' : `${Math.round(dep.reducedVisibilityM / 1000)}`}
                      </span>
                      <div className="windows-bar-track">
                        {isUnavailable ? (
                          <div className="windows-bar-unavailable" />
                        ) : isZero ? (
                          <div className="windows-bar-zero" />
                        ) : (
                          <div
                            className="windows-bar-fill"
                            style={{
                              height: `${pct}%`,
                              backgroundColor: BAND_COLORS[band],
                            }}
                          />
                        )}
                      </div>
                      <span className="windows-bar-time tabular-num">
                        {timeShort}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          ))
        })()}
      </div>
    </section>
  )
}
