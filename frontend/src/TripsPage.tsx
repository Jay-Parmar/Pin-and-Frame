import {
  ArrowDown, ArrowUp, ArrowUpRight, CalendarDays, Camera, Check, ChevronDown, ChevronRight,
  Copy, ListFilter, MapPin, Pencil, Plus, Route, Search, Upload, Video, X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { api, messageFor } from './api'
import { formatDate, tripDates } from './catalog'
import type { Place, TimelineTrip, Trip, TripDetail } from './catalog'
import { useUnsavedChanges } from './navigation'
import type { ChangeQuery } from './navigation'
import { useApi, useList } from './useData'
import { VisitEditor } from './VisitEditor'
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
  const name = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (trip) name.current?.focus()
  }, [trip])

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    setError('')
    setBusy(true)
    try {
      const saved = await api<Trip>(trip ? `trips/${trip.id}/` : 'trips/', {
        method: trip ? 'PATCH' : 'POST',
        body: { title: title.trim(), start_date: start, end_date: end, version: trip?.version },
      })
      if (form.isConnected) onSave(saved)
    } catch (error) {
      setError(messageFor(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="form-stack trip-form" onSubmit={save}>
      <label>Trip name<input ref={name} name="title" placeholder="e.g. A weekend in Kyoto" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={200} disabled={busy} required /></label>
      <div className="form-row">
        <label>Start date<input name="start_date" type="date" value={start} max={dates[0]} disabled={busy} required onChange={(event) => {
          setStart(event.target.value)
          if (!end || (!trip && end === start)) setEnd(event.target.value)
        }} /></label>
        <label>End date<input name="end_date" type="date" min={dates.at(-1) ?? start} value={end} onChange={(event) => setEnd(event.target.value)} disabled={busy} required /></label>
      </div>
      {dates.length > 0 && <p className="muted">Keep your stops within the trip dates ({formatDate(dates[0])}{dates[0] !== dates.at(-1) && ` to ${formatDate(dates[dates.length - 1])}`}).</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button className="button primary" disabled={busy || !title.trim()}>
          <Check size={16} aria-hidden="true" />{busy ? 'Saving…' : trip ? 'Save trip' : 'Create trip'}
        </button>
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
    <details className="itinerary-import">
      <summary><Upload size={16} aria-hidden="true" />Import photos for this trip<ChevronDown size={17} aria-hidden="true" /></summary>
      <form className="form-stack" onSubmit={copyCommand}>
        <div className="form-row">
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
            <label className="check">
              <input type="checkbox" checked={includeVideos} aria-describedby="instagram-video-help" onChange={(event) => {
                setIncludeVideos(event.target.checked)
                setStatus('')
              }} />
              Include videos
            </label>
          )}
        </div>
        {source === 'instagram' && (
          <p className="muted" id="instagram-video-help">
            Imports photos from posts and stories. Videos from posts, stories and reels need FFmpeg and space for local copies.
          </p>
        )}
        <fieldset className="form-stack itinerary-dates" aria-describedby="import-date-help">
          <legend>Date window (optional)</legend>
          <p id="import-date-help" className="muted">
            {source === 'instagram'
              ? 'Uses the publication date in UTC. Leave blank to include posts shared after the trip.'
              : 'Uses the capture date. Leave blank for all dates.'}
            {' '}Undated items stay in review.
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
              Rebuilds damaged thumbnails and display copies from matching originals. Your edits stay unchanged.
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

interface EditorProps {
  onSave: (saved: Trip) => void
  onDirtyChange: (dirty: boolean) => void
}

function TripCover({ cover }: { cover: string | null }) {
  const [failed, setFailed] = useState(false)
  return (
    <span className="trip-cover" aria-hidden="true">
      {cover && !failed
        ? <img src={cover} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />
        : <Route size={19} />}
    </span>
  )
}

function Itinerary({ id, summary, dirty, onSave, onDirtyChange }: EditorProps & { id: string; summary?: TimelineTrip; dirty: boolean }) {
  const detail = useApi<TripDetail>(`trips/${encodeURIComponent(id)}/`)
  // Keep the editor mounted if a refresh after a shared place edit fails.
  const [previous, setPrevious] = useState<TripDetail>()
  useEffect(() => {
    if (detail.data) setPrevious(detail.data)
  }, [detail.data])
  const trip = detail.data ?? previous
  const [editor, setEditor] = useState<string | null>(null)
  const editingStop = editor && editor !== 'trip'
  const places = useList<Place>(editingStop ? 'places/' : null)
  const [refreshing, setRefreshing] = useState<TripDetail>()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const busy = !!refreshing && refreshing === detail.data

  useEffect(() => {
    if (editor) {
      heading.current?.focus({ preventScroll: true })
      heading.current?.scrollIntoView({ block: 'nearest' })
    } else if (!busy && trigger.current) {
      trigger.current.focus({ preventScroll: true })
      trigger.current.scrollIntoView({ block: 'nearest' })
      trigger.current = null
    }
  }, [editor, busy])

  function startEdit(id: string, button: HTMLButtonElement) {
    if (id === editor || busy) return
    if (dirty && !window.confirm('Discard unsaved changes before switching editors?')) return
    trigger.current = button
    setNotice('')
    setError('')
    setEditor(id)
  }

  function refresh() {
    setRefreshing(trip)
    detail.reload()
  }

  function savePlace() {
    places.reload()
    detail.reload()
  }

  function saveStop() {
    refresh()
    setNotice(editor === 'new' ? 'Stop added.' : 'Stop updated.')
    setEditor(null)
  }

  async function moveStop(index: number, direction: -1 | 1) {
    if (!trip || busy || editor) return
    const item = trip.visits[index]
    const neighbor = trip.visits[index + direction]
    if (!neighbor) return
    const [earlier, later] = direction === -1 ? [neighbor, item] : [item, neighbor]
    setError('')
    setNotice('')
    setRefreshing(trip)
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
    detail.reload()
  }

  const visit = trip?.visits.find((stop) => stop.id === editor)
  const videos = summary?.video_count ?? 0
  const photos = (summary?.photo_count ?? 0) - videos
  const stopForm = trip && editingStop && (
    <div className="itinerary-editor form-stack">
      <h3 ref={heading} tabIndex={-1}>{visit ? `Edit ${visit.place.name} stop` : 'Add a stop'}</h3>
      {places.error && <p role="alert" className="error">{places.error}</p>}
      <VisitEditor key={editor} trip={trip} places={places.data ?? []} visit={visit} onSave={saveStop}
        onDirtyChange={onDirtyChange} onPlaceSaved={savePlace} onCancel={() => setEditor(null)} />
    </div>
  )

  return (
    <>
      {detail.loading && <p role="status" className="muted">Loading trip…</p>}
      {(detail.error || error) && (
        <div className="actions itinerary-warning">
          <p className="error" role="alert">{detail.error || error}</p>
          <button className="button" onClick={() => { setError(''); refresh() }}>Refresh trip</button>
        </div>
      )}
      {trip && (
        <>
          <header className="itinerary-header">
            {summary?.cover && <TripCover key={summary.cover} cover={summary.cover} />}
            <h2>{trip.title}</h2>
            <p className="itinerary-datespan">
              <span><CalendarDays size={16} aria-hidden="true" />{tripDates(trip)}</span>
              <span><MapPin size={16} aria-hidden="true" />{trip.visits.length} {trip.visits.length === 1 ? 'stop' : 'stops'}</span>
              {photos > 0 && <span><Camera size={16} aria-hidden="true" />{photos} {photos === 1 ? 'photo' : 'photos'}</span>}
              {videos > 0 && <span><Video size={16} aria-hidden="true" />{videos} {videos === 1 ? 'video' : 'videos'}</span>}
            </p>
            <div className="actions">
              <a className="button" href={`?trip=${encodeURIComponent(trip.id)}`}>View in archive<ArrowUpRight size={16} aria-hidden="true" /></a>
              <button className="button quiet" disabled={busy || editor === 'trip'} onClick={(event) => startEdit('trip', event.currentTarget)}>
                <Pencil size={15} aria-hidden="true" />Edit trip details
              </button>
            </div>
            {editor === 'trip' && (
              <TripForm trip={trip} onDirtyChange={onDirtyChange} onCancel={() => setEditor(null)}
                onSave={(saved) => { refresh(); setEditor(null); setNotice('Trip updated.'); onSave(saved) }} />
            )}
          </header>
          <ImportInstructions trip={trip} />
          <section className="itinerary-route" aria-label="Itinerary">
            <div className="section-heading">
              <h3><Route size={19} aria-hidden="true" />Stops</h3>
              <button className="button primary" disabled={busy || editor === 'new'} onClick={(event) => startEdit('new', event.currentTarget)}>
                <Plus size={17} aria-hidden="true" />Add stop
              </button>
            </div>
            {busy && <p className="muted" role="status">Updating itinerary…</p>}
            {!busy && notice && <p role="status" className="success">{notice}</p>}
            {editor === 'new' && stopForm}
            {trip.visits.length > 0 ? (
              <ol className="itinerary-stops" role="list" aria-busy={busy}>
                {trip.visits.map((item, index) => (
                  <li key={item.id}>
                    <div className="itinerary-stop" data-editing={editor === item.id}>
                      <span className="itinerary-number" aria-label={`Stop ${item.position}`}>{item.position}</span>
                      <div className="itinerary-name">
                        <a href={`?trip=${trip.id}&place=${item.place.id}&visit=${item.id}`} aria-label={`View photos at ${item.place.name}, stop ${item.position}`}>
                          <strong>{item.place.name}</strong> <Camera size={14} aria-hidden="true" />
                        </a>
                        <time dateTime={item.visited_on}>{formatDate(item.visited_on)}</time>
                      </div>
                      <div className="itinerary-tools">
                        {trip.visits.length > 1 && <>
                          <button className="icon-button" aria-disabled={!!editor || busy || index === 0} title="Move up"
                            aria-label={`Move ${item.place.name} up`} onClick={() => moveStop(index, -1)}>
                            <ArrowUp size={17} aria-hidden="true" />
                          </button>
                          <button className="icon-button" aria-disabled={!!editor || busy || index === trip.visits.length - 1} title="Move down"
                            aria-label={`Move ${item.place.name} down`} onClick={() => moveStop(index, 1)}>
                            <ArrowDown size={17} aria-hidden="true" />
                          </button>
                        </>}
                        <button className="button quiet" disabled={busy || editor === item.id} onClick={(event) => startEdit(item.id, event.currentTarget)}
                          aria-label={`Edit ${item.place.name} stop`}><Pencil size={14} aria-hidden="true" />Edit</button>
                      </div>
                    </div>
                    {editor === item.id && stopForm}
                  </li>
                ))}
              </ol>
            ) : !editor && <p className="muted">Add your first stop here or while reviewing photos.</p>}
          </section>
        </>
      )}
    </>
  )
}

function normalize(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase()
}

function TripIndex({ trips, active, search, onSearch, onSelect }: {
  trips: TimelineTrip[]
  active: string | null
  search: string
  onSearch: (value: string) => void
  onSelect: (id: string) => void
}) {
  const query = normalize(search.trim())
  const words = query.split(/\s+/)
  const visible = !query ? trips : trips.filter((trip) => {
    const title = normalize(trip.title)
    return words.every((word) => title.includes(word) ||
      (/^\d{4}$/.test(word) && trip.start_date.slice(0, 4) <= word && trip.end_date.slice(0, 4) >= word))
  })
  const list = useRef<HTMLUListElement>(null)
  const current = useRef<HTMLButtonElement>(null)
  const field = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const container = list.current
    const selected = current.current
    if (!container) return
    if (query || !selected) {
      container.scrollTop = 0
      return
    }
    // Reveal a deep-linked trip without moving the page or stealing focus.
    const top = selected.offsetTop - container.scrollTop
    if (top < 0 || top + selected.offsetHeight > container.clientHeight) {
      container.scrollTop = selected.offsetTop - container.clientHeight / 2
    }
  }, [active, query, trips])

  return (
    <>
      <div className="trip-index-header">
        <div className="section-heading">
          <h2>Your trips</h2>
          <span role="status">{query ? `${visible.length} of ${trips.length}` : trips.length}</span>
        </div>
        <div className="trip-search">
          <Search size={17} aria-hidden="true" />
          <input type="search" ref={field} aria-label="Find a trip" placeholder="Search by name or year" value={search}
            onChange={(event) => onSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && visible.length === 1) onSelect(visible[0].id)
            }} />
          {search && <button className="icon-button" aria-label="Clear trip search" onClick={() => { onSearch(''); field.current?.focus() }}><X size={16} aria-hidden="true" /></button>}
        </div>
      </div>
      {visible.length === 0 && <p className="muted">No trips match your search.</p>}
      <ul className="trip-index-list" ref={list} role="list">
        {visible.map((item, index) => {
          const year = item.start_date.slice(0, 4)
          return (
            <li key={item.id}>
              {year !== visible[index - 1]?.start_date.slice(0, 4) && <h3>{year}</h3>}
              <button type="button" className="trip-choice" ref={active === item.id ? current : null}
                aria-pressed={active === item.id} onClick={() => onSelect(item.id)}>
                <TripCover key={item.cover} cover={item.cover} />
                <strong>{item.title}</strong>
                <small>{tripDates(item)}</small>
                <ChevronRight size={17} aria-hidden="true" />
              </button>
            </li>
          )
        })}
      </ul>
    </>
  )
}

