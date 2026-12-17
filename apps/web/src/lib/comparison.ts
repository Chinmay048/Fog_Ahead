import type { AnalyzeResponse } from '@fogahead/contracts'

export function shouldSuppressComparison(response: AnalyzeResponse): boolean {
  return response.comparison.verdict === 'suppressed_insufficient_coverage'
    || response.departures.some((departure) => departure.totals.coverage < 0.8)
}
