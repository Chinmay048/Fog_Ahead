import { lazy, Suspense, useEffect, useState } from 'react'
import type { AnalyzeResponse } from '@fogahead/contracts'
import { copy, type Language } from './i18n'
import { ModeToggle, type AppMode } from './components/ModeToggle'
import { TimePresets, type TimePresetKey } from './components/TimePresets'
import { LocationCombobox } from './components/LocationCombobox'
import { locations, popularCorridors } from './config/locations'
import { analyze, ApiRequestError, loadFixture } from './services/analyzeApi'
import { VerdictCard } from './components/VerdictCard'
import { TechnicalDetails } from './components/TechnicalDetails'
import { FogStrip } from './components/FogStrip'
import { HeroDitherBanner } from './components/HeroDitherBanner'
import { WindowsChart } from './components/WindowsChart'
import { bandLabel, buildBandBreakdown, formatKm, verdictLabel } from './lib/bands'
import { ditherDataUrl } from './lib/dither'
import { shouldSuppressComparison, summarizeVisibilityContrast } from './lib/comparison'
import { formatIst } from './lib/format'
import { IST_OFFSET_MS, defaultDepartureLocals, departureValidation, istLocalToUtc, utcToIstLocal, type DepartureValidationCode } from './lib/departure'
import { roundBandKilometres } from './lib/rounding'
import { canShowCompareResults, parseAppSearch, serializeAppSearch, shareOrCopy, visibleDepartures } from './lib/urlState'
import './App.css'

const RouteMap = lazy(async () => {
  const module = await import('./components/RouteMap')
  return { default: module.RouteMap }
})

type LoadState = 'empty' | 'loading' | 'ready' | 'error'

const placeIds = locations.map((place) => place.id)

function readInitialState() {
  const [defaultA, defaultB] = defaultDepartureLocals()
  const visited = Boolean(localStorage.getItem('fogahead-visited'))
  if (!visited) localStorage.setItem('fogahead-visited', '1')
  const storedLang = localStorage.getItem('fogahead-lang') === 'hi' ? 'hi' : 'en'
  const storedMode = localStorage.getItem('fogahead-mode') === 'compare' ? 'compare' : 'single'
  return parseAppSearch(window.location.search, placeIds, {
    mode: visited ? storedMode : 'single',
    origin: locations[0].id,
    dest: locations[1].id,
    time: defaultA,
    timeB: defaultB,
    lang: storedLang,
  })
}

