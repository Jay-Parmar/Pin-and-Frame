import { ArrowDown, ArrowUp, CalendarDays, Camera, Copy, MapPin, Plus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { api, messageFor } from './api'
import { formatDate, tripDates } from './catalog'
import type { Place, Trip, TripDetail } from './catalog'
import { useUnsavedChanges } from './navigation'
import type { ChangeQuery } from './navigation'
import { useApi, useList } from './useData'
import { VisitEditor } from './VisitEditor'
import './workflow.css'
import './trips.css'

function TripForm({ trip: current, onSave, onCancel, onDirtyChange }: {
  trip?: TripDetail
  onSave: (trip: Trip) => void
  onCancel?: () => void
  onDirtyChange: (dirty: boolean) => void
}) {
  // A background refresh must not advance the version of an open draft.
  const [trip] = useState(current)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [title, setTitle] = useState(trip?.title ?? '')
  const [start, setStart] = useState(trip?.start_date ?? '')
  const [end, setEnd] = useState(trip?.end_date ?? '')
  const dirty = title !== (trip?.title ?? '') || start !== (trip?.start_date ?? '') || end !== (trip?.end_date ?? '')
  useUnsavedChanges(dirty || busy, onDirtyChange)
  const dates = current?.visits.map((visit) => visit.visited_on).sort() ?? []

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      const saved = await api<Trip>(trip ? `trips/${trip.id}/` : 'trips/', {
        method: trip ? 'PATCH' : 'POST',
        body: { title: title.trim(), start_date: start, end_date: end, version: trip?.version },
      })
      onSave(saved)
    } catch (error) {
      setError(messageFor(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="form-stack" onSubmit={save}>
      <label>Trip name<input name="title" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={200} disabled={busy} required /></label>
      <div className="form-row">
        <label>Start date<input name="start_date" type="date" value={start} max={dates[0]} disabled={busy} required onChange={(event) => {
          setStart(event.target.value)
          if (!end || (!trip && end === start)) setEnd(event.target.value)
        }} /></label>
        <label>End date<input name="end_date" type="date" min={dates.at(-1) ?? start} value={end} onChange={(event) => setEnd(event.target.value)} disabled={busy} required /></label>
      </div>
      {dates.length > 0 && <p className="muted">Include all stops from {formatDate(dates[0])} to {formatDate(dates[dates.length - 1])}.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button className="button primary" disabled={busy || !title.trim()}>{busy ? 'Saving…' : trip ? 'Save trip' : 'Create trip'}</button>
        {onCancel && <button type="button" className="button quiet" disabled={busy} onClick={() => {
          if (!dirty || window.confirm('Discard changes to this trip?')) onCancel()
        }}>Cancel</button>}
      </div>
    </form>
  )
}

const importPaths = {
  instagram: 'C:\\path\\to\\instagram-export.zip',
  device: 'C:\\path\\to\\photos',
  takeout: 'C:\\path\\to\\extracted-takeout',
}

type ImportSource = keyof typeof importPaths

function invalidImportDate(value: string) {
  if (!value) return false
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '0001-01-01') return true
  const date = new Date(`${value}T00:00:00Z`)
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value
}

function ImportInstructions({ trip }: { trip: Trip }) {
  const [source, setSource] = useState<ImportSource>('instagram')
  const [includeVideos, setIncludeVideos] = useState(false)
  const [repair, setRepair] = useState(false)
  const [status, setStatus] = useState('')
  const [dates, setDates] = useState({ from: '', to: '' })
  const { from, to } = dates
  let dateError = ''
  if (invalidImportDate(from) || invalidImportDate(to)) {
    dateError = 'Enter valid dates with four-digit years.'
  } else if (from && to && from > to) {
    dateError = 'The start date must be on or before the end date.'
  }
  const command = [
    `.\\.venv\\Scripts\\python backend\\manage.py import_photos --source ${source} --trip ${trip.id}`,
    from && `--from-date ${from}`,
    to && `--to-date ${to}`,
    repair && '--repair-media',
    source === 'instagram' && includeVideos && '--include-videos',
    `'${importPaths[source]}'`,
  ].filter(Boolean).join(' ')

  function updateDates(from: string, to: string) {
    setDates({ from, to })
    setStatus('')
  }

  async function copyCommand(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (dateError) return
    try {
      await navigator.clipboard.writeText(command)
      setStatus('Command copied.')
    } catch {
      setStatus('Select the command text to copy it.')
    }
  }

  return (
    <details className="trip-import workflow-disclosure">
      <summary>Import photos for this trip</summary>
      <form className="form-stack" onSubmit={copyCommand}>
        <label>Photo source
          <select value={source} onChange={(event) => {
            setSource(event.target.value as ImportSource)
            setIncludeVideos(false)
            setStatus('')
          }}>
            <option value="instagram">Instagram export</option>
            <option value="device">Phone photos</option>
            <option value="takeout">Google Takeout</option>
          </select>
        </label>
        {source === 'instagram' && (
          <div className="instagram-options">
            <label className="check">
              <input type="checkbox" checked={includeVideos} aria-describedby="instagram-video-help" onChange={(event) => {
                setIncludeVideos(event.target.checked)
                setStatus('')
              }} />
              Include videos
            </label>
            <p className="muted" id="instagram-video-help">
              Photos from posts and stories are included by default. Importing MP4 videos from posts, stories and reels requires FFmpeg and disk space for local copies.
            </p>
          </div>
        )}
        <fieldset className="form-stack workflow-import-dates" aria-describedby="import-date-help">
          <legend>Date window (optional)</legend>
          <p id="import-date-help" className="muted">
            {source === 'instagram'
              ? 'Instagram uses the publication date in UTC. Leave both dates blank to include posts, stories and reels shared after the trip.'
              : 'This source uses the available capture date. Leave both dates blank to include all dates.'}
            {' '}Items missing that date stay in review.
          </p>
          <div className="form-row">
            <label>From date
              <input type="date" min="0001-01-01" max="9999-12-31" value={from} onChange={(event) => updateDates(event.target.value, to)} />
            </label>
            <label>To date
              <input type="date" min="0001-01-01" max="9999-12-31" value={to} onChange={(event) => updateDates(from, event.target.value)} />
            </label>
          </div>
          <div className="actions">
            <button type="button" className="button quiet" onClick={() => updateDates(trip.start_date, trip.end_date)}>Use trip dates</button>
            <button type="button" className="button quiet" disabled={!from && !to} onClick={() => updateDates('', '')}>Clear dates</button>
          </div>
          {dateError && <p role="alert" className="error">{dateError}</p>}
        </fieldset>
        <div>
          <label className="check">
            <input type="checkbox" checked={repair} onChange={(event) => {
              setRepair(event.target.checked)
              setStatus('')
            }} />
            Check and repair existing photo copies
          </label>
          {repair && (
            <p className="muted">
              This import also checks saved thumbnails and display copies against matching originals.
              Damaged copies are rebuilt. Your captions, favorites and assignments stay unchanged.
            </p>
          )}
        </div>
        <p className="muted">Run in PowerShell from the repo folder. Replace the sample path with your {source === 'instagram' ? 'export ZIP or folder' : 'photo folder'}.</p>
        {!dateError && <code className="command">{command}</code>}
        <div className="actions">
          <button className="button primary" disabled={Boolean(dateError)}><Copy size={16} aria-hidden="true" />Copy command</button>
          <a className="button quiet" href={`?view=imports&trip=${encodeURIComponent(trip.id)}`}>Review imports</a>
          {status && <span className="muted" role="status">{status}</span>}
        </div>
      </form>
    </details>
  )
}

function TripStops({ trip, onSave, dirty, onDirtyChange }: {
  trip: TripDetail
  onSave: () => void
  dirty: boolean
  onDirtyChange: (dirty: boolean) => void
}) {
  const [editor, setEditor] = useState<string | null>(null)
  const places = useList<Place>(editor ? 'places/' : null)
  const [reordering, setReordering] = useState<TripDetail | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const visit = trip.visits.find((stop) => stop.id === editor)
  const busy = reordering === trip

  useEffect(() => {
    if (!editor) return
    heading.current?.focus({ preventScroll: true })
    heading.current?.scrollIntoView({ block: 'nearest' })
  }, [editor])

  function startEdit(id: string) {
    if (id === editor) return
    if (dirty && !window.confirm('Discard changes to this stop?')) return
    setNotice('')
    setError('')
    setEditor(id)
  }

  function savePlace() {
    places.reload()
    onSave()
  }

  function saveStop() {
    onSave()
    setNotice(visit ? 'Stop updated.' : 'Stop added.')
    setEditor(null)
  }

  async function moveStop(index: number, direction: 'earlier' | 'later') {
    const movingEarlier = direction === 'earlier'
    const neighbor = trip.visits[index + (movingEarlier ? -1 : 1)]
    if (busy || editor || !neighbor) return

    const item = trip.visits[index]
    const earlier = movingEarlier ? neighbor : item
    const later = movingEarlier ? item : neighbor
    setError('')
    setNotice('')
    setReordering(trip)
    try {
      await api<void>(`trips/${trip.id}/reorder-stops/`, {
        method: 'POST',
        body: {
          earlier: earlier.id, later: later.id,
          earlier_position: earlier.position, later_position: later.position,
        },
      })
      setNotice(`${item.place.name} moved to stop ${neighbor.position}.`)
    } catch (error) {
      setError(messageFor(error))
    }
    onSave()
  }

  return (
    <section className="panel form-stack workflow-card">
      <div className="section-heading">
        <h2>Stops</h2>
        <button className="button primary" disabled={busy || editor === 'new'} onClick={() => startEdit('new')}><Plus size={17} aria-hidden="true" />Add stop</button>
      </div>
      {busy && <p className="muted" role="status">Saving stop order…</p>}
      {!busy && notice && <p role="status" className="success trip-status">{notice}</p>}
      {error && <div className="actions"><p className="error" role="alert">{error}</p><button className="button" onClick={() => { setError(''); onSave() }}>Refresh trip</button></div>}
      {editor && (
        <div className="inline-editor form-stack workflow-stop-editor">
          <h3 ref={heading} tabIndex={-1}>{visit ? `Edit ${visit.place.name} stop` : 'Add a stop'}</h3>
          {places.error && <p role="alert" className="error">{places.error}</p>}
          <VisitEditor key={editor} trip={trip} places={places.data ?? []} visit={visit} onSave={saveStop}
            onDirtyChange={onDirtyChange} onPlaceSaved={savePlace} onCancel={() => setEditor(null)} />
        </div>
      )}
      {trip.visits.length > 0 ? (
        <ol className="workflow-stops" role="list" aria-busy={busy}>
          {trip.visits.map((item, index) => (
            <li key={item.id} className="trip-stop" data-editing={editor === item.id} data-long-order={item.position > 999}>
              <span className="workflow-stop-order" aria-label={`Stop ${item.position}`}>{item.position}</span>
              <div className="workflow-stop-name">
                <a className="trip-gallery-link" href={`?trip=${trip.id}&place=${item.place.id}&visit=${item.id}`} aria-label={`View photos at ${item.place.name}, stop ${item.position}`}>
                  <strong>{item.place.name}</strong> <Camera size={14} aria-hidden="true" />
                </a>
                <p className="muted">{formatDate(item.visited_on)}</p>
              </div>
              <div className="workflow-stop-actions">
                {trip.visits.length > 1 && <>
                  <button className="icon-button" aria-disabled={!!editor || busy || index === 0} aria-label={`Move ${item.place.name} up`} onClick={() => moveStop(index, 'earlier')}>
                    <ArrowUp size={17} aria-hidden="true" />
                  </button>
                  <button className="icon-button" aria-disabled={!!editor || busy || index === trip.visits.length - 1} aria-label={`Move ${item.place.name} down`} onClick={() => moveStop(index, 'later')}>
                    <ArrowDown size={17} aria-hidden="true" />
                  </button>
                </>}
                <button className="button quiet" disabled={busy || editor === item.id} onClick={() => startEdit(item.id)} aria-label={`Edit ${item.place.name} stop`}>Edit</button>
              </div>
            </li>
          ))}
        </ol>
      ) : !editor && <p className="muted">Add your stops here or while reviewing photos.</p>}
    </section>
  )
}

export function TripsPage({ params, change }: { params: URLSearchParams; change: ChangeQuery }) {
  const tripId = params.get('trip')
  const trips = useList<Trip>('trips/')
  const trip = useApi<TripDetail>(tripId ? `trips/${encodeURIComponent(tripId)}/` : null)
  const [search, setSearch] = useState('')
  const [tripDirty, setTripDirty] = useState(false)
  const [stopDirty, setStopDirty] = useState(false)
  const [editingTrip, setEditingTrip] = useState(false)
  const detail = useRef<HTMLDivElement>(null)
  const query = search.trim().toLocaleLowerCase()
  const visibleTrips = trips.data?.filter((item) =>
    item.title.toLocaleLowerCase().includes(query) ||
    (/^\d{4}$/.test(query) && item.start_date.slice(0, 4) <= query && item.end_date.slice(0, 4) >= query)
  )

  useEffect(() => {
    setEditingTrip(false)
  }, [tripId])

  function selectTrip(id: string | null) {
    if (id !== tripId) {
      if ((tripDirty || stopDirty) && !window.confirm('Discard unsaved changes before switching trips?')) return
      change({ trip: id })
    }
    if (window.matchMedia('(max-width: 740px)').matches) {
      detail.current?.scrollIntoView({ block: 'start' })
    }
  }

  function onSave(saved: Trip) {
    setEditingTrip(false)
    setSearch('')
    trips.reload()
    if (tripId === saved.id) trip.reload()
    else change({ trip: saved.id })
  }

  return (
    <>
      <div className="page-heading workflow-heading">
        <h1>Trips</h1>
        {tripId && <button className="button primary" onClick={() => selectTrip(null)}><Plus size={17} aria-hidden="true" />New trip</button>}
      </div>
      <div className="workflow-trip-layout">
        <aside className="panel form-stack workflow-card workflow-trip-index" aria-label="Trip list">
          <h2>Your trips</h2>
          {(trips.data?.length ?? 0) > 1 && (
            <label>Find a trip
              <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search by name or year" />
            </label>
          )}
          {trips.loading && <p role="status" className="muted">Loading trips…</p>}
          {trips.error && <p role="alert" className="error">{trips.error}</p>}
          {trips.data?.length === 0 && <p className="muted">Your trips will appear here.</p>}
          {query && visibleTrips?.length === 0 && <p className="muted">No trips match your search.</p>}
          {visibleTrips && visibleTrips.length > 0 && (
            <ul className="workflow-trip-list" role="list">
              {visibleTrips.map((item) => (
                <li key={item.id}>
                  <button type="button" className="workflow-trip-choice" aria-pressed={tripId === item.id} onClick={() => selectTrip(item.id)}>
                    <strong>{item.title}</strong><span>{tripDates(item)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>
        <div className="stack workflow-trip-detail" ref={detail}>
          {!tripId && (
            <section className="panel form-stack workflow-card">
              <h2>New trip</h2>
              <p className="muted">Give your trip a name and dates. You can add stops and import photos next.</p>
              <TripForm onSave={onSave} onDirtyChange={setTripDirty} />
            </section>
          )}
          {trip.loading && <p role="status" className="muted">Loading trip…</p>}
          {trip.error && <p role="alert" className="error">{trip.error}</p>}
          {trip.data && (
            <>
              <section className="panel form-stack workflow-card workflow-trip-summary">
                <div className="section-heading workflow-trip-title">
                  <div>
                    <h2>{trip.data.title}</h2>
                    <p className="trip-metadata">
                      <span><CalendarDays size={16} aria-hidden="true" />{tripDates(trip.data)}</span>
                      <span><MapPin size={16} aria-hidden="true" />{trip.data.visits.length} {trip.data.visits.length === 1 ? 'stop' : 'stops'}</span>
                    </p>
                  </div>
                  <div className="actions trip-actions">
                    <a className="button" href={`?trip=${encodeURIComponent(trip.data.id)}`}>View in archive</a>
                    {!editingTrip && <button className="button quiet" onClick={() => setEditingTrip(true)}>Edit trip details</button>}
                  </div>
                </div>
                {editingTrip && <TripForm key={trip.data.id} trip={trip.data} onSave={onSave} onCancel={() => setEditingTrip(false)} onDirtyChange={setTripDirty} />}
              </section>
              <TripStops key={trip.data.id} trip={trip.data} onSave={trip.reload} dirty={stopDirty} onDirtyChange={setStopDirty} />
              <section className="panel workflow-card workflow-trip-import" aria-label="Import photos">
                <ImportInstructions key={trip.data.id} trip={trip.data} />
              </section>
            </>
          )}
        </div>
      </div>
    </>
  )
}
