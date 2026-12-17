import { useState } from 'react'
import type { AnalyzeResponse, Place } from '@fogahead/contracts'
import { analyze, loadFixture } from './services/analyzeApi'
import { RouteMap } from './components/RouteMap'
import { formatIst } from './lib/format'
import { defaultDepartureLocals, departureValidation, istLocalToUtc } from './lib/departure'
import { shouldSuppressComparison } from './lib/comparison'
import './App.css'

type Language = 'en' | 'hi'
type LoadState = 'empty' | 'loading' | 'ready' | 'error'

const copy = {
  en: {
    homeAria: 'FogAhead home', title: 'Plan your departure',
    subtitle: 'See forecast visibility along your route before you leave.',
    from: 'From', to: 'To', departureA: 'Departure A', departureB: 'Departure B',
    analyze: 'Check conditions', samples: 'Try a sample scenario',
    mock: 'Complete forecast', partial: 'Partial forecast',
    loading: 'Checking forecast coverage…', noData: 'Choose a route and departure times',
    noDataHelp: 'Live analysis needs the API. Sample scenarios use the repository fixtures and require your action.',
    forecast: 'Forecast visibility', synthetic: 'Synthetic data', liveNotice: 'Not live data',
    lower: 'Lower forecast exposure', coverage: 'Forecast coverage', unknown: 'Unknown',
    arrival: 'Approx. arrival', comparison: 'Departure comparison',
    suppress: 'Comparison not shown',     suppressHelp: 'There is not enough known forecast coverage to show the comparison.',
    forecastNotice: 'These are forecast visibility values, not actual road observations.',
    etaNotice: 'Arrival times are approximated.', unable: 'Unable to show analysis',
    openComplete: 'Open complete sample', dataSource: 'Data source & freshness',
    provider: 'Provider', fetched: 'Fetched', window: 'Coverage window', notSupplied: 'Not supplied',
    below: 'below 1 km visibility', routeMap: 'Route visibility map', legend: 'Map legend',
    under200: 'Under 200 m', m200: '200–500 m', m500: '500–1,000 m', m1000: '1–5 km', over5000: '5 km or more',
    unknownsAreNotGood: 'Unknown forecast areas are not known to be safe.',
  },
  hi: {
    homeAria: 'FogAhead मुखपृष्ठ', title: 'अपनी यात्रा का समय चुनें',
    subtitle: 'रवाना होने से पहले रास्ते की अनुमानित दृश्यता देखें।',
    from: 'कहाँ से', to: 'कहाँ तक', departureA: 'प्रस्थान A', departureB: 'प्रस्थान B',
    analyze: 'स्थिति देखें', samples: 'नमूना परिदृश्य',
    mock: 'पूर्ण पूर्वानुमान', partial: 'आंशिक पूर्वानुमान',
    loading: 'पूर्वानुमान उपलब्धता जांच रहे हैं…', noData: 'मार्ग और प्रस्थान समय चुनें',
    noDataHelp: 'लाइव विश्लेषण के लिए API चाहिए। नमूने आपके स्पष्ट कार्रवाई से चलेंगे।',
    forecast: 'पूर्वानुमान दृश्यता', synthetic: 'कृत्रिम डेटा', liveNotice: 'लाइव डेटा नहीं',
    lower: 'कम दृश्यता वाला पूर्वानुमानित हिस्सा', coverage: 'पूर्वानुमान उपलब्धता', unknown: 'अज्ञात',
    arrival: 'अनुमानित आगमन', comparison: 'प्रस्थान तुलना',
    suppress: 'तुलना नहीं दिखाई गई',     suppressHelp: 'तुलना दिखाने के लिए पर्याप्त पूर्वानुमान उपलब्ध नहीं है।',
    forecastNotice: 'ये पूर्वानुमान दृश्यता हैं, सड़क पर वास्तविक स्थिति नहीं।',
    etaNotice: 'आगमन समय अनुमानित है।', unable: 'विश्लेषण नहीं दिखाया जा सका',
    openComplete: 'पूर्ण नमूना खोलें', dataSource: 'डेटा स्रोत और ताज़गी',
    provider: 'प्रदाता', fetched: 'प्राप्त समय', window: 'उपलब्धता अवधि', notSupplied: 'उपलब्ध नहीं',
    below: '1 किलोमीटर से कम दृश्यता', routeMap: 'मार्ग दृश्यता मानचित्र', legend: 'मानचित्र संकेत',
    under200: '200 मीटर से कम', m200: '200–500 मीटर', m500: '500–1,000 मीटर', m1000: '1–5 किमी', over5000: '5 किमी या अधिक',
    unknownsAreNotGood: 'अज्ञात पूर्वानुमान क्षेत्र सुरक्षित होने के रूप में नहीं माने जाते।',
  },
}

const places: Place[] = [
  { id: 'delhi-kashmere-gate', name: 'Delhi (Kashmere Gate)', position: [77.228, 28.667] },
  { id: 'agra-fort', name: 'Agra Fort', position: [78.021, 27.18] },
]

