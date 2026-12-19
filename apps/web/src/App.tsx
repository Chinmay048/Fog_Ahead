import { useState } from 'react'
import type { AnalyzeResponse, Place } from '@fogahead/contracts'
import { analyze, loadFixture } from './services/analyzeApi'
import { RouteMap } from './components/RouteMap'
import { defaultIstDepartures, formatIst, istInputToUtcIso, utcIsoToIstInput } from './lib/format'
import { shouldSuppressComparison, summarizeVisibilityContrast } from './lib/comparison'
import { BAND_COLORS, bandLabel, buildBandBreakdown, formatKm, verdictLabel, warningText, type Language } from './lib/bands'
import './App.css'

type LoadState = 'empty' | 'loading' | 'ready' | 'error'

const copy = {
  en: {
    homeAria: 'FogAhead home', title: 'Compare departure times',
    subtitle: 'See forecast visibility along your route before you leave.',
    from: 'From', to: 'To', departureA: 'Departure A', departureB: 'Departure B',
    analyze: 'Check conditions', samples: 'Try a sample scenario',
    mock: 'Synthetic illustration (complete)', partial: 'Synthetic illustration (partial)',
    loading: 'Checking forecast coverage…', noData: 'Choose a route and departure times',
    noDataHelp: 'Live analysis needs the API. Sample scenarios use the repository fixtures and require your action.',
    forecast: 'Forecast visibility', synthetic: 'Synthetic illustration', recorded: 'Recorded scenario, captured', liveNotice: 'Not live data',
    lower: 'Lower forecast exposure', coverage: 'Forecast coverage', unknown: 'Unknown',
    arrival: 'Approx. arrival', comparison: 'Departure comparison',
    suppress: 'Comparison not shown', suppressHelp: 'There is not enough known forecast coverage to compare departures.',
    forecastNotice: 'These are forecast visibility values, not actual road observations.',
    etaNotice: 'Arrival times are approximated.', unable: 'Unable to show analysis',
    openComplete: 'Open complete sample', dataSource: 'Data source & freshness',
    provider: 'Provider', routeSource: 'Route source', routeBadge: 'Fallback / approx. ETA', etaBadge: 'Approx. ETA', warnings: 'Warnings', limitationsTitle: 'About this forecast', fetched: 'Fetched', window: 'Coverage window', notSupplied: 'Not supplied',
    below: 'below 1 km visibility', at1To5: 'at 1 to 5 km visibility', noDenseFogDiff: 'Dense fog (below 1 km): no difference forecast', routeMap: 'Route visibility map', legend: 'Map legend',
    under200: 'Under 200 m', m200: '200–500 m', m500: '500–1,000 m', m1000: '1–5 km', over5000: '5 km or more',
    recommended: 'Lower forecast exposure', unknownsAreNotGood: 'Unknown areas are not known to be safe.',
    bandBreakdown: 'Visibility band breakdown', bandHeader: 'Band', distanceHeader: 'Distance', shareHeader: 'Share',
  },
  hi: {
    homeAria: 'FogAhead मुखपृष्ठ', title: 'प्रस्थान समय की तुलना करें',
    subtitle: 'रवाना होने से पहले रास्ते की अनुमानित दृश्यता देखें।',
    from: 'कहाँ से', to: 'कहाँ तक', departureA: 'प्रस्थान A', departureB: 'प्रस्थान B',
    analyze: 'स्थिति देखें', samples: 'नमूना परिदृश्य',
    mock: 'कृत्रिम उदाहरण (पूर्ण)', partial: 'कृत्रिम उदाहरण (आंशिक)',
    loading: 'पूर्वानुमान उपलब्धता जांच रहे हैं…', noData: 'मार्ग और प्रस्थान समय चुनें',
    noDataHelp: 'लाइव विश्लेषण के लिए API चाहिए। नमूने आपके स्पष्ट कार्रवाई से चलेंगे।',
    forecast: 'पूर्वानुमान दृश्यता', synthetic: 'कृत्रिम उदाहरण', recorded: 'रिकॉर्ड किया गया परिदृश्य, कैप्चर समय', liveNotice: 'लाइव डेटा नहीं',
    lower: 'कम पूर्वानुमान जोखिम', coverage: 'पूर्वानुमान उपलब्धता', unknown: 'अज्ञात',
    arrival: 'अनुमानित आगमन', comparison: 'प्रस्थान तुलना',
    suppress: 'तुलना नहीं दिखाई गई', suppressHelp: 'तुलना के लिए पर्याप्त पूर्वानुमान उपलब्ध नहीं है।',
    forecastNotice: 'ये पूर्वानुमान दृश्यता हैं, सड़क पर वास्तविक स्थिति नहीं।',
    etaNotice: 'आगमन समय अनुमानित है।', unable: 'विश्लेषण नहीं दिखाया जा सका',
    openComplete: 'पूर्ण नमूना खोलें', dataSource: 'डेटा स्रोत और ताज़गी',
    provider: 'प्रदाता', routeSource: 'मार्ग स्रोत', routeBadge: 'फ़ॉलबैक / अनुमानित ETA', etaBadge: 'अनुमानित ETA', warnings: 'चेतावनियाँ', limitationsTitle: 'इस पूर्वानुमान के बारे में', fetched: 'प्राप्त समय', window: 'उपलब्धता अवधि', notSupplied: 'उपलब्ध नहीं',
    below: '1 किलोमीटर से कम दृश्यता', at1To5: '1 से 5 किमी दृश्यता में', noDenseFogDiff: 'घना कोहरा (1 किमी से कम): कोई अंतर अनुमानित नहीं', routeMap: 'मार्ग दृश्यता मानचित्र', legend: 'मानचित्र संकेत',
    under200: '200 मीटर से कम', m200: '200–500 मीटर', m500: '500–1,000 मीटर', m1000: '1–5 किमी', over5000: '5 किमी या अधिक',
    recommended: 'कम पूर्वानुमान जोखिम', unknownsAreNotGood: 'अज्ञात क्षेत्र सुरक्षित होने के रूप में नहीं माने जाते।',
    bandBreakdown: 'दृश्यता श्रेणी विवरण', bandHeader: 'श्रेणी', distanceHeader: 'दूरी', shareHeader: 'हिस्सा',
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
  const [[defaultDepA, defaultDepB]] = useState(() => defaultIstDepartures())
  const [departureA, setDepartureA] = useState(defaultDepA)
  const [departureB, setDepartureB] = useState(defaultDepB)
  const [data, setData] = useState<AnalyzeResponse | null>(null)
  const [state, setState] = useState<LoadState>('empty')
  const [error, setError] = useState('')
  const [selectedDeparture, setSelectedDeparture] = useState(0)
  const t = copy[language]

  const run = async (fixture?: 'mock' | 'partial') => {
    setState('loading')
    setError('')
    try {
      const result = fixture ? await loadFixture(fixture) : await analyze({
        schemaVersion: '1.0', originId: origin, destinationId: destination,
        departures: [departureA, departureB],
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
  const visibilityContrast = data ? summarizeVisibilityContrast(data, language) : null
  const km = (metres: number) => formatKm(metres, language)
  const limitations = language === 'hi'
    ? ['पूर्वानुमान दृश्यता मॉडल का परिणाम है, सड़क पर वास्तविक दृश्यता नहीं।', 'मॉडल का क्षेत्र सड़क से बड़ा हो सकता है; मान अनुमानित क्षेत्रीय मान हैं।', 'अनुमानित आगमन समय अनुमानित हैं।', 'अज्ञात का अर्थ है उपयोग योग्य पूर्वानुमान नहीं, सुरक्षित नहीं।']
    : data?.limitations ?? []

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
              <label>{t.departureA}<input type="datetime-local" value={utcIsoToIstInput(departureA)} onChange={(e) => { const utc = istInputToUtcIso(e.target.value); if (utc) setDepartureA(utc) }} /></label>
              <label>{t.departureB}<input type="datetime-local" value={utcIsoToIstInput(departureB)} onChange={(e) => { const utc = istInputToUtcIso(e.target.value); if (utc) setDepartureB(utc) }} /></label>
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
            <div className="data-banner"><strong>{data.dataMode === 'synthetic' ? t.synthetic : data.dataMode === 'recorded' ? `${t.recorded} ${data.provenance.recordedProvenance?.capturedAtUtc ? formatIst(data.provenance.recordedProvenance.capturedAtUtc, language) : data.provenance.fetchedAtUtc}` : data.dataMode}</strong><span>{data.dataMode !== 'live' ? `${t.liveNotice} · ` : ''}{t.forecastNotice}</span></div>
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
                    const recommended = (data.comparison.verdict === 'A_lower_forecast_exposure' && i === 0) || (data.comparison.verdict === 'B_lower_forecast_exposure' && i === 1)
                    const breakdown = buildBandBreakdown(d.totals.byBandM, d.totals.totalM, language)
                    const summary = visibilityContrast?.departures[i]
                    return <article className={recommended ? 'recommended' : ''} key={d.departureUtc}>
                      <div className="card-heading"><p>{i === 0 ? t.departureA : t.departureB}</p>{recommended && <strong>{t.recommended}</strong>}</div>
                      <b className="card-time">{formatIst(d.departureUtc, language)}</b>
                      <dl><div><dt>{t.lower}</dt><dd>{km(d.totals.lowerVisibilityM)}</dd></div><div><dt>{t.coverage}</dt><dd>{Math.round(d.totals.coverage * 100)}%</dd></div><div><dt>{t.unknown}</dt><dd>{km(d.totals.unknownM)}</dd></div></dl>
                      <span className="below-text">{km((summary?.below1Km ?? 0) * 1000)} {t.below}</span>
                      <span className="below-text">{km((summary?.at1To5Km ?? 0) * 1000)} {t.at1To5} ({summary?.at1To5Pct ?? 0}%)</span>
                      <div className="band-bar" role="img" aria-label={`${i === 0 ? t.departureA : t.departureB}: ${t.bandBreakdown}`}>
                        {breakdown.filter((row) => row.pct > 0).map((row) => (
                          <span key={row.band} className={`band-seg band-${row.band}`} style={{ width: `${row.pct}%`, backgroundColor: BAND_COLORS[row.band] }} title={`${bandLabel(row.band, language)}: ${row.kmText} (${row.pct}%)`} />
                        ))}
                      </div>
                      <table className="band-table" aria-label={t.bandBreakdown}>
                        <thead><tr><th>{t.bandHeader}</th><th>{t.distanceHeader}</th><th>{t.shareHeader}</th></tr></thead>
                        <tbody>
                          {breakdown.map((row) => (
                            <tr key={row.band}>
                              <td><i className={`band-dot band-${row.band}`} style={{ backgroundColor: row.band === 'unknown' ? 'white' : BAND_COLORS[row.band] }} aria-hidden="true" />{bandLabel(row.band, language)}</td>
                              <td>{row.kmText}</td>
                              <td>{row.pct}%</td>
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
            </section>

            <section className="provenance">
              <h2>{t.dataSource}</h2>
              <dl>
                <div><dt>{t.provider}</dt><dd>{data.forecast.provider}</dd></div>
                <div>
                  <dt>{t.routeSource}</dt>
                  <dd>
                    {data.route.source}
                    {data.route.source !== 'amazon-location-routes-v2' || data.warnings.some((w) => w.code === 'ROUTE_PREDEFINED')
                      ? <span className="route-badge"> · {t.routeBadge}</span>
                      : data.warnings.some((w) => w.code === 'ETA_APPROXIMATED')
                        ? <span className="route-badge"> · {t.etaBadge}</span>
                        : null}
                  </dd>
                </div>
                <div><dt>{t.fetched}</dt><dd>{formatIst(data.forecast.fetchedAtUtc, language)}</dd></div>
                <div><dt>{t.window}</dt><dd>{data.forecast.validFromUtc ? formatIst(data.forecast.validFromUtc, language) : t.notSupplied} – {data.forecast.validToUtc ? formatIst(data.forecast.validToUtc, language) : t.notSupplied}</dd></div>
              </dl>
              {data.warnings.length > 0 && (
                <div className="warnings-box">
                  <h3>{t.warnings}</h3>
                  <ul>{data.warnings.map((w) => <li key={w.code}>{warningText(w.code, w.message, language)}</li>)}</ul>
                </div>
              )}
              <details className="limitations-box">
                <summary>{t.limitationsTitle}</summary>
                <ul>{limitations.map((item) => <li key={item}>{item}</li>)}</ul>
              </details>
            </section>
          </section>
        )}
      </main>
    </div>
  )
}

export default App
