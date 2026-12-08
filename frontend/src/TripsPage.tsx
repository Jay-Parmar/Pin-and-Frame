import { useState } from 'react'
import type { FormEvent } from 'react'
import { api, messageFor } from './api'
import { formatDate, tripDates } from './catalog'
import type { Place, Trip, TripDetail } from './catalog'
import type { ChangeQuery } from './navigation'
import { useApi, useList } from './useData'
import { VisitEditor } from './VisitEditor'
import './workflow.css'

function TripForm({ trip, onSave }: { trip?: Trip; onSave: (trip: Trip) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    setError('')
    setBusy(true)
    try {
      const saved = await api<Trip>(trip ? `trips/${trip.id}/` : 'trips/', {
        method: trip ? 'PATCH' : 'POST',
        body: {
          title: String(fields.get('title')).trim(),
          start_date: fields.get('start_date'),
          end_date: fields.get('end_date'),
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
    <form className="form-stack" onSubmit={save}>
      <label>Trip name<input name="title" defaultValue={trip?.title} maxLength={160} required /></label>
      <div className="form-row">
        <label>Start date<input name="start_date" type="date" defaultValue={trip?.start_date} required /></label>
        <label>End date<input name="end_date" type="date" defaultValue={trip?.end_date} required /></label>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions"><button className="button primary" disabled={busy}>{busy ? 'Saving…' : trip ? 'Save trip' : 'Create trip'}</button></div>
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
          <select value={source} onChange={(event) => { setSource(event.target.value as ImportSource); setStatus('') }}>
            <option value="instagram">Instagram export</option>
            <option value="device">Phone photos</option>
            <option value="takeout">Google Takeout</option>
          </select>
        </label>
        <fieldset className="form-stack workflow-import-dates" aria-describedby="import-date-help">
          <legend>Date window (optional)</legend>
          <p id="import-date-help" className="muted">
            {source === 'instagram'
              ? 'Instagram uses the publication date in UTC. Leave both dates blank to include all posts, including ones shared after the trip.'
              : 'This source uses the available capture date. Leave both dates blank to include all dates.'}
            {' '}Photos missing that date stay in review.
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
        <p className="muted">Run this from the repo folder with the actual file or folder path.</p>
        {!dateError && <code className="command">{command}</code>}
        <div className="actions">
          <button className="button primary" disabled={Boolean(dateError)}>Copy command</button>
          <a className="button quiet" href={`?view=imports&trip=${encodeURIComponent(trip.id)}`}>Review imports</a>
          {status && <span className="muted" role="status">{status}</span>}
        </div>
      </form>
    </details>
  )
}

function TripStops({ trip, onSave }: { trip: TripDetail; onSave: () => void }) {
  const places = useList<Place>('places/')
  const [editor, setEditor] = useState<string | null>(null)
  const [reordering, setReordering] = useState<TripDetail | null>(null)
  const [orderError, setOrderError] = useState('')
  const visit = trip.visits.find((stop) => stop.id === editor)
  const busy = reordering === trip

  function saveStop() {
    places.reload()
    onSave()
    setEditor(null)
  }

  async function moveStop(index: number, direction: 'earlier' | 'later') {
    const movingEarlier = direction === 'earlier'
    const neighbor = trip.visits[index + (movingEarlier ? -1 : 1)]
    if (busy || editor || !neighbor) return

    const item = trip.visits[index]
    setOrderError('')
    setReordering(trip)
    try {
      await api<void>(`trips/${trip.id}/reorder-stops/`, {
        method: 'POST',
        body: {
          earlier: movingEarlier ? neighbor.id : item.id,
          later: movingEarlier ? item.id : neighbor.id,
        },
      })
    } catch (error) {
      setOrderError(messageFor(error))
    }
    onSave()
  }

  return (
    <section className="panel form-stack workflow-card">
      <div className="section-heading">
        <h2>Stops</h2>
        <button className="button primary" disabled={busy} onClick={() => setEditor('new')}>Add stop</button>
      </div>
      {busy && <p className="muted" role="status">Saving stop order…</p>}
      {orderError && <p className="error" role="alert">{orderError}</p>}
      {trip.visits.length ? (
        <ol className="workflow-stops" role="list" aria-busy={busy}>
          {trip.visits.map((item, index) => (
            <li key={item.id}>
              <span className="workflow-stop-order" aria-label={`Stop ${item.position}`}>{item.position}</span>
              <div className="workflow-stop-name"><strong>{item.place.name}</strong><p className="muted">{formatDate(item.visited_on)}</p></div>
              <div className="workflow-stop-actions">
                {trip.visits.length > 1 && (
                  <>
                    <button
                      type="button" className="button quiet" aria-label={`Move earlier, ${item.place.name}`}
                      aria-disabled={busy || Boolean(editor) || index === 0}
                      onClick={() => moveStop(index, 'earlier')}
                    >
                      Move earlier
                    </button>
                    <button
                      type="button" className="button quiet" aria-label={`Move later, ${item.place.name}`}
                      aria-disabled={busy || Boolean(editor) || index === trip.visits.length - 1}
                      onClick={() => moveStop(index, 'later')}
                    >
                      Move later
                    </button>
                  </>
                )}
                <button className="button quiet" disabled={busy} onClick={() => setEditor(item.id)} aria-label={`Edit ${item.place.name} stop`}>Edit</button>
              </div>
            </li>
          ))}
        </ol>
      ) : <p className="muted">Add your stops here or while reviewing photos.</p>}
      {editor && (
        <div className="inline-editor form-stack workflow-stop-editor">
          <h3>{visit ? `Edit ${visit.place.name} stop` : 'Add a stop'}</h3>
          {places.error && <p role="alert" className="error">{places.error}</p>}
          <VisitEditor key={editor} trip={trip} places={places.data ?? []} visit={visit} onSave={saveStop} onCancel={() => setEditor(null)} />
        </div>
      )}
    </section>
  )
}

export function TripsPage({ params, change }: { params: URLSearchParams; change: ChangeQuery }) {
  const tripId = params.get('trip')
  const trips = useList<Trip>('trips/')
  const trip = useApi<TripDetail>(tripId ? `trips/${encodeURIComponent(tripId)}/` : null)
  const [search, setSearch] = useState('')
  const query = search.trim().toLocaleLowerCase()
  const visibleTrips = trips.data?.filter((item) => item.title.toLocaleLowerCase().includes(query))

  function onSave(saved: Trip) {
    trips.reload()
    if (tripId === saved.id) trip.reload()
    else change({ trip: saved.id })
  }

  return (
    <>
      <div className="page-heading workflow-heading">
        <h1>Trips</h1>
        {tripId && <button className="button primary" onClick={() => change({ trip: null })}>New trip</button>}
      </div>
      <div className="workflow-trip-layout">
        <aside className="panel form-stack workflow-card workflow-trip-index" aria-label="Trip list">
          <h2>Your trips</h2>
          {(trips.data?.length ?? 0) > 1 && (
            <label>Find a trip
              <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search by name" />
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
                  <button type="button" className="workflow-trip-choice" aria-pressed={tripId === item.id} onClick={() => change({ trip: item.id })}>
                    <strong>{item.title}</strong><span>{tripDates(item)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>
        <div className="stack workflow-trip-detail">
          {!tripId && <section className="panel form-stack workflow-card"><h2>New trip</h2><TripForm onSave={onSave} /></section>}
          {trip.loading && <p role="status" className="muted">Loading trip…</p>}
          {trip.error && <p role="alert" className="error">{trip.error}</p>}
          {trip.data && (
            <>
              <section className="panel form-stack workflow-card workflow-trip-summary">
                <div className="section-heading workflow-trip-title">
                  <div>
                    <h2>{trip.data.title}</h2>
                    <p className="muted">{tripDates(trip.data)}</p>
                  </div>
                  <a className="button" href={`?trip=${encodeURIComponent(trip.data.id)}`}>View in archive</a>
                </div>
                <details className="workflow-disclosure" key={trip.data.id}>
                  <summary>Edit trip details</summary>
                  <TripForm trip={trip.data} onSave={onSave} />
                </details>
              </section>
              <TripStops key={trip.data.id} trip={trip.data} onSave={trip.reload} />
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
