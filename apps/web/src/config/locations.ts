import type { Place } from '@fogahead/contracts'
import type { Language } from '../i18n'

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

export const placeNamesHi: Record<string, string> = {
  'delhi-kashmere-gate': 'दिल्ली (कश्मीरी गेट)',
  'agra-fort': 'आगरा किला',
  'lucknow-charbagh': 'लखनऊ (चारबाग)',
  'chandigarh-isbt-17': 'चंडीगढ़ (सेक्टर 17 बस स्टैंड)',
  'jaipur-sindhi-camp': 'जयपुर (सिंधी कैंप)',
  'amritsar-junction': 'अमृतसर जंक्शन',
  'bareilly-junction': 'बरेली जंक्शन',
  'kanpur-central': 'कानपुर सेंट्रल',
}

export function localizePlaceName(id: string, fallbackName: string, language: Language): string {
  if (language === 'hi') {
    return placeNamesHi[id] ?? fallbackName
  }
  return fallbackName
}

export const popularCorridors = [
  { originId: 'delhi-kashmere-gate', destinationId: 'agra-fort', label: 'Delhi → Agra', labelHi: 'दिल्ली → आगरा' },
  { originId: 'bareilly-junction', destinationId: 'lucknow-charbagh', label: 'Bareilly → Lucknow', labelHi: 'बरेली → लखनऊ' },
  { originId: 'delhi-kashmere-gate', destinationId: 'chandigarh-isbt-17', label: 'Delhi → Chandigarh', labelHi: 'दिल्ली → चंडीगढ़' },
  { originId: 'kanpur-central', destinationId: 'lucknow-charbagh', label: 'Kanpur → Lucknow', labelHi: 'कानपुर → लखनऊ' },
]
