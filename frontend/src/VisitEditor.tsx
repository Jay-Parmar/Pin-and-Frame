import { Check, MapPin, MapPinned, Pencil } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import type { ClipboardEvent, FormEvent } from 'react'
import { api, messageFor } from './api'
import type { Coordinates, Place, TripDetail, Visit } from './catalog'
import { useUnsavedChanges } from './navigation'
import { SafeTravelMap } from './SafeTravelMap'
import './trips.css'

interface VisitEditorProps {
  trip: TripDetail
  places: Place[]
  visit?: Visit
  hint?: Coordinates
  onSave: (saved: Pick<Visit, 'id' | 'assignment_version'>) => void
  onPlaceSaved?: () => void
  onDirtyChange?: (dirty: boolean) => void
  onCancel?: () => void
}

function placeDraft(point?: Coordinates, name = '') {
  return {
    name,
    latitude: point ? String(point.latitude) : '',
    longitude: point ? String(point.longitude) : '',
  }
}

export function VisitEditor({ trip, places, visit: current, hint, onSave, onPlaceSaved, onDirtyChange, onCancel }: VisitEditorProps) {
  const [visit] = useState(current)
  const nextPosition = trip.visits.reduce((last, item) => Math.max(last, item.position), 0) + 1
  const [initialDate] = useState(visit?.visited_on ?? trip.visits.at(-1)?.visited_on ?? trip.start_date)
  const [initialPosition] = useState(String(visit?.position ?? nextPosition))
  const [date, setDate] = useState(initialDate)
  const [position, setPosition] = useState(initialPosition)
  const [existingPlace, setExistingPlace] = useState(visit?.place.id ?? '')
  const [newPlace, setNewPlace] = useState(() => placeDraft(hint))
  const [sharedPlace, setSharedPlace] = useState<ReturnType<typeof placeDraft> | null>(null)
  const [originalPlace, setOriginalPlace] = useState<Place>()
  const editingPlace = sharedPlace !== null
  const draft = sharedPlace ?? newPlace
  const updateDraft = editingPlace ? setSharedPlace : setNewPlace
  const { latitude, longitude } = draft
  const [showMap, setShowMap] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const placeName = useRef<HTMLInputElement>(null)
  const editButton = useRef<HTMLButtonElement>(null)
  const selectedPlace = places.find((place) => place.id === existingPlace)
    ?? (visit?.place.id === existingPlace ? visit.place : undefined)
  const previous = placeDraft(originalPlace, originalPlace?.name)
  const initial = placeDraft(hint)
  const changedPlace = editingPlace && (draft.name !== previous.name
    || latitude !== previous.latitude || longitude !== previous.longitude)
  const dirty = changedPlace || existingPlace !== (visit?.place.id ?? '') || date !== initialDate
    || position !== initialPosition || newPlace.name !== ''
    || newPlace.latitude !== initial.latitude || newPlace.longitude !== initial.longitude
  useUnsavedChanges(dirty || busy, onDirtyChange)

  const points = useMemo(() => {
    const lat = Number(latitude)
    const lon = Number(longitude)
    return latitude && longitude && Math.abs(lat) <= 90 && Math.abs(lon) <= 180
      ? [{ id: 'new', name: 'New place', latitude: lat, longitude: lon }]
      : []
  }, [latitude, longitude])

  function pickCoordinates(coordinates: Coordinates) {
    if (!busy) updateDraft(placeDraft(coordinates, draft.name))
  }

  function pasteCoordinates(event: ClipboardEvent<HTMLInputElement>) {
    const pair = event.clipboardData.getData('text').trim().split(/\s*,\s*|\s+/)
    if (pair.length !== 2 || !pair.every((part) => /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(part))) return
    const [latitude, longitude] = pair.map(Number)
    if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return
    event.preventDefault()
    pickCoordinates({ latitude, longitude })
  }

  function choosePlace(id: string) {
    setExistingPlace(id)
    setShowMap(false)
    setNotice('')
    setError('')
  }

  function editPlace() {
    if (!selectedPlace) return
    setOriginalPlace(selectedPlace)
    setSharedPlace(placeDraft(selectedPlace, selectedPlace.name))
    setError('')
    setNotice('')
    requestAnimationFrame(() => placeName.current?.focus())
  }

  function cancelPlaceEdit() {
    if (changedPlace && !window.confirm('Discard changes to this place?')) return
    setSharedPlace(null)
    setError('')
    setShowMap(false)
    requestAnimationFrame(() => editButton.current?.focus())
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    setError('')
    setNotice('')
    const conflict = trip.visits.find((stop) => stop.position === Number(position) && stop.id !== visit?.id)
    if (!editingPlace && conflict) {
      setError(`Stop ${position} is already used by ${conflict.place.name}. Choose a free number such as ${nextPosition}.`)
      return
    }
    setBusy(true)
    const placeValues = {
      name: draft.name.trim(),
      latitude: Number(latitude),
      longitude: Number(longitude),
    }
    try {
      if (editingPlace) {
        await api(`places/${existingPlace}/`, {
          method: 'PATCH', body: { ...placeValues, version: originalPlace?.version },
        })
        setSharedPlace(null)
        setShowMap(false)
        setNotice('Place updated for all visits.')
        if (form.isConnected) onPlaceSaved?.()
        requestAnimationFrame(() => editButton.current?.focus())
        return
      }
      const saved = await api<Pick<Visit, 'id' | 'assignment_version'>>(visit ? `visits/${visit.id}/` : 'visits/', {
        method: visit ? 'PATCH' : 'POST',
        body: {
          trip: trip.id, visited_on: date, position: Number(position), version: visit?.version,
          ...(existingPlace ? { place: existingPlace } : { new_place: placeValues }),
        },
      })
      if (form.isConnected) onSave(saved)
    } catch (error) {
      setError(messageFor(error))
    } finally {
      setBusy(false)
    }
  }

  const query = newPlace.name.trim().toLocaleLowerCase()
  const matches = !existingPlace && query.length >= 2
    ? places.filter((place) => place.name.toLocaleLowerCase().includes(query)).slice(0, 3)
    : []

  return (
    <form className="form-stack workflow-visit-form stop-form" onSubmit={save} aria-busy={busy}>
      {editingPlace && <p className="stop-form-note">Changes apply to every visit to this place.</p>}
      <div className="form-row stop-place">
        {!editingPlace && (
          <label>Place
            <select value={existingPlace} disabled={busy} onChange={(event) => choosePlace(event.target.value)}>
              <option value="">New place</option>
              {existingPlace && !places.some((place) => place.id === existingPlace) && <option value={existingPlace}>{selectedPlace?.name ?? 'Saved place'}</option>}
              {places.length > 0 && (
                <optgroup label="Saved places">
                  {places.map((place) => <option key={place.id} value={place.id}>{place.name}</option>)}
                </optgroup>
              )}
            </select>
          </label>
        )}
        {(!existingPlace || editingPlace) && (
          <label>Place name
            <input ref={placeName} name="name" placeholder="Name this place" value={draft.name} onChange={(event) => updateDraft({ ...draft, name: event.target.value })}
              maxLength={200} disabled={busy} required />
          </label>
        )}
        {selectedPlace && !editingPlace && (
          <button ref={editButton} type="button" className="button" disabled={busy} onClick={editPlace}><Pencil size={15} aria-hidden="true" />Edit saved place</button>
        )}
      </div>
      {matches.length > 0 && (
        <div className="stop-matches">
          <p className="muted">Reuse a saved place</p>
          {matches.map((place) => (
            <button key={place.id} className="button quiet" type="button" disabled={busy} onClick={() => choosePlace(place.id)}>
              <MapPin size={14} aria-hidden="true" />
              <span>{place.name}</span>
              <small>{place.latitude.toFixed(4)}, {place.longitude.toFixed(4)}</small>
            </button>
          ))}
        </div>
      )}
      {selectedPlace && !editingPlace && (
        <p className="muted stop-location"><MapPin size={15} aria-hidden="true" />{selectedPlace.latitude}, {selectedPlace.longitude}</p>
      )}
      {(!existingPlace || editingPlace) && (
        <div className="stop-location-fields">
          <div className="section-heading">
            <p>Location</p>
            <button type="button" className="button quiet" onClick={() => setShowMap(!showMap)} disabled={busy} aria-expanded={showMap}>
              <MapPinned size={16} aria-hidden="true" />{showMap ? 'Close picker' : 'Pick on map'}
            </button>
          </div>
          {showMap && <SafeTravelMap points={points} onPick={pickCoordinates} />}
          <div className="form-row">
            <label>Latitude
              <input type="number" min="-90" max="90" step="any" placeholder="−90 to 90" value={latitude} onPaste={pasteCoordinates}
                onChange={(event) => updateDraft({ ...draft, latitude: event.target.value })} disabled={busy} required />
            </label>
            <label>Longitude
              <input type="number" min="-180" max="180" step="any" placeholder="−180 to 180" value={longitude} onPaste={pasteCoordinates}
                onChange={(event) => updateDraft({ ...draft, longitude: event.target.value })} disabled={busy} required />
            </label>
          </div>
          <p className="muted">{hint && !editingPlace && latitude === initial.latitude && longitude === initial.longitude
            ? 'Using the imported GPS location.'
            : 'You can paste a latitude, longitude pair into either field.'}</p>
        </div>
      )}
      {!editingPlace && (
        <div className="form-row stop-date">
          <label>Visit date<input type="date" name="visited_on" min={trip.start_date} max={trip.end_date} value={date} onChange={(event) => setDate(event.target.value)} disabled={busy} required /></label>
          <label>Stop order<input type="number" name="position" min="1" max="2147483647" value={position} onChange={(event) => setPosition(event.target.value)} disabled={busy} required /></label>
        </div>
      )}
      {visit && !editingPlace && visit.place.id !== existingPlace && <p className="muted">Photos assigned to this stop will move to its new place.</p>}
      {notice && <p className="success" role="status">{notice}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button className="button primary" disabled={busy}>
          <Check size={16} aria-hidden="true" />{busy ? 'Saving…' : editingPlace ? 'Save place' : 'Save stop'}
        </button>
        {(editingPlace || onCancel) && <button type="button" className="button quiet" disabled={busy} onClick={() => {
          if (editingPlace) cancelPlaceEdit()
          else if (!dirty || window.confirm('Discard changes to this stop?')) onCancel?.()
        }}>Cancel</button>}
      </div>
    </form>
  )
}
