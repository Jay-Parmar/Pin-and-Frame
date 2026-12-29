import { ChevronRight, Search, X, ZoomIn } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { ArchiveCover, searchWords } from './ArchiveCover'
import type { Pin } from './catalog'

export type MapPoint = Omit<Pin, 'photo_count'> & { photo_count?: number }

// Leaflet owns the marker nodes. Use textContent throughout for user-entered names.
export function memoryPin(pins: MapPoint[]) {
  const first = pins[0]
  const count = pins.length
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'memory-pin'
  button.title = count > 1 ? count + ' nearby places' : first.name
  button.setAttribute('aria-label', button.title)

  for (let i = Math.min(count, 3) - 1; i >= 0; i--) {
    const frame = document.createElement('span')
    frame.className = 'pin-frame'
    frame.dataset.layer = String(i)
    const src = pins[i].cover
    if (src) {
      const image = document.createElement('img')
      image.alt = ''
      image.decoding = 'async'
      image.src = src
      image.draggable = false
      image.onerror = () => image.remove()
      frame.appendChild(image)
    }
    button.appendChild(frame)
  }
  if (count > 1) {
    button.setAttribute('aria-expanded', 'false')
    const badge = document.createElement('span')
    badge.className = 'pin-count'
    badge.textContent = String(count)
    button.appendChild(badge)
  }
  const label = document.createElement('small')
  label.textContent = button.title
  button.appendChild(label)
  return button
}

export function NearbyPlaces({ pins, selected, onDismiss, onZoom, onSelect }: {
  pins: MapPoint[]
  selected?: string | null
  onDismiss: () => void
  onZoom?: () => void
  onSelect: (id: string) => void
}) {
  const [search, setSearch] = useState('')
  const close = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const query = searchWords(search)
  const visible = query ? pins.filter(pin => searchWords(pin.name).includes(query)) : pins
  const total = pins.reduce((count, pin) => count + (pin.photo_count ?? 0), 0)
  useEffect(() => { close.current?.focus({ preventScroll: true }) }, [])
  useEffect(() => { if (list.current) list.current.scrollTop = 0 }, [query])

  return (
    <div className="map-nearby" role="region" aria-label="Nearby places"
      onKeyDown={event => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        onDismiss()
      }}>
      <div className="map-nearby-heading">
        <div>
          <strong>{pins.length} nearby places</strong>
          {total > 0 && <small>{total.toLocaleString()} {total === 1 ? 'item' : 'items'}</small>}
        </div>
        <button type="button" ref={close} aria-label="Close nearby places" onClick={onDismiss}><X size={17} aria-hidden="true" /></button>
      </div>
      {pins.length > 5 && (
        <div className="place-search">
          <Search size={16} aria-hidden="true" />
          <input type="search" aria-label="Search nearby places" placeholder="Find a place…" value={search}
            onChange={event => setSearch(event.target.value)} />
        </div>
      )}
      <ul ref={list}>
        {!visible.length && <li className="muted" role="status">No matching places.</li>}
        {visible.map(pin => (
          <li key={pin.id}>
            <button type="button" aria-pressed={pin.id === selected} onClick={() => onSelect(pin.id)}>
              <span className="nearby-cover"><ArchiveCover src={pin.cover} /></span>
              <strong>{pin.name}</strong>
              {!!pin.photo_count && <small>{pin.photo_count.toLocaleString()}</small>}
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      {onZoom && (
        <button className="cluster-zoom" type="button" onClick={onZoom}>
          <ZoomIn size={15} aria-hidden="true" />Zoom to group
        </button>
      )}
    </div>
  )
}
