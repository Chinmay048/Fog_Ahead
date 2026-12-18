import type { AnalyzeResponse } from '@fogahead/contracts'
import type { Language } from '../i18n'
import { getVerdict } from '../lib/verdict'

interface Props {
  data: AnalyzeResponse
  departureIndex: number
  language: Language
}

const translations = {
  en: {
    verdict: 'Verdict',
    'Good to go': 'Mostly clear expected',
    'Use caution': 'Patchy fog expected',
    'Delay if you can': 'Dense fog expected, consider another time',
  },
  hi: {
    verdict: 'निर्णय',
    'Good to go': 'अधिकांशतः साफ़ रहने की संभावना',
    'Use caution': 'छिट-पुट कोहरे की संभावना',
    'Delay if you can': 'घना कोहरा अपेक्षित, दूसरा समय लें',
  },
} as const

export function VerdictCard({ data, departureIndex, language }: Props) {
  const verdict = getVerdict(data, departureIndex)
  const copy = translations[language]
  return (
    <section className={`verdict-card verdict-${verdict.level}`} aria-labelledby="verdict-heading">
      <div className="verdict-icon" aria-hidden="true">{verdict.level === 'go' ? '✓' : verdict.level === 'delay' ? '!' : '!'}</div>
      <div>
        <p>{copy.verdict}</p>
        <h2 id="verdict-heading">{copy[verdict.title as keyof typeof copy]}</h2>
        <span>{data.departures[departureIndex].totals.coverage >= 0.8
          ? (verdict.level === 'go'
            ? (language === 'hi' ? 'पूर्वानुमान के अनुसार कोई घना कोहरा अपेक्षित नहीं है। यह पूर्वानुमान अनुमान है।' : 'The forecast indicates no dense fog is expected. These are forecast estimates.')
            : (language === 'hi' ? 'पूर्वानुमान के अनुसार रास्ते पर सावधानी रखें; यह पूर्वानुमान अनुमान है।' : 'The forecast suggests caution along the route; these are forecast estimates.'))
          : (language === 'hi' ? 'पूर्वानुमान कवरेज सीमित है। यात्रा से पहले आधिकारिक सलाह देखें।' : 'Forecast coverage is limited. Check official advisories before travel.')}</span>
      </div>
    </section>
  )
}
