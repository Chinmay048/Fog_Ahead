import type { Place } from '@fogahead/contracts'

export function comboboxDisplayName(places: Place[], value: string, editedQuery: string | null): string {
  return editedQuery ?? places.find((place) => place.id === value)?.name ?? ''
}
