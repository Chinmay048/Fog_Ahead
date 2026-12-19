import type { AnalyzeResponse } from '@fogahead/contracts'
import { copy, type Language } from '../i18n'
import { warningText } from '../lib/bands'
import { formatIst } from '../lib/format'

interface Props {
  data: AnalyzeResponse
  language: Language
}

export function TechnicalDetails({ data, language }: Props) {
  const t = copy[language]
  const provider = data.forecast.provider === 'fixture' ? t.providerFixture
    : data.forecast.provider.toLowerCase().includes('open-meteo') ? t.providerOpenMeteo
    : data.forecast.provider
  const routeSource = data.route.source === 'amazon-location-routes-v2' ? t.providerAmazonRoutes
    : data.route.source === 'predefined' ? t.providerPredefined
    : data.route.source === 'osrm' ? t.providerOsrm
    : data.route.source
  const routeBadge = data.route.source !== 'amazon-location-routes-v2' || data.warnings.some((w) => w.code === 'ROUTE_PREDEFINED')
    ? t.routeBadge
    : data.warnings.some((w) => w.code === 'ETA_APPROXIMATED')
      ? t.etaBadge
      : null
  const limitations = language === 'hi'
    ? ['पूर्वानुमान दृश्यता मॉडल का परिणाम है, सड़क पर वास्तविक दृश्यता नहीं।', 'मॉडल का क्षेत्र सड़क से बड़ा हो सकता है; मान अनुमानित क्षेत्रीय मान हैं।', 'अनुमानित आगमन समय अनुमानित हैं।', 'अज्ञात का अर्थ है उपयोग योग्य पूर्वानुमान नहीं, सुरक्षित नहीं।']
    : data.limitations
  return (
    <details className="technical-details">
      <summary>{t.dataSource}</summary>
      <dl>
        <div><dt>{t.provider}</dt><dd>{provider}{data.forecast.model ? ` — ${data.forecast.model}` : ''}</dd></div>
        <div><dt>{t.routeSource}</dt><dd>{routeSource}{routeBadge ? <span className="route-badge"> · {routeBadge}</span> : null}</dd></div>
        <div><dt>{t.fetchedTime}</dt><dd>{formatIst(data.forecast.fetchedAtUtc, language)}</dd></div>
        <div><dt>{t.window}</dt><dd>{data.forecast.validFromUtc ? formatIst(data.forecast.validFromUtc, language) : t.notSupplied} – {data.forecast.validToUtc ? formatIst(data.forecast.validToUtc, language) : t.notSupplied}</dd></div>
      </dl>
      {data.warnings.length > 0 && (
        <div className="warnings-box">
          <h3>{t.warnings}</h3>
          <ul>{data.warnings.map((w) => <li key={`${w.code}-${w.message}`}>{warningText(w.code, w.message, language)}</li>)}</ul>
        </div>
      )}
      {limitations.length > 0 && (
        <details className="limitations-box">
          <summary>{t.limitationsTitle}</summary>
          <ul>{limitations.map((item) => <li key={item}>{item}</li>)}</ul>
        </details>
      )}
    </details>
  )
}
