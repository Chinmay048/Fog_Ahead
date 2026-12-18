import type { AnalyzeResponse, SegmentBand } from '@fogahead/contracts'

const denser: Record<SegmentBand, number> = {
  lt200: 0,
  m200_500: 1,
  m500_1000: 2,
  m1000_5000: 3,
  ge5000: 4,
  unknown: 9,
}

export function findWorstFogPoint(data: AnalyzeResponse, departureIndex: number): [number, number] | null {
  const assessments = data.departures[departureIndex]?.assessments ?? []
  let worstId: string | undefined
  let worstRank = Number.POSITIVE_INFINITY
  let worstVisibility = Number.POSITIVE_INFINITY
  for (const assessment of assessments) {
    const rank = denser[assessment.band]
    const visibility = assessment.visibilityM ?? Number.POSITIVE_INFINITY
    if (rank < worstRank || (rank === worstRank && visibility < worstVisibility)) {
      worstRank = rank
      worstVisibility = visibility
      worstId = assessment.segmentId
    }
  }
  if (worstRank >= denser.ge5000) return null
  const segment = data.route.segments.find((item) => item.id === worstId)
  return segment?.midpoint ?? null
}