function App() {
  const initial = readInitialState()
  const [language, setLanguage] = useState<Language>(initial.lang)
  const [mode, setMode] = useState<AppMode>(initial.mode)
  const [origin, setOrigin] = useState(initial.origin)
  const [destination, setDestination] = useState(initial.dest)
  const [departureA, setDepartureA] = useState(initial.time)
  const [departureB, setDepartureB] = useState(initial.timeB)
  const [data, setData] = useState<AnalyzeResponse | null>(null)
  const [resultMode, setResultMode] = useState<AppMode | null>(null)
  const [state, setState] = useState<LoadState>('empty')
  const [error, setError] = useState('')
  const [selectedDeparture, setSelectedDeparture] = useState(0)
  const [forecastWindow, setForecastWindow] = useState<{ from: string; to: string } | null>(null)
  const [shareStatus, setShareStatus] = useState<'idle' | 'copied'>('idle')
  const t = copy[language]
  const demoEnabled = new URLSearchParams(window.location.search).get('demo') === '1' || import.meta.env.VITE_ENABLE_DEMO === 'true'
  const showCompareResults = canShowCompareResults(mode, resultMode)
  const shownDepartures = data ? visibleDepartures(data.departures, mode, resultMode) : []
  const showResults = state === 'ready' && data && (mode === 'single' || showCompareResults)

  useEffect(() => {
    localStorage.setItem('fogahead-lang', language)
    document.documentElement.lang = language
    document.title = t.pageTitle
    const description = document.querySelector('meta[name="description"]')
    if (description) description.setAttribute('content', t.pageDescription)
  }, [language, t.pageDescription, t.pageTitle])

  useEffect(() => {
    const next = serializeAppSearch({
      demo: demoEnabled,
      mode,
      origin,
      dest: destination,
      time: departureA,
      timeB: departureB,
      lang: language,
    })
    if (`${window.location.pathname}${window.location.search}` !== `${window.location.pathname}${next}`) {
      window.history.replaceState(null, '', `${window.location.pathname}${next}`)
    }
  }, [demoEnabled, departureA, departureB, destination, language, mode, origin])

  const changeMode = (nextMode: AppMode) => {
    setMode(nextMode)
    localStorage.setItem('fogahead-mode', nextMode)
    setSelectedDeparture(0)
  }

  const applyPreset = (preset: TimePresetKey) => {
    const now = new Date()
    let target = now
    if (preset === 'tomorrow-630' || preset === 'tomorrow-1000') {
      const istTomorrow = new Date(now.getTime() + IST_OFFSET_MS)
      istTomorrow.setUTCDate(istTomorrow.getUTCDate() + 1)
      istTomorrow.setUTCHours(preset === 'tomorrow-630' ? 6 : 10, preset === 'tomorrow-630' ? 30 : 0, 0, 0)
      target = new Date(istTomorrow.getTime() - IST_OFFSET_MS)
    }
    setDepartureA(utcToIstLocal(target.toISOString()))
  }

  const validationMessage = (code: DepartureValidationCode | null) => {
    if (!code) return ''
    if (code === 'invalid') return t.invalidDeparture
    if (code === 'identical') return t.identicalDepartures
    if (code === 'too_past') return t.departureTooPast
    return t.departureTooFuture
  }

  const run = async (fixture?: 'mock' | 'partial', overrideDepA?: string) => {
    const depA = overrideDepA ?? departureA
    if (!fixture) {
      const validation = mode === 'compare'
        ? departureValidation(depA, departureB)
        : istLocalToUtc(depA) ? null : 'invalid'
      if (validation) {
        setError(validationMessage(validation))
        setState('error')
        return
      }
    }
    setState('loading')
    setError('')
    try {
      let result: AnalyzeResponse
      if (fixture) {
        result = await loadFixture(fixture)
      } else {
        const a = istLocalToUtc(depA)!
        const b = mode === 'compare' ? istLocalToUtc(departureB)! : new Date(Date.parse(a) + 60 * 60 * 1000).toISOString()
        result = await analyze({
          schemaVersion: '1.0', originId: origin, destinationId: destination,
          departures: [a, b],
        })
      }
      setData(result)
      setResultMode(mode)
      setForecastWindow({
        from: result.forecast.validFromUtc ? utcToIstLocal(result.forecast.validFromUtc) : '',
        to: result.forecast.validToUtc ? utcToIstLocal(result.forecast.validToUtc) : '',
      })
      setState('ready')
      setSelectedDeparture(0)
    } catch (reason) {
      const code = reason instanceof ApiRequestError ? reason.code : 'server'
      const messages = {
        timeout: t.apiTimeout, network: t.apiNetwork, not_configured: t.apiNotConfigured, server: t.apiServer, invalid_response: t.apiInvalidResponse,
      }
      setError(messages[code])
      setState('error')
    }
  }

  const handleSelectSweepTime = (istLocal: string) => {
    setDepartureA(istLocal)
    void run(undefined, istLocal)
  }

  const runQuickCompare = async () => {
    const now = new Date()
    const istBase = new Date(now.getTime() + IST_OFFSET_MS)
    istBase.setUTCDate(istBase.getUTCDate() + 1)
    const ymd = istBase.toISOString().slice(0, 10)
    const aLocal = `${ymd}T06:30`
    const bLocal = `${ymd}T10:00`
    const aUtc = istLocalToUtc(aLocal)!
    const bUtc = istLocalToUtc(bLocal)!
    setMode('compare')
    localStorage.setItem('fogahead-mode', 'compare')
    setDepartureA(aLocal)
    setDepartureB(bLocal)
    setState('loading')
    setError('')
    try {
      const result = await analyze({
        schemaVersion: '1.0',
        originId: origin,
        destinationId: destination,
        departures: [aUtc, bUtc],
      })
      setData(result)
      setResultMode('compare')
      setForecastWindow({
        from: result.forecast.validFromUtc ? utcToIstLocal(result.forecast.validFromUtc) : '',
        to: result.forecast.validToUtc ? utcToIstLocal(result.forecast.validToUtc) : '',
      })
      setState('ready')
      setSelectedDeparture(0)
    } catch (reason) {
      const code = reason instanceof ApiRequestError ? reason.code : 'server'
      const messages = {
        timeout: t.apiTimeout, network: t.apiNetwork, not_configured: t.apiNotConfigured, server: t.apiServer, invalid_response: t.apiInvalidResponse,
      }
      setError(messages[code])
      setState('error')
    }
  }

  const runRecorded = async () => {
    const aUtc = istLocalToUtc(departureA) ?? new Date().toISOString()
    const bUtc = new Date(Date.parse(aUtc) + 3.5 * 3_600_000).toISOString()
    setOrigin('delhi-kashmere-gate')
    setDestination('agra-fort')
    setMode('compare')
    localStorage.setItem('fogahead-mode', 'compare')
    setState('loading')
    setError('')
    try {
      const result = await analyze({
        schemaVersion: '1.0',
        originId: 'delhi-kashmere-gate',
        destinationId: 'agra-fort',
        departures: [aUtc, bUtc],
        dataMode: 'recorded',
      })
      setData(result)
      setResultMode('compare')
      setForecastWindow(null)
      setState('ready')
      setSelectedDeparture(0)
    } catch (reason) {
      const code = reason instanceof ApiRequestError ? reason.code : 'server'
      const messages = {
        timeout: t.apiTimeout, network: t.apiNetwork, not_configured: t.apiNotConfigured, server: t.apiServer, invalid_response: t.apiInvalidResponse,
      }
      setError(messages[code])
      setState('error')
    }
  }

  const shareResults = async () => {
    const url = `${window.location.origin}${window.location.pathname}${serializeAppSearch({
      demo: demoEnabled,
      mode,
      origin,
      dest: destination,
      time: departureA,
      timeB: departureB,
      lang: language,
    })}`
    try {
      const outcome = await shareOrCopy(url, t.pageTitle, t.shareText)
      if (outcome === 'copied') {
        setShareStatus('copied')
        window.setTimeout(() => setShareStatus('idle'), 2000)
      }
    } catch {
      /* user cancelled share */
    }
  }

  const selected = shownDepartures[selectedDeparture]
  const suppressed = data ? shouldSuppressComparison(data) : false
  const visibilityContrast = data ? summarizeVisibilityContrast(data, language) : null
  const km = (metres: number) => formatKm(metres, language)
  const validation = mode === 'compare'
    ? departureValidation(departureA, departureB)
    : istLocalToUtc(departureA) ? null : 'invalid'
  const windowError = forecastWindow && (departureA < forecastWindow.from || departureA > forecastWindow.to ||
    (mode === 'compare' && (departureB < forecastWindow.from || departureB > forecastWindow.to)))
    ? t.outOfRange : ''
  const formError = windowError || validationMessage(validation)

  const topBar = (
    <div className="hero-top-row">
      <a className="brand" href="#top" aria-label={t.homeAria}>
        <svg className="brand-svg" width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="2" y="2" width="20" height="20" rx="5" stroke="currentColor" strokeWidth="1.5" />
          <line x1="6" y1="9" x2="18" y2="9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          <line x1="6" y1="13" x2="14" y2="13" stroke="#0D9488" strokeWidth="1.5" strokeLinecap="round" />
          <line x1="6" y1="17" x2="11" y2="17" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeDasharray="1.5 2.5" />
        </svg>
        <span>FogAhead</span>
      </a>
      <div className="lang-pill" role="group" aria-label={language === 'en' ? t.viewHindi : t.viewEnglish}>
        <button
          type="button"
          className={language === 'en' ? 'active' : ''}
          aria-pressed={language === 'en'}
          onClick={() => setLanguage('en')}
        >
          EN
        </button>
        <button
          type="button"
          className={language === 'hi' ? 'active' : ''}
          aria-pressed={language === 'hi'}
          onClick={() => setLanguage('hi')}
        >
          हिन्दी
        </button>
      </div>
    </div>
  )

  return (
    <div className="app-shell">
      <HeroDitherBanner
        eyebrow={t.brandEyebrow}
        headline={t.title}
        subtitle={t.subtitle}
        topBar={topBar}
        illustrativeLabel={t.illustrativeLabel}
        legendKeys={[
          { band: 'ge5000', label: t.heroClearKey },
          { band: 'm1000_5000', label: t.heroMistKey },
          { band: 'lt200', label: t.heroFogKey },
          { band: 'unknown', label: t.heroUnknownKey },
        ]}
      />

      <main id="top" className="main-flow">
        <section className="controls-panel" aria-label={t.title}>
          <div className="controls-dock-head">
            <ModeToggle mode={mode} language={language} onChange={changeMode} labels={{ singleMode: t.singleMode, compareMode: t.compareMode }} />
            <div className="corridor-chips" aria-label={t.popularCorridors}>
              {popularCorridors.map((corridor) => {
                const isActive = origin === corridor.originId && destination === corridor.destinationId
                return (
                  <button
                    type="button"
                    key={corridor.label}
                    className={isActive ? 'active' : ''}
                    onClick={() => { setOrigin(corridor.originId); setDestination(corridor.destinationId) }}
                  >
                    {corridor.label}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="controls-dock-main">
            <div className="route-pair">
              <LocationCombobox label={t.from} places={locations} value={origin} onChange={setOrigin} />
              <button
                className="swap-button"
                type="button"
                aria-label={t.swap}
                onClick={() => { setOrigin(destination); setDestination(origin) }}
              >
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.25" aria-hidden="true">
                  <path d="M3 5h10M10.5 2.5L13 5l-2.5 2.5M13 11H3M5.5 8.5L3 11l2.5 2.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
              <LocationCombobox label={t.to} places={locations} value={destination} onChange={setDestination} />
            </div>

            <div className="time-controls-group">
              <div className="time-grid">
                <label>
                  <span>{mode === 'single' ? t.departure : t.departureA}</span>
                  <div className="time-input-wrap">
                    <input type="datetime-local" min={forecastWindow?.from || undefined} max={forecastWindow?.to || undefined} value={departureA} onChange={(e) => setDepartureA(e.target.value)} />
                    <span className="ist-inline">{t.istLabel}</span>
                  </div>
                </label>
                {mode === 'compare' && (
                  <label>
                    <span>{t.departureB}</span>
                    <div className="time-input-wrap">
                      <input type="datetime-local" min={forecastWindow?.from || undefined} max={forecastWindow?.to || undefined} value={departureB} onChange={(e) => setDepartureB(e.target.value)} />
                      <span className="ist-inline">{t.istLabel}</span>
                    </div>
                  </label>
                )}
              </div>
              <TimePresets labels={{ tomorrow630: t.tomorrow630, tomorrow1000: t.tomorrow1000, now: t.now, presets: t.departurePresets }} onPreset={applyPreset} />
            </div>

            <button className="primary" type="button" disabled={state === 'loading' || Boolean(formError)} onClick={() => void run()}>{state === 'loading' ? t.loading : t.analyze}</button>
          </div>

          {formError && <p className="form-error" role="alert">{formError}</p>}
          {demoEnabled && <div className="samples"><span>{t.samples}</span><button type="button" onClick={() => void run('mock')}>{t.mock}</button><button type="button" onClick={() => void run('partial')}>{t.partial}</button></div>}
        </section>

        {state === 'empty' && (
          <section className="empty-prompt-card" aria-label={t.noData}>
            <svg className="empty-horizon-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.25" aria-hidden="true">
              <path d="M3 16h18M7 16l3.5-8M17 16l-3.5-8M12 16v-3m0-3V8" strokeLinecap="round" />
            </svg>
            <div className="empty-prompt-body">
              <p>{t.noData}</p>
              <div className="empty-prompt-actions">
                <button type="button" className="secondary-btn" onClick={() => void runQuickCompare()}>{t.quickCompare}</button>
                <button type="button" className="secondary-btn" onClick={() => void runRecorded()}>{t.quickRecorded}</button>
                {demoEnabled && (
                  <button type="button" className="text-link-btn" onClick={() => void run('partial')}>{t.partialExampleLink}</button>
                )}
              </div>
            </div>
          </section>
        )}
        {state === 'loading' && <section className="state-panel" aria-live="polite"><div className="spinner" /><h2>{t.loading}</h2></section>}
        {state === 'error' && (
          <section className="state-panel error-panel" role="alert">
            <h2>{t.unable}</h2>
            <p>{error}</p>
            <div className="error-actions">
              <button type="button" className="primary-retry-btn" onClick={() => void run()}>{t.retry}</button>
              <button type="button" className="secondary-btn" onClick={() => void runRecorded()}>{t.quickRecorded}</button>
              {demoEnabled && <button type="button" className="text-link-btn" onClick={() => void run('partial')}>{t.seePartialExample}</button>}
            </div>
          </section>
        )}
        {mode === 'compare' && resultMode === 'single' && state === 'ready' && (
          <section className="state-panel" role="status"><h2>{t.reanalyzeToCompare}</h2></section>
        )}

        {showResults && data && (
          <section className="results">
            {/* Row 1: VerdictCard + WindowsChart */}
            <div className={`results-row-1${data.dataMode === 'live' ? '' : ' single-col'}`}>
              <VerdictCard
                data={data}
                departureIndex={selectedDeparture}
                language={language}
                onShare={() => void shareResults()}
                shareStatus={shareStatus}
                onLoadRecorded={() => void runRecorded()}
                onLoadPartial={demoEnabled ? () => void run('partial') : undefined}
              />
              <WindowsChart
                data={data}
                dateIst={departureA.slice(0, 10)}
                language={language}
                onSelectTime={handleSelectSweepTime}
              />
            </div>

            {/* Row 2: Full-width Hero FogStrip */}
            <FogStrip data={data} departures={shownDepartures} language={language} onSelectDeparture={setSelectedDeparture} />

            {/* Row 3: 2-column balanced RouteMap + Map Legend */}
            <div className="workspace-grid">
              <div className="map-column">
                <div className="map-column-head">
                  <h2 className="map-heading">{t.routeMap}</h2>
                  {shownDepartures.length > 1 && (
                    <div className="departure-tabs" role="tablist" aria-label={t.comparison}>
                      {shownDepartures.map((d, i) => (
                        <button
                          key={d.departureUtc}
                          role="tab"
                          aria-selected={selectedDeparture === i}
                          className={selectedDeparture === i ? 'active' : ''}
                          type="button"
                          onClick={() => setSelectedDeparture(i)}
                        >
                          {i === 0 ? t.departureA : t.departureB}
                          <b className="mono-num">{formatIst(d.departureUtc, language)}</b>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <Suspense fallback={<div className="map-skeleton" role="status" aria-label={t.loadingMap} />}>
                  <RouteMap
                    data={data}
                    departureIndex={selectedDeparture}
                    language={language}
                    badgeLabel={`${mode === 'single' ? t.departure : selectedDeparture === 0 ? t.departureA : t.departureB} · ${formatIst(shownDepartures[selectedDeparture].departureUtc, language)}`}
                  />
                </Suspense>
              </div>

              <aside className="workspace-side" aria-live="polite">
                {selected && (
                  <div className="insight-column">
                    <div className="insight-header">
                      <div>
                        <p className="section-kicker">{t.legend}</p>
                        <h2>{mode === 'single' ? t.departure : selectedDeparture === 0 ? t.departureA : t.departureB}</h2>
                      </div>
                      <div className="coverage-badge">
                        <span>{t.coverage}</span>
                        <strong className="mono-num">{Math.round(selected.totals.coverage * 100)}%</strong>
                      </div>
                    </div>
                    <div className="coverage-track"><i style={{ width: `${selected.totals.coverage * 100}%` }} /></div>

                    <div className="metric-grid">
                      <div><span>{t.lower}</span><b className="mono-num">{km(selected.totals.lowerVisibilityM)}</b></div>
                      {(selected.totals.unknownM ?? 0) > 0 && <div><span>{t.noForecastData}</span><b className="mono-num">{km(selected.totals.unknownM)}</b></div>}
                      <div><span>{t.arrival}</span><b className="mono-num">{formatIst(selected.arrivalUtc, language)}</b></div>
                    </div>

                    <div className="legend" aria-label={t.legend}>
                      {(() => {
                        const bands = ['lt200', 'm200_500', 'm500_1000', 'm1000_5000', 'ge5000', 'unknown'] as const
                        const labels = {
                          lt200: [t.veryDenseFog, t.under200Secondary],
                          m200_500: [t.denseFog, t.m200Secondary],
                          m500_1000: [t.moderateFog, t.m500Secondary],
                          m1000_5000: [t.lightHaze, t.m1000Secondary],
                          ge5000: [t.clear, t.over5000Secondary],
                          unknown: [t.noForecastData, t.unknown],
                        } as const
                        const values = bands.map((band) => selected.totals.byBandM[band])
                        const rounded = roundBandKilometres(values)
                        return bands.map((band, i) => (
                          <div className="legend-row" key={band}>
                            <span className="legend-swatch-wrap">
                              <i className={`band ${band}`} style={{ backgroundImage: `url("${ditherDataUrl(band)}")` }} />
                              <span>
                                <b>{labels[band][0]}</b>
                                <small className="mono-num">{labels[band][1]}</small>
                              </span>
                            </span>
                            <b className="mono-num legend-km">{km(rounded[i] * 100)}</b>
                          </div>
                        ))
                      })()}
                    </div>
                    {(selected.totals.unknownM ?? 0) > 0 && <p className="unknown-warning">{t.unknownsAreNotGood}</p>}
                  </div>
                )}
              </aside>
            </div>

            {showCompareResults && <section className="comparison">
              <h2>{t.comparison}</h2>
              {suppressed ? <div className="suppressed"><strong>{t.suppress}</strong><p>{t.suppressHelp}</p></div> : (
                <div className="comparison-cards">
                  {shownDepartures.map((d, i) => {
                    const recommended = (data.comparison.verdict === 'A_lower_forecast_exposure' && i === 0) || (data.comparison.verdict === 'B_lower_forecast_exposure' && i === 1)
                    const breakdown = buildBandBreakdown(d.totals.byBandM, d.totals.totalM, language)
                    const summary = visibilityContrast?.departures[i]
                    return <article className={recommended ? 'recommended' : ''} key={d.departureUtc}>
                      <div className="card-heading"><p>{i === 0 ? t.departureA : t.departureB}</p>{recommended && <strong>{t.recommended}</strong>}</div>
                      <b className="card-time mono-num">{formatIst(d.departureUtc, language)}</b>
                      <dl><div><dt>{t.lower}</dt><dd className="mono-num">{km(d.totals.lowerVisibilityM)}</dd></div><div><dt>{t.coverage}</dt><dd className="mono-num">{Math.round(d.totals.coverage * 100)}%</dd></div>{d.totals.unknownM > 0 && <div><dt>{t.noForecastData}</dt><dd className="mono-num">{km(d.totals.unknownM)}</dd></div>}</dl>
                      <span className="below-text">{km((summary?.below1Km ?? 0) * 1000)} {t.below}</span>
                      <span className="below-text">{km((summary?.at1To5Km ?? 0) * 1000)} {t.at1To5} ({summary?.at1To5Pct ?? 0}%)</span>
                      <div className="band-bar" role="img" aria-label={`${i === 0 ? t.departureA : t.departureB}: ${t.bandBreakdown}`}>
                        {breakdown.filter((row) => row.pct > 0).map((row) => (
                          <span key={row.band} className={`band-seg band-${row.band}`} style={{ width: `${row.pct}%`, backgroundImage: `url("${ditherDataUrl(row.band)}")` }} title={`${bandLabel(row.band, language)}: ${row.kmText} (${row.pct}%)`} />
                        ))}
                      </div>
                      <table className="band-table" aria-label={t.bandBreakdown}>
                        <thead><tr><th>{t.bandHeader}</th><th>{t.distanceHeader}</th><th>{t.shareHeader}</th></tr></thead>
                        <tbody>
                          {breakdown.map((row) => (
                            <tr key={row.band}>
                              <td><i className={`band-dot band-${row.band}`} style={{ backgroundImage: `url("${ditherDataUrl(row.band)}")` }} aria-hidden="true" />{bandLabel(row.band, language)}</td>
                              <td className="mono-num">{row.kmText}</td>
                              <td className="mono-num">{row.pct}%</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </article>
                  })}
                </div>
              )}
              {!suppressed && visibilityContrast && (
                <>
                  {visibilityContrast.headline && <p className="comparison-headline">{visibilityContrast.headline}</p>}
                  {(data.comparison.verdict === 'no_material_difference' || data.comparison.reasons[0]) && (
                    <p className="comparison-summary">
                      {data.comparison.verdict === 'no_material_difference'
                        ? t.noDenseFogDiff
                        : (language === 'hi' ? verdictLabel(data.comparison.verdict, 'hi') : data.comparison.reasons[0])}
                    </p>
                  )}
                </>
              )}
            </section>}

            {/* Row 4: Technical details + single muted honesty strip */}
            <TechnicalDetails data={data} language={language} />
            <p className="honesty-strip">{t.honestyStrip}</p>
          </section>
        )}
      </main>
      <footer className="powered-footer site-footer">
        <span>{t.poweredBy}</span>
      </footer>
    </div>
  )
}

export default App
