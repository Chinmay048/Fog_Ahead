import type { Place } from '@fogahead/contracts'

// TODO: Replace with backend place list if available; IDs must match API/fixtures.
export const locations: Place[] = [
  { id: 'delhi-kashmere-gate', name: 'Delhi (Kashmere Gate)', position: [77.228, 28.667] },
  { id: 'agra-fort', name: 'Agra Fort', position: [78.021, 27.18] },
  { id: 'lucknow-charbagh', name: 'Lucknow (Charbagh)', position: [80.9231, 26.8324] },
  { id: 'chandigarh-isbt-17', name: 'Chandigarh (ISBT 17)', position: [76.7792, 30.7354] },
  { id: 'jaipur-sindhi-camp', name: 'Jaipur (Sindhi Camp)', position: [75.7996, 26.9225] },
  { id: 'amritsar-junction', name: 'Amritsar Junction', position: [74.8671, 31.6332] },
  { id: 'bareilly-junction', name: 'Bareilly Junction', position: [79.4103, 28.3381] },
  { id: 'kanpur-central', name: 'Kanpur Central', position: [80.3512, 26.4539] },
]

export const popularCorridors = [
  { originId: 'delhi-kashmere-gate', destinationId: 'agra-fort', label: 'Delhi → Agra' },
  { originId: 'bareilly-junction', destinationId: 'lucknow-charbagh', label: 'Bareilly → Lucknow' },
  { originId: 'delhi-kashmere-gate', destinationId: 'chandigarh-isbt-17', label: 'Delhi → Chandigarh' },
  { originId: 'kanpur-central', destinationId: 'lucknow-charbagh', label: 'Kanpur → Lucknow' },
]