export function TripsPage({ params, change }: { params: URLSearchParams; change: ChangeQuery }) {
  const trips = useList<TimelineTrip>('trips/?covers=1')
  const [search, setSearch] = useState('')
  const [dirty, setDirty] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const detail = useRef<HTMLDivElement>(null)
  const previous = useRef<string | null>(null)
  const creating = params.get('new') === '1'
  const requested = params.get('trip')
  const tripId = creating ? null : requested || trips.data?.[0]?.id || null
  const hasTrips = !!trips.data?.length
  const browse = expanded || (!requested && !creating)
  const returnTo = previous.current ?? trips.data?.[0]?.id

  function showTrip(id: string | null) {
    change({ trip: id, new: id ? null : '1' })
    setExpanded(false)
    requestAnimationFrame(() => {
      const pane = detail.current
      if (!pane) return
      pane.focus({ preventScroll: true })
      if (pane.getBoundingClientRect().top < parseFloat(getComputedStyle(pane).scrollMarginTop)) {
        pane.scrollIntoView({ block: 'start' })
      }
    })
  }

  function selectTrip(id: string | null) {
    if (id !== tripId && dirty && !window.confirm('Discard unsaved changes before switching trips?')) return
    if (!id) previous.current = tripId
    showTrip(id)
  }

  function onSave(saved: Trip) {
    setSearch('')
    trips.reload()
    if (requested !== saved.id) showTrip(saved.id)
  }

  return (
    <div className="trips-page">
      <div className="page-heading">
        <h1>Trips</h1>
        {tripId && <button className="button primary" onClick={() => selectTrip(null)}><Plus size={17} aria-hidden="true" />New trip</button>}
      </div>
      {trips.loading && <p role="status" className="muted">Loading trips…</p>}
      {trips.error && <div className="actions">
        <p role="alert" className="error">{trips.error}</p>
        <button className="button" onClick={trips.reload}>Retry</button>
      </div>}
      <div className="trips-layout" data-index={hasTrips}>
        {hasTrips && trips.data && (
          <aside className="trip-index" aria-label="Trip list">
            {(requested || creating) && (
              <button className="button trip-browse" aria-expanded={expanded} aria-controls="trip-options" onClick={() => setExpanded(!expanded)}>
                <ListFilter size={17} aria-hidden="true" />{expanded ? 'Hide trips' : 'Browse trips'}
                <ChevronDown size={16} aria-hidden="true" />
              </button>
            )}
            <div id="trip-options" data-expanded={browse}>
              <TripIndex trips={trips.data} active={tripId} search={search} onSearch={setSearch} onSelect={selectTrip} />
            </div>
          </aside>
        )}
        <div className="itinerary" ref={detail} tabIndex={-1}>
          {tripId ? (
            <Itinerary key={tripId} id={tripId} summary={trips.data?.find((item) => item.id === tripId)}
              dirty={dirty} onSave={onSave} onDirtyChange={setDirty} />
          ) : (creating || trips.data?.length === 0) && (
            <section className="trip-create">
              <h2>{trips.data?.length === 0 ? 'Your first trip' : 'New trip'}</h2>
              <p className="muted">Choose your dates, then add stops and photos.</p>
              <TripForm onSave={onSave} onDirtyChange={setDirty}
                onCancel={returnTo ? () => showTrip(returnTo) : undefined} />
            </section>
          )}
        </div>
      </div>
    </div>
  )
}
