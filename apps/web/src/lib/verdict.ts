import type { AnalyzeResponse } from '@fogahead/contracts'

export type VerdictLevel = 'go' | 'caution' | 'delay'

export function getVerdict(data: AnalyzeResponse, departureIndex = 0): { level: VerdictLevel; title: string } {
  const departure = data.departures[departureIndex]
  const denseM = departure.totals.lowerVisibilityM
  const routeM = departure.totals.totalM || data.route.totalDistanceM
  const coverage = departure.totals.coverage
  if (coverage < 0.8) return { level: 'caution', title: 'Use caution' }
  if (denseM === 0) return { level: 'go', title: 'No dense fog forecast' }
  if (denseM / routeM >= 0.3) return { level: 'delay', title: 'Delay if you can' }
  return { level: 'caution', title: 'Use caution' }
}
