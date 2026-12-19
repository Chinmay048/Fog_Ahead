import type { ComparisonVerdict, SegmentBand } from '@fogahead/contracts'

export type Language = 'en' | 'hi'

export const SEGMENT_BANDS: readonly SegmentBand[] = [
  'lt200',
  'm200_500',
  'm500_1000',
  'm1000_5000',
  'ge5000',
  'unknown',
]

export const BAND_COLORS: Record<SegmentBand, string> = {
  lt200: '#7A1F33',
  m200_500: '#7A1F33',
  m500_1000: '#C8553D',
  m1000_5000: '#D9A441',
  ge5000: '#2F8F6B',
  unknown: '#B8BEC2',
}

const bandLabels: Record<Language, Record<SegmentBand, string>> = {
  en: {
    lt200: 'Under 200 m',
    m200_500: '200–500 m',
    m500_1000: '500–1,000 m',
    m1000_5000: 'Reduced visibility (1 to 5 km)',
    ge5000: '5 km or more',
    unknown: 'Unknown',
  },
  hi: {
    lt200: 'बहुत घना कोहरा (200 मीटर से कम)',
    m200_500: 'घना कोहरा (200–500 मीटर)',
    m500_1000: 'कोहरा (500–1,000 मीटर)',
    m1000_5000: 'कम दिखाई देना (1 से 5 किमी)',
    ge5000: 'साफ़ दिखाई देना (5 किमी+)',
    unknown: 'जानकारी उपलब्ध नहीं',
  },
}

const warningCopy: Record<Language, Record<string, string>> = {
  en: {
    PARTIAL_COVERAGE: 'Some route segments do not have usable forecast visibility.',
    ETA_APPROXIMATED: 'Arrival times along the route are approximated from total duration.',
    FORECAST_STALE: 'Forecast data may be stale relative to the current time.',
    ROUTE_PREDEFINED: 'Using a predefined fallback route instead of live routing.',
    SAMPLE_DATA: 'Showing sample fixture data, not a live forecast.',
    GRID_COARSER_THAN_SAMPLING: 'The weather model grid is coarser than the route sampling interval.',
    MODEL_RUN_TIME_UNAVAILABLE: 'The weather provider did not supply a model run timestamp.',
    COMPARISON_SUPPRESSED: 'Departure comparison is suppressed due to insufficient forecast coverage.',
    DISTANCE_DISCREPANCY: 'Provider route distance differs from the Haversine distance by more than 2%; provider distance is retained.',
  },
  hi: {
    PARTIAL_COVERAGE: 'मार्ग के कुछ हिस्सों के लिए उपयोगी पूर्वानुमान उपलब्ध नहीं है।',
    ETA_APPROXIMATED: 'मार्ग के लिए आगमन समय कुल अवधि के आधार पर अनुमानित हैं।',
    FORECAST_STALE: 'वर्तमान समय की तुलना में पूर्वानुमान डेटा पुराना हो सकता है।',
    ROUTE_PREDEFINED: 'लाइव रूटिंग के बजाय पूर्व-निर्धारित मार्ग का उपयोग किया जा रहा है।',
    SAMPLE_DATA: 'यह नमूना डेटा है, लाइव पूर्वानुमान नहीं।',
    GRID_COARSER_THAN_SAMPLING: 'मौसम मॉडल ग्रिड मार्ग नमूना अंतराल से बड़ा है।',
    MODEL_RUN_TIME_UNAVAILABLE: 'मौसम प्रदाता ने मॉडल रन समय उपलब्ध नहीं कराया।',
    COMPARISON_SUPPRESSED: 'अपर्याप्त पूर्वानुमान उपलब्धता के कारण तुलना रोकी गई है।',
    DISTANCE_DISCREPANCY: 'प्रदाता मार्ग दूरी हैवरसाइन दूरी से 2% से अधिक भिन्न है; प्रदाता दूरी ही रखी गई है।',
  },
}

const verdictLabels: Record<Language, Record<ComparisonVerdict, string>> = {
  en: {
    A_lower_forecast_exposure: 'Departure A has lower forecast exposure',
    B_lower_forecast_exposure: 'Departure B has lower forecast exposure',
    no_material_difference: 'No material difference in forecast exposure between departures',
    suppressed_insufficient_coverage: 'Insufficient forecast coverage to compare departures',
  },
  hi: {
    A_lower_forecast_exposure: 'पहला समय (A) चुनने पर कम कोहरे का अनुमान है',
    B_lower_forecast_exposure: 'दूसरा समय (B) चुनने पर कम कोहरे का अनुमान है',
    no_material_difference: 'दोनों समय के अनुमान में कोई बड़ा अंतर नहीं है',
    suppressed_insufficient_coverage: 'तुलना दिखाने के लिए पर्याप्त जानकारी उपलब्ध नहीं है',
  },
}

export interface BandBreakdownRow {
  band: SegmentBand
  metres: number
  kmText: string
  pct: number
}

export function formatKm(metres: number, language: Language = 'en'): string {
  const unit = language === 'hi' ? 'किमी' : 'km'
  const km = metres / 1000
  const text = Number.isInteger(km) ? String(km) : km.toFixed(1)
  return `${text} ${unit}`
}

export function buildBandBreakdown(
  byBandM: Record<SegmentBand, number>,
  totalM: number,
  language: Language = 'en',
): BandBreakdownRow[] {
  return SEGMENT_BANDS.map((band) => {
    const metres = byBandM[band] ?? 0
    const pct = totalM > 0 ? Math.round((metres / totalM) * 1000) / 10 : 0
    return {
      band,
      metres,
      kmText: formatKm(metres, language),
      pct,
    }
  })
}

export function bandLabel(band: SegmentBand, language: Language = 'en'): string {
  return bandLabels[language][band]
}

export function warningText(code: string, fallbackMessage: string, language: Language = 'en'): string {
  return warningCopy[language][code] ?? fallbackMessage
}

export function verdictLabel(verdict: ComparisonVerdict, language: Language = 'en'): string {
  return verdictLabels[language][verdict]
}

export function formatVisibility(visibilityM: number | null, language: Language = 'en'): string {
  if (visibilityM === null) {
    return language === 'hi' ? 'जानकारी उपलब्ध नहीं' : 'No forecast available'
  }
  if (visibilityM < 1000) {
    return `${Math.round(visibilityM)} ${language === 'hi' ? 'मीटर' : 'm'}`
  }
  const km = visibilityM / 1000
  return `${Number.isInteger(km) ? String(km) : km.toFixed(1)} ${language === 'hi' ? 'किमी' : 'km'}`
}
