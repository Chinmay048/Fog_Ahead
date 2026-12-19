import { useState } from 'react'
import type { AnalyzeResponse } from '@fogahead/contracts'
import { copy, type Language } from '../i18n'
import { formatKm } from '../lib/bands'
import { formatIst } from '../lib/format'
import { getVerdict } from '../lib/verdict'

interface Props {
  data: AnalyzeResponse
  departureIndex: number
  language: Language
}

const translations = {
  en: {
    verdict: 'Forecast summary',
    'Good to go': 'Mostly clear forecast',
    'Use caution': 'Patchy fog forecast',
    'Delay if you can': 'Dense fog forecast, consider another time',
    reducedLabel: 'reduced visibility (1 to 5 km)',
    clearLabel: 'clear (5 km+)',
    denseLine: 'below 1 km (fog)',
    noDenseLine: 'No fog (<1 km) forecast along route',
    coverageLimited: 'Forecast coverage is limited. Check official advisories before travel.',
    reasonClear: 'The forecast indicates no fog (<1 km) along this route. These are forecast estimates.',
    reasonCaution: 'The forecast indicates reduced visibility or patchy fog along this route. These are forecast estimates.',
    recordedBadge: 'Recorded capture',
    copied: 'Copied',
  },
  hi: {
    verdict: 'पूर्वानुमान सारांश',
    'Good to go': 'अधिकांशतः साफ़ पूर्वानुमान',
    'Use caution': 'छिट-पुट कोहरे का पूर्वानुमान',
    'Delay if you can': 'घने कोहरे का पूर्वानुमान, दूसरा समय चुनें',
    reducedLabel: 'कम दृश्यता (1 से 5 किमी)',
    clearLabel: 'साफ़ (5 किमी+)',
    denseLine: '1 किमी से कम (कोहरा)',
    noDenseLine: 'रास्ते पर कोहरा (<1 किमी) अनुमानित नहीं',
    coverageLimited: 'पूर्वानुमान कवरेज सीमित है। यात्रा से पहले आधिकारिक सलाह देखें।',
    reasonClear: 'पूर्वानुमान के अनुसार रास्ते पर कोहरा (<1 किमी) अपेक्षित नहीं है। यह पूर्वानुमान अनुमान है।',
    reasonCaution: 'पूर्वानुमान के अनुसार रास्ते पर कम दृश्यता या छिट-पुट कोहरा अपेक्षित है। यह पूर्वानुमान अनुमान है।',
    recordedBadge: 'रिकॉर्ड किया गया कैप्चर',
    copied: 'कॉपी हो गया',
  },
} as const

export function VerdictCard({ data, departureIndex, language }: Props) {
  const [copiedId, setCopiedId] = useState(false)
  const verdict = getVerdict(data, departureIndex)
  const vCopy = translations[language]
  const t = copy[language]
  const dep = data.departures[departureIndex]
  const reducedM = dep.totals.byBandM.m1000_5000 ?? 0
  const clearM = dep.totals.byBandM.ge5000 ?? 0
  const denseM = dep.totals.lowerVisibilityM ?? 0

  const providerLabel = data.forecast.provider === 'fixture'
    ? t.providerFixture
    : data.forecast.provider.toLowerCase().includes('open-meteo')
      ? t.providerOpenMeteo
      : data.forecast.provider

  const routeSourceLabel = data.route.source === 'amazon-location-routes-v2'
    ? 'Amazon Routes v2'
    : data.route.source === 'predefined'
      ? t.providerPredefined
      : data.route.source

  const copyRequestId = async () => {
    try {
      await navigator.clipboard.writeText(data.requestId)
      setCopiedId(true)
      window.setTimeout(() => setCopiedId(false), 1800)
    } catch {
      /* ignore clipboard errors */
    }
  }

  return (
    <section className={`verdict-card verdict-${verdict.level}`} aria-labelledby="verdict-heading">
      <div className="verdict-main">
        <div className="verdict-stat-row">
          <div className="verdict-headline-metric">
            <span className="verdict-kicker">{vCopy.verdict} · {vCopy[verdict.title as keyof typeof vCopy]}</span>
            <h2 id="verdict-heading" className="verdict-big-figure mono-num">
              <span>{formatKm(reducedM, language)}</span>
              <small>{vCopy.reducedLabel}</small>
              <span className="verdict-vs" aria-hidden="true">/</span>
              <span className="verdict-clear-fig">{formatKm(clearM, language)}</span>
              <small>{vCopy.clearLabel}</small>
            </h2>
          </div>
        </div>
        <p className={`verdict-dense-line${denseM > 0 ? ' is-dense' : ''}`}>
          <span className="mono-num">
            {denseM > 0 ? `${formatKm(denseM, language)} ${vCopy.denseLine}` : vCopy.noDenseLine}
          </span>
        </p>
        <p className="verdict-reason">
          {dep.totals.coverage >= 0.8
            ? (verdict.level === 'go' ? vCopy.reasonClear : vCopy.reasonCaution)
            : vCopy.coverageLimited}
        </p>
      </div>

      <div className="proof-bar" aria-label={t.dataSource}>
        <span className="proof-item mono-num">
          <span>ID: {data.requestId.slice(0, 12)}</span>
          <button
            type="button"
            className="proof-copy-btn"
            onClick={() => void copyRequestId()}
            aria-label={`${t.copyId}: ${data.requestId}`}
          >
            {copiedId ? vCopy.copied : t.copyId}
          </button>
        </span>
        <span className="proof-sep" aria-hidden="true">·</span>
        <span className="proof-item mono-num">{routeSourceLabel}</span>
        <span className="proof-sep" aria-hidden="true">·</span>
        <span className="proof-item mono-num">{providerLabel}</span>
        {data.dataMode === 'recorded' && (
          <>
            <span className="proof-sep" aria-hidden="true">·</span>
            <span className="proof-badge mono-num">
              {vCopy.recordedBadge}: {data.forecast.recordedProvenance?.capturedAtUtc ? formatIst(data.forecast.recordedProvenance.capturedAtUtc, language) : data.forecast.fetchedAtUtc}
            </span>
          </>
        )}
      </div>
    </section>
  )
}
