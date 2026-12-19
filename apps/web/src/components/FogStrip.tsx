import { useMemo, useState } from 'react'
import { AlertTriangle, Check, CloudFog, HelpCircle, SunDim } from 'lucide-react'
import type { AnalyzeResponse, DepartureResult, SegmentBand } from '@fogahead/contracts'
import { copy, type Language } from '../i18n'
import { BAND_COLORS, bandLabel, formatKm, formatVisibility } from '../lib/bands'
import { formatIst } from '../lib/format'

interface Props {
  data: AnalyzeResponse
  departures: DepartureResult[]
  language: Language
  selectedDeparture?: number
  selectedSegmentId?: string | null
  onSelectDeparture?: (index: number) => void
  onSelectSegment?: (segmentId: string) => void
}

interface HoveredInfo {
  rowIndex: number
  segmentIndex: number
}

const BANDS: readonly SegmentBand[] = ['lt200', 'm200_500', 'm500_1000', 'm1000_5000', 'ge5000', 'unknown']

function bandPatternClass(band: SegmentBand): string {
  if (band === 'ge5000') return 'pat-clear'
  if (band === 'm1000_5000') return 'pat-hazy'
  if (band === 'm500_1000') return 'pat-fog'
  if (band === 'm200_500' || band === 'lt200') return 'pat-dense'
  return 'pat-unknown'
}

