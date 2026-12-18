import { describe, expect, it } from 'vitest'
import type { AnalyzeResponse } from '@fogahead/contracts'
import { findWorstFogPoint } from './worstFog'

describe('findWorstFogPoint', () => {
  it('returns the midpoint of the densest known fog segment', () => {
    const data = {
      departures: [{
        assessments: [
          { segmentId: 's1', band: 'ge5000', visibilityM: 8000 },
          { segmentId: 's2', band: 'lt200', visibilityM: 80 },
          { segmentId: 's3', band: 'm500_1000', visibilityM: 700 },
        ],
      }],
      route: {
        segments: [
          { id: 's1', midpoint: [77.1, 28.1] },
          { id: 's2', midpoint: [77.5, 27.5] },
          { id: 's3', midpoint: [78, 27.2] },
        ],
      },
    } as unknown as AnalyzeResponse
    expect(findWorstFogPoint(data, 0)).toEqual([77.5, 27.5])
  })
})
