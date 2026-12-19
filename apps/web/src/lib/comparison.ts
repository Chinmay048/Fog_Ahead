import type { AnalyzeResponse, DepartureResult } from '@fogahead/contracts'
import type { Language } from './bands'

const IST_OFFSET_MS = 330 * 60_000

export interface DepartureVisibilitySummary {
  below1Km: number
  at1To5Km: number
  at1To5Pct: number
}

export interface VisibilityContrast {
  departures: DepartureVisibilitySummary[]
  headline: string
}

export function shouldSuppressComparison(response: AnalyzeResponse): boolean {
  return response.comparison.verdict === 'suppressed_insufficient_coverage'
}

function formatIstHhMm(isoUtc: string): string {
  const ms = Date.parse(isoUtc)
  if (Number.isNaN(ms)) return isoUtc
  const ist = new Date(ms + IST_OFFSET_MS)
  return `${String(ist.getUTCHours()).padStart(2, '0')}:${String(ist.getUTCMinutes()).padStart(2, '0')}`
}

function formatHeadlineKm(km: number, language: Language): string {
  return `${Math.round(km)} ${language === 'hi' ? 'किमी' : 'km'}`
}

function summarizeDeparture(departure: DepartureResult): DepartureVisibilitySummary {
  const { byBandM, totalM } = departure.totals
  const below1KmM = (byBandM.lt200 ?? 0) + (byBandM.m200_500 ?? 0) + (byBandM.m500_1000 ?? 0)
  const at1To5M = byBandM.m1000_5000 ?? 0
  return {
    below1Km: Math.round((below1KmM / 1000) * 10) / 10,
    at1To5Km: Math.round((at1To5M / 1000) * 10) / 10,
    at1To5Pct: totalM > 0 ? Math.round((at1To5M / totalM) * 100) : 0,
  }
}

export function summarizeVisibilityContrast(
  response: AnalyzeResponse,
  language: Language = 'en',
): VisibilityContrast {
  const summaries = response.departures.map(summarizeDeparture)
  if (response.departures.length < 2) {
    return { departures: summaries, headline: '' }
  }

  const [depA, depB] = response.departures
  const [sumA, sumB] = summaries
  const timeA = formatIstHhMm(depA.departureUtc)
  const timeB = formatIstHhMm(depB.departureUtc)
  const mA = depA.totals.byBandM.m1000_5000 ?? 0
  const mB = depB.totals.byBandM.m1000_5000 ?? 0

  if (mA === mB) {
    if (mA === 0) {
      return {
        departures: summaries,
        headline: language === 'hi'
          ? `दोनों प्रस्थान (${timeA} या ${timeB}) के लिए कम दृश्यता (1 से 5 किमी) का पूर्वानुमान नहीं है।`
          : `No reduced visibility (1 to 5 km) is forecast for either departure (${timeA} or ${timeB}).`,
      }
    }
    const kmA = formatHeadlineKm(sumA.at1To5Km, language)
    return {
      departures: summaries,
      headline: language === 'hi'
        ? `दोनों प्रस्थान (${timeA} और ${timeB}) में मार्ग का ${kmA} (${sumA.at1To5Pct}%) हिस्सा कम दृश्यता (1 से 5 किमी) में अनुमानित है।`
        : `Both departures (${timeA} and ${timeB}) have ${kmA} (${sumA.at1To5Pct}%) of the route forecast at reduced visibility (1 to 5 km).`,
    }
  }

  const aHigher = mA > mB
  const higherSum = aHigher ? sumA : sumB
  const lowerSum = aHigher ? sumB : sumA
  const higherTime = aHigher ? timeA : timeB
  const lowerTime = aHigher ? timeB : timeA
  const higherKm = formatHeadlineKm(higherSum.at1To5Km, language)
  const lowerKm = formatHeadlineKm(lowerSum.at1To5Km, language)
  const lowerPctPart = lowerSum.at1To5Pct > 0 ? ` (${lowerSum.at1To5Pct}%)` : ''

  return {
    departures: summaries,
    headline: language === 'hi'
      ? `प्रस्थान ${higherTime}: मार्ग का ${higherKm} (${higherSum.at1To5Pct}%) हिस्सा कम दृश्यता (1 से 5 किमी) में अनुमानित है। प्रस्थान ${lowerTime}: ${lowerKm}${lowerPctPart}।`
      : `Leaving at ${higherTime}: ${higherKm} (${higherSum.at1To5Pct}%) of the route is forecast at reduced visibility (1 to 5 km). Leaving at ${lowerTime}: ${lowerKm}${lowerPctPart}.`,
  }
}
