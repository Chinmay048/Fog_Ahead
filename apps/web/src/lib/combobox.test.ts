import { describe, expect, it } from 'vitest'
import { comboboxDisplayName } from './combobox'

const places = [
  { id: 'delhi-kashmere-gate', name: 'Delhi (Kashmere Gate)', position: [77.228, 28.667] as [number, number] },
  { id: 'agra-fort', name: 'Agra Fort', position: [78.021, 27.18] as [number, number] },
]

describe('combobox display text', () => {
  it('syncs to a changed selected value', () => {
    expect(comboboxDisplayName(places, 'agra-fort', null)).toBe('Agra Fort')
  })
  it('preserves an active edit', () => {
    expect(comboboxDisplayName(places, 'agra-fort', 'Agra')).toBe('Agra')
  })
})
