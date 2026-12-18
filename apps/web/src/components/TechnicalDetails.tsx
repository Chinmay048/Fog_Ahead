import type { AnalyzeResponse } from '@fogahead/contracts'
import { copy } from '../i18n'
import type { Language } from '../i18n'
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
  return (
    <details className="technical-details">
      <summary>{t.dataSource}</summary>
      <dl>
        <div><dt>{t.provider}</dt><dd>{provider}{data.forecast.model ? ` — ${data.forecast.model}` : ''}</dd></div>
        <div><dt>{t.routeSource}</dt><dd>{routeSource}</dd></div>
        <div><dt>{t.fetchedTime}</dt><dd>{formatIst(data.forecast.fetchedAtUtc, language)}</dd></div>
        <div><dt>{t.window}</dt><dd>{data.forecast.validFromUtc ? formatIst(data.forecast.validFromUtc, language) : '—'} – {data.forecast.validToUtc ? formatIst(data.forecast.validToUtc, language) : '—'}</dd></div>
      </dl>
      {data.warnings.length > 0 && <ul>{data.warnings.map((warning) => <li key={`${warning.code}-${warning.message}`}>{t.etaNotice}</li>)}</ul>}
    </details>
  )
}