function App() {
  const [language, setLanguage] = useState<Language>('en')
  const [origin, setOrigin] = useState(places[0].id)
  const [destination, setDestination] = useState(places[1].id)
  const [initialDepartureA, initialDepartureB] = defaultDepartureLocals()
  const [departureA, setDepartureA] = useState(initialDepartureA)
  const [departureB, setDepartureB] = useState(initialDepartureB)
  const [data, setData] = useState<AnalyzeResponse | null>(null)
  const [state, setState] = useState<LoadState>('empty')
  const [error, setError] = useState('')
  const [selectedDeparture, setSelectedDeparture] = useState(0)
  const t = copy[language]

  const run = async (fixture?: 'mock' | 'partial') => {
    if (!fixture) {
      const validation = departureValidation(departureA, departureB)
      if (validation) {
        setError(validation)
        setState('error')
        return
      }
    }
    setState('loading')
    setError('')
    try {
      const result = fixture ? await loadFixture(fixture) : await analyze({
        schemaVersion: '1.0', originId: origin, destinationId: destination,
        departures: [istLocalToUtc(departureA)!, istLocalToUtc(departureB)!],
      })
      setData(result)
      setState('ready')
      setSelectedDeparture(0)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : (language === 'hi' ? 'विश्लेषण लोड नहीं हो सका।' : 'Unable to load analysis.'))
      setState('error')
    }
  }

  const selected = data?.departures[selectedDeparture]
  const suppressed = data ? shouldSuppressComparison(data) : false
  const km = (metres: number) => `${(metres / 1000).toFixed(metres % 1000 === 0 ? 0 : 1)} ${language === 'hi' ? 'किमी' : 'km'}`
  const limitations = data?.limitations ?? []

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
            <label>{t.from}<select value={origin} onChange={(e) => setOrigin(e.target.value)}>{places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            <label>{t.to}<select value={destination} onChange={(e) => setDestination(e.target.value)}>{places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            <div className="time-grid">
              <label>{t.departureA}<input type="datetime-local" value={departureA} onChange={(e) => setDepartureA(e.target.value)} /></label>
              <label>{t.departureB}<input type="datetime-local" value={departureB} onChange={(e) => setDepartureB(e.target.value)} /></label>
            </div>
            <button className="primary" type="button" onClick={() => void run()}>{t.analyze}</button>
            <div className="samples"><span>{t.samples}</span><button type="button" onClick={() => void run('mock')}>{t.mock}</button><button type="button" onClick={() => void run('partial')}>{t.partial}</button></div>
          </div>
        </section>

        {state === 'empty' && <section className="state-panel"><div className="empty-icon" aria-hidden="true">⌁</div><h2>{t.noData}</h2><p>{t.noDataHelp}</p></section>}
        {state === 'loading' && <section className="state-panel" aria-live="polite"><div className="spinner" /><h2>{t.loading}</h2></section>}
        {state === 'error' && <section className="state-panel error-panel" role="alert"><h2>{t.unable}</h2><p>{error}</p><button type="button" onClick={() => void run('mock')}>{t.openComplete}</button></section>}

        {state === 'ready' && data && (
          <section className="results">
            <div className="data-banner"><strong>{data.dataMode === 'synthetic' ? t.synthetic : data.dataMode}</strong><span>{t.liveNotice} · {t.forecastNotice}</span></div>
            <div className="map-layout">
              <div className="map-column">
                <h2 className="map-heading">{t.routeMap}</h2>
                <div className="departure-tabs" role="tablist" aria-label={t.comparison}>
                  {data.departures.map((d, i) => <button key={d.departureUtc} role="tab" aria-selected={selectedDeparture === i} className={selectedDeparture === i ? 'active' : ''} type="button" onClick={() => setSelectedDeparture(i)}>{i === 0 ? t.departureA : t.departureB}<b>{formatIst(d.departureUtc, language)}</b></button>)}
                </div>
                <RouteMap data={data} departureIndex={selectedDeparture} language={language} />
                <div className="legend" aria-label={t.legend}>
                  <span><i className="band lt200" />{t.under200}</span><span><i className="band m200" />{t.m200}</span><span><i className="band m500" />{t.m500}</span><span><i className="band m1000" />{t.m1000}</span><span><i className="band ge5000" />{t.over5000}</span><span><i className="band unknown" />{t.unknown}</span>
                </div>
              </div>

              <aside className="insight-column" aria-live="polite">
                {selected && <>
                  <p className="section-kicker">{t.forecast}</p><h2>{selectedDeparture === 0 ? t.departureA : t.departureB}</h2>
                  <div className="coverage-meter"><span>{t.coverage}</span><strong>{Math.round(selected.totals.coverage * 100)}%</strong></div>
                  <div className="coverage-track"><i style={{ width: `${selected.totals.coverage * 100}%` }} /></div>
                  <div className="metric-grid"><div><span>{t.lower}</span><b>{km(selected.totals.lowerVisibilityM)}</b></div><div><span>{t.unknown}</span><b>{km(selected.totals.unknownM)}</b></div><div><span>{t.arrival}</span><b>{formatIst(selected.arrivalUtc, language)}</b></div></div>
                  {selected.totals.unknownM > 0 && <p className="unknown-warning">{t.unknownsAreNotGood}</p>}<p className="eta-note">{t.etaNotice}</p>
                </>}
              </aside>
            </div>

            <section className="comparison">
              <h2>{t.comparison}</h2>
              {suppressed ? <div className="suppressed"><strong>{t.suppress}</strong><p>{t.suppressHelp}</p></div> : (
                <div className="comparison-cards">
                  {data.departures.map((d, i) => {
                    return <article key={d.departureUtc}>
                      <div className="card-heading"><p>{i === 0 ? t.departureA : t.departureB}</p></div>
                      <b className="card-time">{formatIst(d.departureUtc, language)}</b>
                      <dl><div><dt>{t.lower}</dt><dd>{km(d.totals.lowerVisibilityM)}</dd></div><div><dt>{t.coverage}</dt><dd>{Math.round(d.totals.coverage * 100)}%</dd></div><div><dt>{t.unknown}</dt><dd>{km(d.totals.unknownM)}</dd></div></dl>
                      <span className="below-text">{km(d.totals.lowerVisibilityM)} {t.below}</span>
                    </article>
                  })}
                </div>
              )}
              {!suppressed && data.comparison.reasons[0] && <p className="comparison-summary">{language === 'hi' ? 'तुलना का आधार उपलब्ध पूर्वानुमान कवरेज है।' : data.comparison.reasons[0]}</p>}
            </section>

            <section className="provenance">
              <h2>{t.dataSource}</h2>
              {data.dataMode === 'synthetic' && <p className="synthetic-notice"><strong>{t.synthetic}:</strong> {language === 'hi' ? 'यह उदाहरण डेटा है, लाइव पूर्वानुमान नहीं।' : 'Illustrative data, not a live forecast.'}</p>}
              {data.route.etaMethod === 'distance-proportional' || data.route.etaMethod === 'routing-spans' ? <p>{language === 'hi' ? 'ETA गणना:' : 'ETA calculation:'} {data.route.etaMethod === 'routing-spans' ? 'routing-spans' : 'distance-proportional'}; {t.etaNotice}</p> : null}
              {data.warnings.length > 0 && <div><h3>{language === 'hi' ? 'चेतावनियाँ' : 'Warnings'}</h3><ul>{data.warnings.map((warning) => <li key={`${warning.code}-${warning.message}`}><code>{warning.code}</code> — {warning.message}</li>)}</ul></div>}
              <dl>
                <div><dt>{language === 'hi' ? 'मार्ग स्रोत' : 'Route source'}</dt><dd>{data.route.sourceLabel} ({data.route.source}){data.route.source === 'predefined' ? ` — ${language === 'hi' ? 'पूर्वनिर्धारित मार्ग ज्यामिति' : 'Predefined route geometry'}` : ''}</dd></div>
                <div><dt>{language === 'hi' ? 'पूर्वानुमान मोड' : 'Forecast mode'}</dt><dd>{data.forecast.mode}</dd></div>
                <div><dt>{t.provider}</dt><dd>{data.forecast.provider}{data.forecast.model ? ` — ${data.forecast.model}` : ''}</dd></div>
                <div><dt>{t.fetched}</dt><dd>{formatIst(data.forecast.fetchedAtUtc, language)}</dd></div>
                {data.forecast.modelRunTimeUtc && <div><dt>{language === 'hi' ? 'मॉडल रन समय' : 'Model run time'}</dt><dd>{formatIst(data.forecast.modelRunTimeUtc, language)}</dd></div>}
                <div><dt>{t.window}</dt><dd>{data.forecast.validFromUtc ? formatIst(data.forecast.validFromUtc, language) : t.notSupplied} – {data.forecast.validToUtc ? formatIst(data.forecast.validToUtc, language) : t.notSupplied}</dd></div>
                {data.forecast.gridNote && <div><dt>{language === 'hi' ? 'ग्रिड नोट' : 'Grid note'}</dt><dd>{data.forecast.gridNote}</dd></div>}
                <div><dt>{language === 'hi' ? 'मार्ग श्रेय' : 'Route attribution'}</dt><dd>{data.route.attribution}</dd></div>
                <div><dt>{language === 'hi' ? 'पूर्वानुमान श्रेय' : 'Forecast attribution'}</dt><dd>{data.forecast.attribution}</dd></div>
              </dl>
              <h3>{language === 'hi' ? 'सीमाएँ' : 'Limitations'}</h3><ul>{limitations.map((item) => <li key={item}>{item}</li>)}</ul>
            </section>
          </section>
        )}
      </main>
    </div>
  )
}

export default App
