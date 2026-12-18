import type { Place } from '@fogahead/contracts'

// TODO: Replace with backend place list if available; IDs must match API/fixtures.
export const locations: Place[] = [
  { id: 'delhi-kashmere-gate', name: 'Delhi (Kashmere Gate)', position: [77.228, 28.667] },
  { id: 'agra-fort', name: 'Agra Fort', position: [78.021, 27.18] },
]

export const popularCorridors = [
  { originId: 'delhi-kashmere-gate', destinationId: 'agra-fort', label: 'Delhi → Agra' },
]
