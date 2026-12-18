import type { AnalyzeResponse } from '@fogahead/contracts'
import type { Language } from '../i18n'
import { formatIst } from '../lib/format'

interface Props {
  data: AnalyzeResponse
  language: Language
}

export function TechnicalDetails({ data, language }: Props) {
  const hi = language === 'hi'
  const provider = data.forecast.provider === 'fixture' ? (hi ? 'नमूना प्रदाता' : 'Sample provider')
    : data.forecast.provider.toLowerCase().includes('open-meteo') ? (hi ? 'ओपन-मेटियो' : 'Open-Meteo')
    : data.forecast.provider
  const routeSource = data.route.source === 'amazon-location-routes-v2' ? (hi ? 'अमेज़न लोकेशन सर्विस रूट्स' : 'Amazon Location Service Routes')
    : data.route.source === 'predefined' ? (hi ? 'पूर्वनिर्धारित मार्ग' : 'Predefined route')
    : data.route.source
  return (
    <>
      <details className="technical-details">
        <summary>{hi ? 'तकनीकी विवरण' : 'Technical details'}</summary>
        <dl>
          <div><dt>{hi ? 'प्रदाता' : 'Provider'}</dt><dd>{provider}{data.forecast.model ? ` — ${data.forecast.model}` : ''}</dd></div>
          <div><dt>{hi ? 'मार्ग स्रोत' : 'Route source'}</dt><dd>{routeSource}</dd></div>
          <div><dt>{hi ? 'प्राप्त समय' : 'Fetched time'}</dt><dd>{formatIst(data.forecast.fetchedAtUtc, language)}</dd></div>
          <div><dt>{hi ? 'उपलब्धता अवधि' : 'Coverage window'}</dt><dd>{data.forecast.validFromUtc ? formatIst(data.forecast.validFromUtc, language) : '—'} – {data.forecast.validToUtc ? formatIst(data.forecast.validToUtc, language) : '—'}</dd></div>
        </dl>
        {data.warnings.length > 0 && <ul>{data.warnings.map((warning) => <li key={`${warning.code}-${warning.message}`}>{hi ? 'पूर्वानुमान अनुमान हैं और वास्तविक सड़क स्थिति से भिन्न हो सकते हैं। आगमन समय अनुमानित है।' : 'Forecasts are estimates and may differ from actual road conditions. Arrival times are approximate.'}</li>)}</ul>}
      </details>
      <footer className="powered-footer">
        <span>{hi ? 'Amazon Location Service और Open-Meteo द्वारा संचालित' : 'Powered by Amazon Location Service and Open-Meteo'}</span>
        <span>{hi ? 'अपडेट' : 'Updated'} {formatIst(data.forecast.fetchedAtUtc, language)}</span>
      </footer>
    </>
  )
}
