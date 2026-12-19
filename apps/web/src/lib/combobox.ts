import type { Place, PlacePoint } from '@fogahead/contracts'

export function comboboxDisplayName(
  places: Place[],
  value: string,
  editedQuery: string | null,
  selectedPoint?: PlacePoint | null,
): string {
  if (editedQuery !== null) return editedQuery
  if (selectedPoint) return selectedPoint.label
  return places.find((place) => place.id === value)?.name ?? ''
}
