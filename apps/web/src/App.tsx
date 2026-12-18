import { lazy, Suspense, useState } from 'react'
import type { AnalyzeResponse } from '@fogahead/contracts'
import { copy } from './i18n'
import type { Language } from './i18n'
import { ModeToggle } from './components/ModeToggle'
import type { AppMode } from './components/ModeToggle'
import { TimePresets } from './components/TimePresets'
import { LocationCombobox } from './components/LocationCombobox'
import { locations, popularCorridors } from './config/locations'
import { analyze, ApiRequestError, loadFixture } from './services/analyzeApi'
import { VerdictCard } from './components/VerdictCard'
import { TechnicalDetails } from './components/TechnicalDetails'
import { formatIst } from './lib/format'
import { IST_OFFSET_MS, defaultDepartureLocals, departureValidation, istLocalToUtc, utcToIstLocal } from './lib/departure'
import { roundBandKilometres } from './lib/rounding'
import './App.css'

const RouteMap = lazy(async () => {
  const module = await import('./components/RouteMap')
  return { default: module.RouteMap }
})

type LoadState = 'empty' | 'loading' | 'ready' | 'error'

function App() {
  const [language, setLanguage] = useState<Language>('en')
  const [mode, setMode] = useState<AppMode>(() => {
    if (!localStorage.getItem('fogahead-visited')) {
      localStorage.setItem('fogahead-visited', '1')
      return 'single'
    }
    return localStorage.getItem('fogahead-mode') === 'compare' ? 'compare' : 'single'
  })
  const [origin, setOrigin] = useState(locations[0].id)
  const [destination, setDestination] = useState(locations[1].id)
  const [initialDepartureA, initialDepartureB] = defaultDepartureLocals()
  const [departureA, setDepartureA] = useState(initialDepartureA)
  const [departureB, setDepartureB] = useState(initialDepartureB)
  const [data, setData] = useState<AnalyzeResponse | null>(null)
  const [state, setState] = useState<LoadState>('empty')
  const [error, setError] = useState('')
  const [selectedDeparture, setSelectedDeparture] = useState(0)
  const [forecastWindow, setForecastWindow] = useState<{ from: string; to: string } | null>(null)
  const t = copy[language]
  const demoEnabled = new URLSearchParams(window.location.search).get('demo') === '1' || import.meta.env.VITE_ENABLE_DEMO === 'true'

  const changeMode = (nextMode: AppMode) => {
    setMode(nextMode)
    localStorage.setItem('fogahead-mode', nextMode)
  }

  const applyPreset = (preset: 'now' | 'in-one-hour' | 'tomorrow-6') => {
    const now = new Date()
    let target = now
    if (preset === 'in-one-hour') target = new Date(now.getTime() + 60 * 60 * 1000)
    if (preset === 'tomorrow-6') {
      const istTomorrow = new Date(now.getTime() + IST_OFFSET_MS)
      istTomorrow.setUTCHours(6, 0, 0, 0)
      istTomorrow.setUTCDate(istTomorrow.getUTCDate() + 1)
      target = new Date(istTomorrow.getTime() - IST_OFFSET_MS)
    }
    setDepartureA(utcToIstLocal(target.toISOString()))
  }

  const run = async (fixture?: 'mock' | 'partial') => {
    if (!fixture) {
      const validation = mode === 'compare'
        ? departureValidation(departureA, departureB)
        : istLocalToUtc(departureA) ? null : 'Enter a valid departure date and time.'
      if (validation) {
        setError(validation)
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
        const a = istLocalToUtc(departureA)!
        const b = mode === 'compare' ? istLocalToUtc(departureB)! : new Date(Date.parse(a) + 60 * 60 * 1000).toISOString()
        result = await analyze({
          schemaVersion: '1.0', originId: origin, destinationId: destination,
          departures: [a, b],
        })
      }
      setData(result)
      setForecastWindow({
        from: result.forecast.validFromUtc ? utcToIstLocal(result.forecast.validFromUtc) : '',
        to: result.forecast.validToUtc ? utcToIstLocal(result.forecast.validToUtc) : '',
      })
      setState('ready')
      setSelectedDeparture(0)
    } catch (reason) {
      const code = reason instanceof ApiRequestError ? reason.code : 'server'
      const messages = {
        en: { timeout: t.apiTimeout, network: t.apiNetwork, not_configured: t.apiNotConfigured, server: t.apiServer, invalid_response: t.apiInvalidResponse },
        hi: { timeout: t.apiTimeout, network: t.apiNetwork, not_configured: t.apiNotConfigured, server: t.apiServer, invalid_response: t.apiInvalidResponse },
      }
      setError(messages[language][code])
      setState('error')
    }
  }

  const selected = data?.departures[selectedDeparture]
  const km = (metres: number) => `${(metres / 1000).toFixed(metres % 1000 === 0 ? 0 : 1)} ${language === 'hi' ? 'किमी' : 'km'}`
  const validation = mode === 'compare'
    ? departureValidation(departureA, departureB)
    : istLocalToUtc(departureA) ? null : 'Enter a valid departure date and time.'
  const windowError = forecastWindow && (departureA < forecastWindow.from || departureA > forecastWindow.to ||
    (mode === 'compare' && (departureB < forecastWindow.from || departureB > forecastWindow.to)))
    ? t.outOfRange : ''
  const formError = windowError || validation || ''

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#top" aria-label={t.homeAria}><span className="brand-mark">F</span>FogAhead</a>
        <button className="language" type="button" aria-label={language === 'en' ? 'हिन्दी में देखें' : 'View in English'} onClick={() => setLanguage(language === 'en' ? 'hi' : 'en')}>{language === 'en' ? 'हिन्दी' : 'English'}</button>
      </header>

      <main id="top">
        <section className="hero-panel">
          <div><p className="eyebrow">FOGAHEAD</p><h1>{t.title}</h1><p className="hero-subtitle">{t.subtitle}</p></div>
          <div className="route-card">
            <ModeToggle mode={mode} language={language} onChange={changeMode} labels={{ singleMode: t.singleMode, compareMode: t.compareMode }} />
            <LocationCombobox label={t.from} places={locations} value={origin} onChange={setOrigin} />
            <button className="swap-button" type="button" aria-label={t.swap} onClick={() => { setOrigin(destination); setDestination(origin) }}>⇅ {t.swap}</button>
            <LocationCombobox label={t.to} places={locations} value={destination} onChange={setDestination} />
            <div className="corridor-chips" aria-label={t.popularCorridors}>
              {popularCorridors.map((corridor) => <button type="button" key={corridor.label} onClick={() => { setOrigin(corridor.originId); setDestination(corridor.destinationId) }}>{corridor.label}</button>)}
            </div>
            <div className="time-grid">
              <label>{mode === 'single' ? t.departure : t.departureA}<input type="datetime-local" min={forecastWindow?.from || undefined} max={forecastWindow?.to || undefined} value={departureA} onChange={(e) => setDepartureA(e.target.value)} /><small>{t.istLabel}</small></label>
              {mode === 'compare' && <label>{t.departureB}<input type="datetime-local" min={forecastWindow?.from || undefined} max={forecastWindow?.to || undefined} value={departureB} onChange={(e) => setDepartureB(e.target.value)} /><small>{t.istLabel}</small></label>}
            </div>
            <TimePresets labels={{ now: t.now, inOneHour: t.inOneHour, tomorrowMorning: t.tomorrowMorning }} onPreset={applyPreset} />
            {formError && <p className="form-error" role="alert">{formError}</p>}
            <button className="primary" type="button" disabled={state === 'loading' || Boolean(formError)} onClick={() => void run()}>{state === 'loading' ? t.loading : t.analyze}</button>
            {demoEnabled && <div className="samples"><span>{t.samples}</span><button type="button" onClick={() => void run('mock')}>{t.mock}</button><button type="button" onClick={() => void run('partial')}>{t.partial}</button></div>}
          </div>
        </section>

        {state === 'empty' && <section className="state-panel"><div className="empty-icon" aria-hidden="true">🛣️</div><h2>{t.noData}</h2></section>}
        {state === 'loading' && <section className="state-panel" aria-live="polite"><div className="spinner" /><h2>{t.loading}</h2></section>}
        {state === 'error' && <section className="state-panel error-panel" role="alert"><h2>{t.unable}</h2><p>{error}</p><button type="button" onClick={() => void run()}>{t.retry}</button>{demoEnabled && <button type="button" onClick={() => void run('mock')}>{t.openComplete}</button>}</section>}

        {state === 'ready' && data && (
          <section className="results">
            {/* TODO: Add fog timeline and share summary once the API exposes per-hour forecast slots and a share contract; both are deferred for now. */}
            <div className="data-banner"><span>{t.liveNotice}</span></div>
            {(data.route.source === 'predefined' || data.route.source === 'osrm' || data.warnings.some((warning) => warning.code === 'ROUTE_PREDEFINED')) && (
              <div className="route-notice" role="note">{t.fallbackRouteNotice}</div>
            )}
            {(data.route.etaMethod === 'distance-proportional' || data.warnings.some((warning) => warning.code === 'ETA_APPROXIMATED')) && (
              <div className="route-notice" role="note">{t.approximateRouteNotice}</div>
            )}
            <VerdictCard data={data} departureIndex={0} language={language} />
            <div className="map-layout">
              <div className="map-column">
                <h2 className="map-heading">{t.routeMap}</h2>
                <div className="departure-tabs" role="tablist" aria-label={t.comparison}>
                  {(mode === 'single' ? data.departures.slice(0, 1) : data.departures).map((d, i) => <button key={d.departureUtc} role="tab" aria-selected={selectedDeparture === i} className={selectedDeparture === i ? 'active' : ''} type="button" onClick={() => setSelectedDeparture(i)}>{mode === 'single' ? t.departure : i === 0 ? t.departureA : t.departureB}<b>{formatIst(d.departureUtc, language)}</b></button>)}
                </div>
                <Suspense fallback={<div className="map-skeleton" role="status" aria-label={language === 'hi' ? 'मानचित्र लोड हो रहा है' : 'Loading map'} />}>
                  <RouteMap data={data} departureIndex={selectedDeparture} language={language} />
                </Suspense>
                <div className="legend" aria-label={t.legend}>
                  <span><i className="band lt200" /><b>{t.veryDenseFog}</b><small>{t.under200Secondary}</small></span>
                  <span><i className="band m200" /><b>{t.denseFog}</b><small>{t.m200Secondary}</small></span>
                  <span><i className="band m500" /><b>{t.moderateFog}</b><small>{t.m500Secondary}</small></span>
                  <span><i className="band m1000" /><b>{t.lightHaze}</b><small>{t.m1000Secondary}</small></span>
                  <span><i className="band ge5000" /><b>{t.clear}</b><small>{t.over5000Secondary}</small></span>
                  {(selected?.totals.unknownM ?? 0) > 0 && <span><i className="band unknown" /><b>{t.noForecastData}</b></span>}
                </div>
              </div>

              <aside className="insight-column" aria-live="polite">
                {selected && <>
                  <p className="section-kicker">{t.forecast}</p><h2>{mode === 'single' ? t.departure : selectedDeparture === 0 ? t.departureA : t.departureB}</h2>
                  <div className="coverage-meter"><span>{t.coverage}</span><strong>{Math.round(selected.totals.coverage * 100)}%</strong></div>
                  <div className="coverage-track"><i style={{ width: `${selected.totals.coverage * 100}%` }} /></div>
                  <div className="metric-grid"><div><span>{t.lower}</span><b>{km(selected.totals.lowerVisibilityM)}</b></div>{(selected.totals.unknownM ?? 0) > 0 && <div><span>{t.noForecastData}</span><b>{km(selected.totals.unknownM)}</b></div>}<div><span>{t.arrival}</span><b>{formatIst(selected.arrivalUtc, language)}</b></div></div>
                  <div className="band-breakdown">
                    {(() => {
                      const bands = ['lt200', 'm200_500', 'm500_1000', 'm1000_5000', 'ge5000', 'unknown'] as const
                      const values = bands.map((band) => selected.totals.byBandM[band])
                      const rounded = roundBandKilometres(values)
                      return bands.map((band, i) => {
                        if (band === 'unknown' && rounded[i] === 0) return null
                        const label = ({ lt200: 'veryDenseFog', m200_500: 'denseFog', m500_1000: 'moderateFog', m1000_5000: 'lightHaze', ge5000: 'clear', unknown: 'noForecastData' } as const)[band]
                        return <div key={band}><span>{t[label]}</span><b>{(rounded[i] / 10).toFixed(1)} km</b></div>
                      })
                    })()}
                  </div>
                  {(selected.totals.unknownM ?? 0) > 0 && <p className="unknown-warning">{t.unknownsAreNotGood}</p>}<p className="eta-note">{t.etaNotice}</p>
                </>}
              </aside>
            </div>

            {mode === 'compare' && <section className="comparison">
              <h2>{t.comparison}</h2>
              <div className="comparison-cards">
                  {data.departures.map((d, i) => {
                    return <article key={d.departureUtc}>
                      <div className="card-heading"><p>{i === 0 ? t.departureA : t.departureB}</p></div>
                      <b className="card-time">{formatIst(d.departureUtc, language)}</b>
                      <dl><div><dt>{t.lower}</dt><dd>{km(d.totals.lowerVisibilityM)}</dd></div><div><dt>{t.coverage}</dt><dd>{Math.round(d.totals.coverage * 100)}%</dd></div>{d.totals.unknownM > 0 && <div><dt>{t.noForecastData}</dt><dd>{km(d.totals.unknownM)}</dd></div>}</dl>
                      <span className="below-text">{km(d.totals.lowerVisibilityM)} {t.below}</span>
                    </article>
                  })}
              </div>
            </section>}
            <TechnicalDetails data={data} language={language} />
          </section>
        )}
      </main>
    </div>
  )
}

export default App
