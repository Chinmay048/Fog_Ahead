import type { AnalyzeResponse } from '@fogahead/contracts'
import { copy, type Language } from '../i18n'
import { formatKm } from '../lib/bands'
import { formatIst } from '../lib/format'
import { getVerdict } from '../lib/verdict'

interface Props {
  data: AnalyzeResponse
  departureIndex: number
  isCompare: boolean
  language: Language
}

function buildVerdictHeadline(
  data: AnalyzeResponse,
  departureIndex: number,
  isCompare: boolean,
  language: Language,
): { title: string; reason: string } {
  const t = copy[language]
  const dep = data.departures[departureIndex]
  const fogM = dep.totals.lowerVisibilityM ?? 0
  const hazyM = dep.totals.byBandM.m1000_5000 ?? 0

  if (isCompare) {
    const verdict = data.comparison.verdict
    if (verdict === 'suppressed_insufficient_coverage') {
      return { title: t.suppress, reason: t.suppressHelp }
    }
    if (verdict === 'no_material_difference') {
      const hazyA = data.departures[0].totals.byBandM.m1000_5000 ?? 0
      const hazyB = data.departures[1].totals.byBandM.m1000_5000 ?? 0
      const diffKm = Math.round(Math.abs(hazyA - hazyB) / 1000)
      if (diffKm > 0) {
        const betterOpt = hazyA < hazyB ? t.optionA : t.optionB
        return {
          title: language === 'hi'
            ? `घने कोहरे में कोई अंतर नहीं। ${betterOpt} में ${diffKm} किमी कम दृश्यता (1 से 5 किमी) कम है।`
            : `No dense-fog difference. ${betterOpt} has ${diffKm} km less reduced visibility (1 to 5 km)`,
          reason: data.comparison.reasons[0] ?? '',
        }
      }
      return {
        title: language === 'hi' ? 'दोनों समय लगभग एक जैसे हैं' : 'Both times look similar',
        reason: data.comparison.reasons[0] ?? '',
      }
    }
    const betterIdx = verdict === 'A_lower_forecast_exposure' ? 0 : 1
    const betterOpt = betterIdx === 0 ? t.optionA : t.optionB
    const betterTime = formatIst(data.departures[betterIdx].departureUtc, language)
    const worseIdx = betterIdx === 0 ? 1 : 0
    const betterBelow5 = (data.departures[betterIdx].totals.lowerVisibilityM ?? 0) + (data.departures[betterIdx].totals.byBandM.m1000_5000 ?? 0)
    const worseBelow5 = (data.departures[worseIdx].totals.lowerVisibilityM ?? 0) + (data.departures[worseIdx].totals.byBandM.m1000_5000 ?? 0)
    const diffKm = Math.max(0, Math.round((worseBelow5 - betterBelow5) / 1000))

    if (language === 'hi') {
      return {
        title: `${betterOpt} (${betterTime}) ज़्यादा साफ़ दिखता है`,
        reason: diffKm > 0 ? `इसमें लगभग ${diffKm} किमी कम धुंध या कोहरा है।` : '',
      }
    }
    return {
      title: `${betterOpt} (${betterTime}) looks clearer`,
      reason: diffKm > 0 ? `About ${diffKm} km less fog or haze along the way.` : '',
    }
  }

  const v = getVerdict(data, departureIndex)
  if (dep.totals.coverage < 0.8) {
    return {
      title: language === 'hi' ? 'इस रास्ते की पूरी जानकारी नहीं है' : 'Not enough forecast data for this route',
      reason: '',
    }
  }
  if (v.level === 'go') {
    const hazeNote = hazyM > 0
      ? (language === 'hi'
          ? `लगभग ${formatKm(hazyM, 'hi')} पर 1–5 किमी कम दृश्यता (धुंध/कोहरा) का अनुमान है।`
          : `About ${formatKm(hazyM, 'en')} forecast with 1–5 km reduced visibility (haze/mist).`)
      : ''
    return {
      title: language === 'hi' ? 'घने कोहरे का पूर्वानुमान नहीं' : 'No dense fog forecast',
      reason: hazeNote,
    }
  }
  return {
    title: language === 'hi' ? `रास्ते में ${formatKm(fogM, 'hi')} पर कोहरे का अनुमान` : `Fog likely on ${formatKm(fogM, 'en')} of this route`,
    reason: '',
  }
}

export function VerdictCard({
  data,
  departureIndex,
  isCompare,
  language,
}: Props) {
  const t = copy[language]
  const dep = data.departures[departureIndex]
  const clearM = dep.totals.byBandM.ge5000 ?? 0
  const hazyM = dep.totals.byBandM.m1000_5000 ?? 0
  const fogM = dep.totals.lowerVisibilityM ?? 0
  const unknownM = dep.totals.unknownM ?? 0
  const totalM = dep.totals.totalM || data.route.totalDistanceM
  const knownM = Math.max(0, totalM - unknownM)
  const { title, reason } = buildVerdictHeadline(data, departureIndex, isCompare, language)

  const summaryParts = [
    `${formatKm(clearM, language)} ${t.clearShort}`,
    `${formatKm(hazyM, language)} ${t.hazyShort}`,
    `${formatKm(fogM, language)} ${t.fogShort}`,
  ]
  if (unknownM > 0) {
    summaryParts.push(`${formatKm(unknownM, language)} ${t.unknownShort}`)
  }

  const coverageSentence = language === 'hi'
    ? `${t.coverageOf} ${formatKm(totalM, 'hi')} ${t.ofTotalKm} ${formatKm(knownM, 'hi')} की जानकारी उपलब्ध है।`
    : `${t.coverageOf} ${formatKm(knownM, 'en').replace(/ km$/, '')} ${t.ofTotalKm} ${formatKm(totalM, 'en')}.`

  return (
    <section className="verdict-card" aria-labelledby="verdict-heading">
      <h2 id="verdict-heading" className="verdict-title">{title}</h2>
      {reason && <p className="verdict-reason">{reason}</p>}
      <p className="verdict-summary-line tabular-num">{summaryParts.join(' · ')}</p>
      <p className="verdict-coverage-line">{coverageSentence}</p>
    </section>
  )
}
