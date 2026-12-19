import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowUpDown, Share2, X } from 'lucide-react'
import type { AnalyzeResponse, PlacePoint } from '@fogahead/contracts'
import { copy, type Language } from './i18n'
import { ModeToggle, type AppMode } from './components/ModeToggle'
import { TimePresets, type TimePresetKey } from './components/TimePresets'
import { LocationCombobox } from './components/LocationCombobox'
import { localizePlaceName, locations, popularCorridors } from './config/locations'
import { analyze, ApiRequestError, loadFixture } from './services/analyzeApi'
import { VerdictCard } from './components/VerdictCard'
import { AlertSignup } from './components/AlertSignup'
import { FogStrip } from './components/FogStrip'
import { WindowsChart } from './components/WindowsChart'
import DitherFog from './components/DitherFog.jsx'
import { BAND_COLORS, bandLabel, buildBandBreakdown, formatKm } from './lib/bands'
import { shouldSuppressComparison } from './lib/comparison'
import { defaultIstDepartures, formatIst } from './lib/format'
import { IST_OFFSET_MS, departureValidation, istLocalToUtc, utcToIstLocal, type DepartureValidationCode } from './lib/departure'
import { canShowCompareResults, parseAppSearch, serializeAppSearch, shareOrCopy, visibleDepartures } from './lib/urlState'
import './App.css'

const RouteMap = lazy(async () => {
  const module = await import('./components/RouteMap')
  return { default: module.RouteMap }
})

type LoadState = 'empty' | 'loading' | 'ready' | 'error'

const placeIds = locations.map((place) => place.id)

