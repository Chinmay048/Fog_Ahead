import { useId, useState } from 'react'
import type { Place } from '@fogahead/contracts'
import { comboboxDisplayName } from '../lib/combobox'

interface Props {
  label: string
  places: Place[]
  value: string
  onChange: (id: string) => void
}

export function LocationCombobox({ label, places, value, onChange }: Props) {
  const id = useId()
  const listId = `${id}-list`
  const [editedQuery, setEditedQuery] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const query = comboboxDisplayName(places, value, editedQuery)
  const matches = places.filter((place) => place.name.toLowerCase().includes(query.toLowerCase()))

  const choose = (place: Place) => {
    onChange(place.id)
    setEditedQuery(null)
    setOpen(false)
    setActive(-1)
  }

  return (
    <div className="combobox">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        role="combobox"
        aria-controls={listId}
        aria-expanded={open}
        aria-autocomplete="list"
        aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
        value={query}
        onFocus={() => setOpen(true)}
        onBlur={() => { setOpen(false); setEditedQuery(null); setActive(-1) }}
        onChange={(event) => { setEditedQuery(event.target.value); setOpen(true); setActive(-1) }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') { event.preventDefault(); setOpen(true); setActive((i) => Math.min(i + 1, matches.length - 1)) }
          if (event.key === 'ArrowUp') { event.preventDefault(); setActive((i) => Math.max(i - 1, 0)) }
          if (event.key === 'Enter' && active >= 0) { event.preventDefault(); choose(matches[active]) }
          if (event.key === 'Escape') setOpen(false)
        }}
      />
      {open && (
        <ul id={listId} role="listbox" className="combobox-list">
          {matches.map((place, index) => (
            <li id={`${listId}-${index}`} role="option" aria-selected={place.id === value} className={active === index ? 'active' : ''} key={place.id}>
              <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => choose(place)}>{place.name}</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
