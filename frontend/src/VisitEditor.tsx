import { useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { api, messageFor } from './api'
import type { Coordinates, Place, TripDetail, Visit } from './catalog'
import { useUnsavedChanges } from './navigation'
import { SafeTravelMap } from './SafeTravelMap'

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

  function editPlace() {
    if (!selectedPlace) return
    setOriginalPlace(selectedPlace)
    setSharedPlace(placeDraft(selectedPlace, selectedPlace.name))
    setError('')
    setNotice('')
  }

  function cancelPlaceEdit() {
    if (changedPlace && !window.confirm('Discard changes to this place?')) return
    setSharedPlace(null)
    setError('')
    setShowMap(false)
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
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
        setNotice('Place updated for all visits. You can keep editing this stop.')
        onPlaceSaved?.()
        return
      }
      const saved = await api<Pick<Visit, 'id' | 'assignment_version'>>(visit ? `visits/${visit.id}/` : 'visits/', {
        method: visit ? 'PATCH' : 'POST',
        body: {
          trip: trip.id, visited_on: date, position: Number(position), version: visit?.version,
          ...(existingPlace ? { place: existingPlace } : { new_place: placeValues }),
        },
      })
      onSave(saved)
    } catch (error) {
      setError(messageFor(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="form-stack workflow-visit-form" onSubmit={save} aria-busy={busy}>
      <div className="workflow-place-select">
        <label>Place
          <select value={existingPlace} disabled={editingPlace || busy} onChange={(event) => {
            setExistingPlace(event.target.value)
            setShowMap(false)
            setNotice('')
            setError('')
          }}>
            <option value="">New place</option>
            {existingPlace && !places.some((place) => place.id === existingPlace) && <option value={existingPlace}>{selectedPlace?.name ?? 'Saved place'}</option>}
            {places.map((place) => <option key={place.id} value={place.id}>{place.name}</option>)}
          </select>
        </label>
        {selectedPlace && !editingPlace && (
          <button type="button" className="button" disabled={busy} onClick={editPlace}>Edit saved place</button>
        )}
      </div>
      {(!existingPlace || editingPlace) && (
        <>
          {editingPlace && <p className="muted">Changes apply to all visits to this place.</p>}
          <label>Place name<input name="name" value={draft.name} onChange={(event) => updateDraft({ ...draft, name: event.target.value })} maxLength={200} disabled={busy} required /></label>
          <div className="workflow-coordinate-panel form-stack">
            <div className="section-heading">
              <p className="workflow-field-title">Pin location</p>
              <button type="button" className="button" onClick={() => setShowMap(!showMap)} disabled={busy} aria-expanded={showMap}>
                {showMap ? 'Close picker' : 'Pick on map'}
              </button>
            </div>
            {showMap && <SafeTravelMap points={points} onPick={pickCoordinates} />}
            <div className="form-row">
              <label>Latitude<input type="number" min="-90" max="90" step="any" value={latitude} onChange={(event) => updateDraft({ ...draft, latitude: event.target.value })} disabled={busy} required /></label>
              <label>Longitude<input type="number" min="-180" max="180" step="any" value={longitude} onChange={(event) => updateDraft({ ...draft, longitude: event.target.value })} disabled={busy} required /></label>
            </div>
          </div>
        </>
      )}
      <div hidden={editingPlace}>
        <div className="form-row">
          <label>Visit date<input type="date" name="visited_on" min={trip.start_date} max={trip.end_date} value={date} onChange={(event) => setDate(event.target.value)} disabled={editingPlace || busy} required /></label>
          <label>Stop order<input type="number" name="position" min="1" max="2147483647" value={position} onChange={(event) => setPosition(event.target.value)} disabled={editingPlace || busy} required /></label>
        </div>
      </div>
      {visit && !editingPlace && visit.place.id !== existingPlace && <p className="muted">Photos assigned to this stop will move to its new place.</p>}
      {notice && <p className="success" role="status">{notice}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button className="button primary" disabled={busy}>{busy ? 'Saving…' : editingPlace ? 'Save place' : 'Save stop'}</button>
        {(editingPlace || onCancel) && <button type="button" className="button quiet" disabled={busy} onClick={() => {
          if (editingPlace) cancelPlaceEdit()
          else if (!dirty || window.confirm('Discard changes to this stop?')) onCancel?.()
        }}>Cancel</button>}
      </div>
    </form>
  )
}