function readInitialState() {
  const [defaultUtcA, defaultUtcB] = defaultIstDepartures()
  const defaultA = utcToIstLocal(defaultUtcA)
  const defaultB = utcToIstLocal(defaultUtcB)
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

function computePresetIstLocal(preset: TimePresetKey): string {
  const now = new Date()
  let target = now
  if (preset === 'tomorrow-630' || preset === 'tomorrow-1000') {
    const istTomorrow = new Date(now.getTime() + IST_OFFSET_MS)
    istTomorrow.setUTCDate(istTomorrow.getUTCDate() + 1)
    istTomorrow.setUTCHours(preset === 'tomorrow-630' ? 6 : 10, preset === 'tomorrow-630' ? 30 : 0, 0, 0)
    target = new Date(istTomorrow.getTime() - IST_OFFSET_MS)
  }
  return utcToIstLocal(target.toISOString())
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
  const [originPoint, setOriginPoint] = useState<PlacePoint | null>(null)
  const [destinationPoint, setDestinationPoint] = useState<PlacePoint | null>(null)
  const [state, setState] = useState<LoadState>('empty')
  const [error, setError] = useState('')
  const [selectedDeparture, setSelectedDeparture] = useState(0)
  const [selectedSegmentId, setSelectedSegmentId] = useState<string | null>(null)
  const [forecastWindow, setForecastWindow] = useState<{ from: string; to: string } | null>(null)
  const [shareStatus, setShareStatus] = useState<'idle' | 'copied'>('idle')
  const [demoOpen, setDemoOpen] = useState(false)
  const [demoBannerDismissed, setDemoBannerDismissed] = useState(false)
  const [reduceBgMotion, setReduceBgMotion] = useState(
    () => localStorage.getItem('reduceMotion') === '1',
  )
  const plannerRef = useRef<HTMLElement>(null)
  const resultsRef = useRef<HTMLElement>(null)
  const shouldScrollRef = useRef(false)
  const t = copy[language]
  const demoEnabled = new URLSearchParams(window.location.search).get('demo') === '1' || import.meta.env.DEV || import.meta.env.VITE_ENABLE_DEMO === 'true'
  const showCompareResults = canShowCompareResults(mode, resultMode)
  const shownDepartures = data ? visibleDepartures(data.departures, mode, resultMode) : []
  const showResults = state === 'ready' && data && (mode === 'single' || showCompareResults)
  const [minIstInput] = useState(() => utcToIstLocal(new Date(Date.now() - 3600 * 1000).toISOString()))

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

  useEffect(() => {
    if (showResults && shouldScrollRef.current && resultsRef.current) {
      shouldScrollRef.current = false
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      resultsRef.current.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' })
    }
  }, [showResults])

  const changeMode = (nextMode: AppMode) => {
    setMode(nextMode)
    localStorage.setItem('fogahead-mode', nextMode)
    setSelectedDeparture(0)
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
        setOrigin(result.origin.id)
        setDestination(result.destination.id)
        setDepartureA(utcToIstLocal(result.departures[0].departureUtc))
        setDepartureB(utcToIstLocal(result.departures[1].departureUtc))
        setDemoBannerDismissed(false)
      } else {
        const a = istLocalToUtc(depA)!
        const b = mode === 'compare' ? istLocalToUtc(departureB)! : new Date(Date.parse(a) + 60 * 60 * 1000).toISOString()
        result = await analyze({
          schemaVersion: '1.0',
          ...(originPoint ? { originPoint } : { originId: origin }),
          ...(destinationPoint ? { destinationPoint } : { destinationId: destination }),
          departures: [a, b],
        })
      }
      shouldScrollRef.current = !overrideDepA
      setData(result)
      setResultMode(mode)
      if (fixture || result.dataMode !== 'live') {
        setForecastWindow(null)
      } else {
        setForecastWindow({
          from: result.forecast.validFromUtc ? utcToIstLocal(result.forecast.validFromUtc) : '',
          to: result.forecast.validToUtc ? utcToIstLocal(result.forecast.validToUtc) : '',
        })
      }
      setState('ready')
      setSelectedDeparture(0)
      setSelectedSegmentId(null)
    } catch (reason) {
      if (reason instanceof ApiRequestError && reason.status === 400 && reason.detail) {
        setError(reason.detail)
        setState('error')
        return
      }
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

  const toggleReduceBgMotion = () => {
    setReduceBgMotion((prev) => {
      const next = !prev
      localStorage.setItem('reduceMotion', next ? '1' : '0')
      return next
    })
  }

  const scrollToPlanner = () => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    plannerRef.current?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' })
  }

  const selected = shownDepartures[selectedDeparture]
  const suppressed = data ? shouldSuppressComparison(data) : false
  const km = (metres: number) => formatKm(metres, language)
  const validation = mode === 'compare'
    ? departureValidation(departureA, departureB)
    : istLocalToUtc(departureA) ? null : 'invalid'
  const windowError = forecastWindow && (departureA < forecastWindow.from || departureA > forecastWindow.to ||
    (mode === 'compare' && (departureB < forecastWindow.from || departureB > forecastWindow.to)))
    ? t.outOfRange : ''
  const formError = windowError || validationMessage(validation)

  const routeOriginName = data ? localizePlaceName(data.origin.id, data.origin.name, language) : ''
  const routeDestName = data ? localizePlaceName(data.destination.id, data.destination.name, language) : ''

  return (
    <>
      <DitherFog
        animate={!reduceBgMotion}
        opacity={showResults ? 0.14 : 0.28}
      />
      <div className="app-shell">
      <header className="site-header">
        <div className="header-inner">
          <a className="brand" href="#top" aria-label={t.homeAria}>
            FogAhead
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
      </header>

      {showResults && data && data.dataMode !== 'live' && !demoBannerDismissed && (
        <div className="demo-banner" role="status">
          <span>{t.demoBanner}</span>
          <button
            type="button"
            className="demo-banner-close"
            aria-label={t.dismiss}
            onClick={() => setDemoBannerDismissed(true)}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      )}

      <main id="top" className="main-flow">
        <section ref={plannerRef} className="home-section" aria-labelledby="home-headline">
          <div className="home-hero">
            <h1 id="home-headline">{t.title}</h1>
            <p className="home-subtitle">{t.subtitle}</p>
          </div>

          <div className="planner-card">
            <div className="route-stack">
              <LocationCombobox
                label={t.from}
                places={locations}
                value={origin}
                selectedPoint={originPoint}
                onChange={(id) => { setOrigin(id); setOriginPoint(null) }}
                onSelectPoint={(pt) => { setOriginPoint(pt); setOrigin('') }}
                language={language}
              />
              <button
                className="swap-button"
                type="button"
                aria-label={t.swap}
                onClick={() => {
                  setOrigin(destination)
                  setDestination(origin)
                  setOriginPoint(destinationPoint)
                  setDestinationPoint(originPoint)
                }}
              >
                <ArrowUpDown size={16} aria-hidden="true" />
              </button>
              <LocationCombobox
                label={t.to}
                places={locations}
                value={destination}
                selectedPoint={destinationPoint}
                onChange={(id) => { setDestination(id); setDestinationPoint(null) }}
                onSelectPoint={(pt) => { setDestinationPoint(pt); setDestination('') }}
                language={language}
              />
            </div>

            <div className="corridor-block">
              <span className="field-label">{t.popularRoutes}</span>
              <div className="corridor-chips" aria-label={t.popularRoutes}>
                {popularCorridors.map((corridor) => {
                  const isActive = origin === corridor.originId && destination === corridor.destinationId
                  return (
                    <button
                      type="button"
                      key={corridor.label}
                      className={isActive ? 'active' : ''}
                      onClick={() => { setOrigin(corridor.originId); setDestination(corridor.destinationId); setOriginPoint(null); setDestinationPoint(null) }}
                    >
                      {language === 'hi' ? corridor.labelHi : corridor.label}
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="when-block">
              <div className="when-head">
                <span className="field-label">{t.whenLabel}</span>
                <span className="ist-note">{t.allTimesIst}</span>
              </div>
              <ModeToggle
                mode={mode}
                language={language}
                onChange={changeMode}
                labels={{ singleMode: t.singleMode, compareMode: t.compareMode }}
              />

              <div className="departure-block">
                <label className="departure-label" htmlFor="dep-a-input">
                  {mode === 'single' ? t.departure : t.departureA}
                </label>
                <input
                  id="dep-a-input"
                  className="datetime-input tabular-num"
                  type="datetime-local"
                  min={forecastWindow?.from || minIstInput}
                  max={forecastWindow?.to || undefined}
                  value={departureA}
                  onChange={(e) => setDepartureA(e.target.value)}
                />
                <TimePresets
                  labels={{ tomorrow630: t.tomorrow630, tomorrow1000: t.tomorrow1000, now: t.now, presets: t.departurePresets }}
                  onPreset={(preset) => setDepartureA(computePresetIstLocal(preset))}
                />
              </div>

              {mode === 'compare' && (
                <div className="departure-block">
                  <label className="departure-label" htmlFor="dep-b-input">
                    {t.departureB}
                  </label>
                  <input
                    id="dep-b-input"
                    className="datetime-input tabular-num"
                    type="datetime-local"
                    min={forecastWindow?.from || minIstInput}
                    max={forecastWindow?.to || undefined}
                    value={departureB}
                    onChange={(e) => setDepartureB(e.target.value)}
                  />
                  <TimePresets
                    labels={{ tomorrow630: t.tomorrow630, tomorrow1000: t.tomorrow1000, now: t.now, presets: t.departurePresets }}
                    onPreset={(preset) => setDepartureB(computePresetIstLocal(preset))}
                  />
                </div>
              )}
            </div>

            {formError && <p className="form-error" role="alert">{formError}</p>}

            <button
              className="primary-btn"
              type="button"
              disabled={state === 'loading' || Boolean(formError)}
              onClick={() => void run()}
            >
              {state === 'loading' ? t.loading : t.analyze}
            </button>
          </div>

          {demoEnabled && (
            <div className="demo-entry">
              <button type="button" className="demo-toggle-link" onClick={() => setDemoOpen((o) => !o)}>
                {t.tryDemo}
              </button>
              {demoOpen && (
                <div className="demo-options">
                  <button type="button" onClick={() => void run('mock')}>{t.mock}</button>
                  <button type="button" onClick={() => void run('partial')}>{t.partial}</button>
                </div>
              )}
            </div>
          )}
        </section>

        {state === 'loading' && (
          <section className="state-panel" aria-live="polite">
            <div className="spinner" />
            <p>{t.loading}</p>
          </section>
        )}

        {state === 'error' && (
          <section className="state-panel error-panel" role="alert">
            <h2>{t.unable}</h2>
            <p>{error}</p>
            <div className="error-actions">
              <button type="button" className="primary-btn" onClick={() => void run()}>{t.retry}</button>
            </div>
          </section>
        )}

        {mode === 'compare' && resultMode === 'single' && state === 'ready' && (
          <section className="state-panel" role="status">
            <p>{t.reanalyzeToCompare}</p>
          </section>
        )}

        {showResults && data && (
          <section ref={resultsRef} className="results-section" aria-label={t.forecast}>
            <div className="results-topbar">
              <button type="button" className="topbar-back-btn" onClick={scrollToPlanner} aria-label={t.backToPlanner}>
                <ArrowLeft size={18} aria-hidden="true" />
              </button>
              <span className="topbar-route">{routeOriginName} → {routeDestName}</span>
              <button type="button" className="topbar-share-btn" onClick={() => void shareResults()} aria-label={t.share}>
                <Share2 size={18} aria-hidden="true" />
              </button>
            </div>

            <div className="results-grid">
              <aside className="results-map-col">
                <div className="sticky-map-box">
                  <div className="map-head-row">
                    <h3>{t.routeMap}</h3>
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
                            {i === 0 ? t.optionA : t.optionB}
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
                      badgeLabel={`${shownDepartures.length > 1 ? `${selectedDeparture === 0 ? t.optionA : t.optionB} · ` : ''}${formatIst(shownDepartures[selectedDeparture].departureUtc, language)}`}
                      selectedSegmentId={selectedSegmentId}
                      onSelectSegment={setSelectedSegmentId}
                    />
                  </Suspense>
                </div>
              </aside>

              <div className="results-main-col">
                <VerdictCard
                  data={data}
                  departureIndex={selectedDeparture}
                  isCompare={showCompareResults}
                  language={language}
                />

                {selected && (
                  <AlertSignup data={data} departureIso={selected.departureUtc} />
                )}

                <hr className="section-rule" />

                <FogStrip
                  data={data}
                  departures={shownDepartures}
                  language={language}
                  selectedDeparture={selectedDeparture}
                  selectedSegmentId={selectedSegmentId}
                  onSelectDeparture={setSelectedDeparture}
                  onSelectSegment={setSelectedSegmentId}
                />

                <hr className="section-rule" />

                {selected && (
                  <details className="details-accordion">
                    <summary>{t.detailsTitle}</summary>
                    <dl className="details-meta-grid">
                      <div><dt>{t.selectedRoute}</dt><dd>{routeOriginName} → {routeDestName}</dd></div>
                      <div><dt>{t.totalDistance}</dt><dd className="tabular-num">{km(data.route.totalDistanceM)}</dd></div>
                      <div><dt>{t.departure}</dt><dd className="tabular-num">{formatIst(selected.departureUtc, language)}</dd></div>
                      <div><dt>{t.arrival}</dt><dd className="tabular-num">{formatIst(selected.arrivalUtc, language)}</dd></div>
                    </dl>
                    <table className="band-table" aria-label={t.detailsTitle}>
                      <tbody>
                        {buildBandBreakdown(selected.totals.byBandM, selected.totals.totalM, language).map((row) => (
                          <tr key={row.band}>
                            <td>
                              <span className="band-dot" style={{ backgroundColor: BAND_COLORS[row.band] }} aria-hidden="true" />
                              {bandLabel(row.band, language)}
                            </td>
                            <td className="tabular-num">{row.kmText}</td>
                            <td className="tabular-num">{row.pct}%</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </details>
                )}

                {showCompareResults && shownDepartures.length > 1 && (
                  <>
                    <hr className="section-rule" />
                    <section className="compare-section" aria-label={t.comparison}>
                      <h3>{t.comparison}</h3>
                      {suppressed ? (
                        <p className="compare-suppressed">{t.suppress} {t.suppressHelp}</p>
                      ) : (() => {
                        const [depA, depB] = shownDepartures
                        const fogA = depA.totals.lowerVisibilityM ?? 0
                        const fogB = depB.totals.lowerVisibilityM ?? 0
                        const hazyA = depA.totals.byBandM.m1000_5000 ?? 0
                        const hazyB = depB.totals.byBandM.m1000_5000 ?? 0
                        const clearA = depA.totals.byBandM.ge5000 ?? 0
                        const clearB = depB.totals.byBandM.ge5000 ?? 0
                        return (
                          <table className="compare-table">
                            <thead>
                              <tr>
                                <th scope="col" />
                                <th scope="col">
                                  <button type="button" className={`col-head-btn${selectedDeparture === 0 ? ' active' : ''}`} onClick={() => setSelectedDeparture(0)}>
                                    {t.optionA} ({formatIst(depA.departureUtc, language)})
                                  </button>
                                </th>
                                <th scope="col">
                                  <button type="button" className={`col-head-btn${selectedDeparture === 1 ? ' active' : ''}`} onClick={() => setSelectedDeparture(1)}>
                                    {t.optionB} ({formatIst(depB.departureUtc, language)})
                                  </button>
                                </th>
                              </tr>
                            </thead>
                            <tbody>
                              <tr>
                                <th scope="row">{t.fogKmCol}</th>
                                <td className="tabular-num">{km(fogA)}{fogA < fogB && <span className="better-tag"> · {t.better}</span>}</td>
                                <td className="tabular-num">{km(fogB)}{fogB < fogA && <span className="better-tag"> · {t.better}</span>}</td>
                              </tr>
                              <tr>
                                <th scope="row">{t.hazyKmCol}</th>
                                <td className="tabular-num">{km(hazyA)}{hazyA < hazyB && <span className="better-tag"> · {t.better}</span>}</td>
                                <td className="tabular-num">{km(hazyB)}{hazyB < hazyA && <span className="better-tag"> · {t.better}</span>}</td>
                              </tr>
                              <tr>
                                <th scope="row">{t.clearKmCol}</th>
                                <td className="tabular-num">{km(clearA)}{clearA > clearB && <span className="better-tag"> · {t.better}</span>}</td>
                                <td className="tabular-num">{km(clearB)}{clearB > clearA && <span className="better-tag"> · {t.better}</span>}</td>
                              </tr>
                              <tr>
                                <th scope="row">{t.arrivalCol}</th>
                                <td className="tabular-num">{formatIst(depA.arrivalUtc, language)}</td>
                                <td className="tabular-num">{formatIst(depB.arrivalUtc, language)}</td>
                              </tr>
                            </tbody>
                          </table>
                        )
                      })()}
                    </section>
                  </>
                )}

                {data.dataMode === 'live' && (
                  <>
                    <hr className="section-rule" />
                    <WindowsChart
                      data={data}
                      dateIst={departureA.slice(0, 10)}
                      language={language}
                      onSelectTime={handleSelectSweepTime}
                    />
                  </>
                )}
              </div>
            </div>

            <div className="mobile-sticky-bar">
              <button type="button" className="mobile-bar-secondary" onClick={scrollToPlanner}>
                {t.changeTime}
              </button>
              <button type="button" className="mobile-bar-primary" onClick={() => void shareResults()}>
                {shareStatus === 'copied' ? t.copied : t.share}
              </button>
            </div>
          </section>
        )}
      </main>

      <footer className="site-footer">
        <p className="footer-disclaimer">{t.disclaimer}</p>
        <p className="footer-credits">{t.credits}</p>
        <button
          type="button"
          className="footer-motion-toggle"
          aria-pressed={reduceBgMotion}
          onClick={toggleReduceBgMotion}
        >
          {t.reduceBgMotion}{reduceBgMotion ? ' ✓' : ''}
        </button>
      </footer>
    </div>
    </>
  )
}

export default App
