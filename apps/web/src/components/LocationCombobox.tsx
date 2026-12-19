import { useEffect, useId, useState, type ReactNode } from 'react'
import type { Place, PlacePoint, PlaceSuggestion } from '@fogahead/contracts'
import type { Language } from '../i18n'
import { localizePlaceName } from '../config/locations'
import { searchPlaces } from '../services/analyzeApi'

interface Props {
  label: string
  places: Place[]
  value: string
  selectedPoint?: PlacePoint | null
  onChange: (id: string) => void
  onSelectPoint?: (point: PlacePoint) => void
  language?: Language
  icon?: ReactNode
}

export function LocationCombobox({ label, places, value, selectedPoint = null, onChange, onSelectPoint, language = 'en', icon }: Props) {
  const id = useId()
  const listId = `${id}-list`
  const [editedQuery, setEditedQuery] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [remote, setRemote] = useState<PlaceSuggestion[]>([])

  const selectedPlace = places.find((place) => place.id === value)
  const selectedLabel = selectedPoint
    ? selectedPoint.label
    : selectedPlace
      ? localizePlaceName(selectedPlace.id, selectedPlace.name, language)
      : ''
  const query = editedQuery ?? selectedLabel

  const q = query.trim().toLowerCase()
  const trimmed = (editedQuery ?? '').trim()

  useEffect(() => {
    if (!open || trimmed.length < 3 || !onSelectPoint) return
    let cancelled = false
    const timer = globalThis.setTimeout(() => {
      searchPlaces(trimmed)
        .then((items) => { if (!cancelled) setRemote(items) })
        .catch(() => { if (!cancelled) setRemote([]) })
    }, 300)
    return () => {
      cancelled = true
      globalThis.clearTimeout(timer)
    }
  }, [open, trimmed, onSelectPoint])

  const visibleRemote = open && trimmed.length >= 3 && onSelectPoint ? remote : []

  const matches = editedQuery === null || q === ''
    ? places
    : places.filter((place) => {
        const localized = localizePlaceName(place.id, place.name, language).toLowerCase()
        return localized.includes(q) || place.name.toLowerCase().includes(q)
      })

  const totalOptions = matches.length + visibleRemote.length

  const choose = (place: Place) => {
    onChange(place.id)
    setEditedQuery(null)
    setRemote([])
    setOpen(false)
    setActive(-1)
  }

  const chooseRemote = (suggestion: PlaceSuggestion) => {
    onSelectPoint?.({ lat: suggestion.lat, lon: suggestion.lon, label: suggestion.label })
    setEditedQuery(null)
    setRemote([])
    setOpen(false)
    setActive(-1)
  }

  return (
    <div className="combobox">
      <label htmlFor={id}>{label}</label>
      <div className="combobox-input-wrap">
        {icon && <span className="combobox-icon" aria-hidden="true">{icon}</span>}
        <input
          id={id}
          role="combobox"
          aria-controls={listId}
          aria-expanded={open}
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
          className={icon ? 'has-icon' : undefined}
          value={query}
          onFocus={() => setOpen(true)}
          onBlur={() => { setOpen(false); setEditedQuery(null); setActive(-1) }}
          onChange={(event) => { setEditedQuery(event.target.value); setOpen(true); setActive(-1) }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') { event.preventDefault(); setOpen(true); setActive((i) => Math.min(i + 1, totalOptions - 1)) }
            if (event.key === 'ArrowUp') { event.preventDefault(); setActive((i) => Math.max(i - 1, 0)) }
            if (event.key === 'Enter' && active >= 0) {
              event.preventDefault()
              if (active < matches.length && matches[active]) choose(matches[active])
              else if (visibleRemote[active - matches.length]) chooseRemote(visibleRemote[active - matches.length])
            }
            if (event.key === 'Escape') setOpen(false)
          }}
        />
      </div>
      {open && (
        <ul id={listId} role="listbox" className="combobox-list">
          {matches.map((place, index) => (
            <li id={`${listId}-${index}`} role="option" aria-selected={place.id === value} className={active === index ? 'active' : ''} key={place.id}>
              <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => choose(place)}>
                {localizePlaceName(place.id, place.name, language)}
              </button>
            </li>
          ))}
          {visibleRemote.map((item, rIndex) => {
            const index = matches.length + rIndex
            return (
              <li id={`${listId}-${index}`} role="option" aria-selected={false} className={active === index ? 'active' : ''} key={item.placeId}>
                <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => chooseRemote(item)}>
                  {item.label}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