export function FogStrip({
  data,
  departures,
  language,
  selectedDeparture = 0,
  selectedSegmentId,
  onSelectDeparture,
  onSelectSegment,
}: Props) {
  const [hovered, setHovered] = useState<HoveredInfo | null>(null)
  const [sheetOpen, setSheetOpen] = useState(false)
  const t = copy[language]
  const totalM = Math.max(data.route.totalDistanceM, 1)
  const totalKm = Math.round(totalM / 1000)

  const ticks = useMemo(() => {
    const step = totalKm > 350 ? 100 : 50
    const out: Array<{ km: number; pct: number; isEnd?: boolean }> = [{ km: 0, pct: 0 }]
    for (let km = step; km < totalKm; km += step) {
      const pct = (km / totalKm) * 100
      if (100 - pct >= 12) out.push({ km, pct })
    }
    out.push({ km: totalKm, pct: 100, isEnd: true })
    return out
  }, [totalKm])

  const safeDepIdx = selectedDeparture >= 0 && selectedDeparture < departures.length ? selectedDeparture : 0
  const selectedIndex = selectedSegmentId
    ? data.route.segments.findIndex((s) => s.id === selectedSegmentId)
    : -1
  const activeHover = hovered
    ?? (selectedIndex >= 0 ? { rowIndex: safeDepIdx, segmentIndex: selectedIndex } : null)
    ?? (departures.length > 0 && data.route.segments.length > 0 ? { rowIndex: safeDepIdx, segmentIndex: 0 } : null)
  const seg = activeHover ? data.route.segments[activeHover.segmentIndex] : undefined
  const activeDep = activeHover ? departures[activeHover.rowIndex] : undefined
  const assessment = activeDep && seg
    ? activeDep.assessments.find((a) => a.segmentId === seg.id)
    : undefined
  const isCompare = departures.length > 1
  const activeRowTag = activeHover ? (activeHover.rowIndex === 0 ? 'A' : 'B') : 'A'

  const legendItems = [
    { key: 'clear', band: 'ge5000' as SegmentBand, label: t.clearLabel, pat: 'pat-clear', icon: <Check size={12} aria-hidden="true" /> },
    { key: 'hazy', band: 'm1000_5000' as SegmentBand, label: t.hazyLabel, pat: 'pat-hazy', icon: <SunDim size={12} aria-hidden="true" /> },
    { key: 'fog', band: 'm500_1000' as SegmentBand, label: t.fogLabel, pat: 'pat-fog', icon: <CloudFog size={12} aria-hidden="true" /> },
    { key: 'dense', band: 'lt200' as SegmentBand, label: t.denseFogLabel, pat: 'pat-dense', icon: <AlertTriangle size={12} aria-hidden="true" /> },
    { key: 'unknown', band: 'unknown' as SegmentBand, label: t.unknownLabel, pat: 'pat-unknown', icon: <HelpCircle size={12} aria-hidden="true" /> },
  ]

  const startKm = seg ? (seg.startM / 1000).toFixed(0) : '0'
  const endKm = seg ? (seg.endM / 1000).toFixed(0) : '0'
  const visibilityMetresText = assessment?.visibilityM !== null && assessment?.visibilityM !== undefined
    ? `${Math.round(assessment.visibilityM)} ${language === 'hi' ? 'मीटर' : 'm'} (${formatVisibility(assessment.visibilityM, language)})`
    : formatVisibility(null, language)

  return (
    <section className="strip-section" aria-label={t.stripTitle}>
      <div className="section-head-row">
        <h3>{t.stripTitle}</h3>
        <span className="strip-hint">{t.stripHint}</span>
      </div>

      <div className="timeline-rows" role="group" aria-label={t.stripTitle}>
        {departures.map((dep, rIdx) => {
          const rowTag = rIdx === 0 ? 'A' : 'B'
          const isRowSelected = rIdx === safeDepIdx
          return (
            <div className={`timeline-row${isRowSelected && isCompare ? ' is-selected-row' : ''}`} key={dep.departureUtc}>
              <div className="timeline-row-label">
                {isCompare && <span className="timeline-row-tag">{rowTag}</span>}
                <span className="tabular-num">{formatIst(dep.departureUtc, language)}</span>
              </div>
              <div className="timeline-track" role="list">
                {data.route.segments.map((segment, sIdx) => {
                  const segAssessment = dep.assessments.find((a) => a.segmentId === segment.id)
                  const band: SegmentBand = segAssessment?.band ?? 'unknown'
                  const widthPct = ((segment.endM - segment.startM) / totalM) * 100
                  const isActive = activeHover?.rowIndex === rIdx && activeHover?.segmentIndex === sIdx
                  return (
                    <button
                      key={segment.id}
                      type="button"
                      role="listitem"
                      className={`timeline-seg ${bandPatternClass(band)}${isActive ? ' is-active' : ''}`}
                      style={{
                        width: `${widthPct}%`,
                        backgroundColor: BAND_COLORS[band],
                      }}
                      aria-label={`${isCompare ? `${rowTag} · ` : ''}${(segment.startM / 1000).toFixed(0)}–${(segment.endM / 1000).toFixed(0)} km · ${bandLabel(band, language)} · ${formatVisibility(segAssessment?.visibilityM ?? null, language)}`}
                      onMouseEnter={() => setHovered({ rowIndex: rIdx, segmentIndex: sIdx })}
                      onFocus={() => setHovered({ rowIndex: rIdx, segmentIndex: sIdx })}
                      onClick={() => {
                        setHovered({ rowIndex: rIdx, segmentIndex: sIdx })
                        setSheetOpen(true)
                        onSelectDeparture?.(rIdx)
                        onSelectSegment?.(segment.id)
                      }}
                    />
                  )
                })}
              </div>
            </div>
          )
        })}

        <div className="timeline-axis" aria-hidden="true">
          {ticks.map((tick) => (
            <span
              key={tick.km}
              className={`timeline-tick tabular-num${tick.isEnd ? ' is-end' : ''}${tick.km === 0 ? ' is-start' : ''}`}
              style={tick.isEnd ? { right: 0 } : { left: `${tick.pct}%` }}
            >
              {tick.km} {language === 'hi' ? 'किमी' : 'km'}
            </span>
          ))}
        </div>
      </div>

      <ul className="compact-legend" aria-label={t.stripTitle}>
        {legendItems.map((item) => (
          <li key={item.key} className="legend-pill">
            <span className={`legend-swatch ${item.pat}`} style={{ backgroundColor: BAND_COLORS[item.band] }} aria-hidden="true" />
            <span className="legend-icon">{item.icon}</span>
            <span>{item.label}</span>
          </li>
        ))}
      </ul>

      {(sheetOpen || selectedSegmentId) && seg && assessment && activeDep && (
        <div className="stretch-panel" role="status" aria-live="polite">
          <div className="stretch-panel-head">
            <strong>
              {isCompare ? `${activeRowTag} · ` : ''}
              {startKm}–{endKm} {language === 'hi' ? 'किमी' : 'km'} · {bandLabel(BANDS.includes(assessment.band) ? assessment.band : 'unknown', language)}
            </strong>
            <button
              type="button"
              className="stretch-panel-close"
              aria-label={t.close}
              onClick={() => { setSheetOpen(false); setHovered(null) }}
            >
              ×
            </button>
          </div>
          <dl className="stretch-panel-dl">
            <div>
              <dt>{t.visibilityLabel}</dt>
              <dd className="tabular-num">{visibilityMetresText}</dd>
            </div>
            <div>
              <dt>{t.stretchArrivalLabel}</dt>
              <dd className="tabular-num">{formatIst(assessment.etaMidpointUtc, language)}</dd>
            </div>
            <div>
              <dt>{t.totalDistance}</dt>
              <dd className="tabular-num">{formatKm(seg.endM - seg.startM, language)}</dd>
            </div>
          </dl>
        </div>
      )}
    </section>
  )
}
