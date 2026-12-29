import { ArrowRight, CheckCircle2, MapPin, RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api, messageFor } from './api'
import { formatDate, photoDate } from './catalog'
import type { Coordinates, PageResult, Photo, Place, Trip, TripDetail, Visit } from './catalog'
import { MediaThumbnail } from './MediaThumbnail'
import { confirmDiscard, pageNumber } from './navigation'
import type { ChangeQuery } from './navigation'
import { Pagination } from './Pagination'
import { PhotoDialog } from './PhotoDialog'
import { useApi, useList } from './useData'
import { VisitEditor } from './VisitEditor'
import './workflow.css'
import './review.css'

const sources: Record<string, string> = { device: 'Phone photos', takeout: 'Google Takeout', instagram: 'Instagram' }
const batchDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

interface ImportRun {
  id: string
  source: string
  trip: string
  status: string
  created_at: string
  finished_at: string | null
  counts: { imported: number; reused: number; skipped: number; failed: number }
  review_counts: Record<Photo['state'], number>
}

interface ReviewPhoto extends Photo {
  review_token: string
  assigned_trip: string | null
}

interface ImportItem {
  id: string
  name: string
  result: string
  issue: string
  captured_on: string | null
  captured_at: string | null
  latitude: number | null
  longitude: number | null
  published_at: string | null
  photo: ReviewPhoto | null
  suggested_visit: string | null
  suggested_visit_version: string | null
  suggestion_reason: string | null
}

const reviewStates = ['pending', 'approved', 'ignored', 'failed', 'skipped', 'all'] as const
type ReviewFilter = typeof reviewStates[number]
const reviewLabels: Record<ReviewFilter, string> = {
  pending: 'To review', approved: 'Approved', ignored: 'Ignored', failed: 'Failed', skipped: 'Skipped', all: 'All items',
}

function filterValue(value: string | null): ReviewFilter {
  return reviewStates.find((status) => status === value) ?? 'pending'
}

function BatchSummary({ run, status, mediaType, gps, onFilter }: {
  run: ImportRun
  status: ReviewFilter
  mediaType: string
  gps: boolean
  onFilter: ChangeQuery
}) {
  const { approved, ignored, pending } = run.review_counts
  const reviewed = approved + ignored
  const total = reviewed + pending
  const unit = run.source === 'instagram' ? 'items' : 'photos'
  const { imported, reused, failed, skipped } = run.counts
  const counts = { ...run.review_counts, failed, skipped, all: imported + reused + failed + skipped }

  return (
    <>
      <div className="review-progress">
        <div className="section-heading">
          <strong>{reviewed} of {total} {unit} reviewed</strong>
          <span className="review-run-status" data-status={run.status}>{run.status}</span>
        </div>
        {total > 0 && <progress aria-label={run.source === 'instagram' ? 'Items reviewed' : 'Photos reviewed'} value={reviewed} max={total} />}
        <p className="muted">
          {imported} imported · {reused} reused · {skipped} skipped · <span className={failed ? 'error' : undefined}>{failed} failed</span>
        </p>
      </div>
      <div className="review-filters" role="group" aria-label="Filter import items">
        {reviewStates.map((state) => (
          <button type="button" key={state} className="review-filter" aria-pressed={status === state} onClick={() => onFilter({ status: state })}>
            {reviewLabels[state]} <span>{counts[state]}</span>
          </button>
        ))}
        <div className="review-media-filters">
          <select aria-label="Media type" value={mediaType} onChange={(event) => onFilter({ media_type: event.target.value || null })}>
            <option value="">All media</option>
            <option value="photo">Photos</option>
            <option value="video">Videos</option>
          </select>
          <label className="check">
            <input type="checkbox" checked={gps} onChange={(event) => onFilter({ gps: event.target.checked ? '1' : null })} />
            With GPS
          </label>
        </div>
      </div>
    </>
  )
}

function ReviewItems({
  results, run, status, trip, onPlaceSaved, onVisitSaved, onUpdate,
}: {
  results: ImportItem[]
  run: ImportRun
  status: ReviewFilter
  trip: TripDetail
  onPlaceSaved: () => void
  onVisitSaved: () => void
  onUpdate: (state: Photo['state'], count: number) => void
}) {
  const [selected, setSelected] = useState(new Set<string>())
  const [destination, setDestination] = useState<Pick<Visit, 'id' | 'assignment_version'>>()
  const [dateMode, setDateMode] = useState('keep')
  const [date, setDate] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState<{ photos: ReviewPhoto[]; index: number } | null>(null)
  const [moveConfirmed, setMoveConfirmed] = useState(false)
  const [newStop, setNewStop] = useState<{ hint?: Coordinates } | null>(null)
  const places = useList<Place>(newStop ? 'places/' : null)
  const assignmentTitle = useRef<HTMLHeadingElement>(null)
  const stopTitle = useRef<HTMLHeadingElement>(null)
  const photos = Array.from(new Map(results.flatMap(({ photo }) => photo ? [[photo.id, photo] as const] : [])).values())
  const unit = photos.some((photo) => photo.video_url) ? 'items' : 'photos'
  const photoIds = photos.map((photo) => photo.id)
  const selection = photos.filter((photo) => selected.has(photo.id))
  const otherTripIds = new Set(photos
    .filter((photo) => photo.assigned_trip && photo.assigned_trip !== run.trip)
    .map((photo) => photo.id))
  const batchPhotoIds = photoIds.filter((id) => !otherTripIds.has(id))
  const allSelected = batchPhotoIds.length > 0 && batchPhotoIds.every((id) => selected.has(id))
  const assignedElsewhere = selection.some((photo) => otherTripIds.has(photo.id))
  const disabled = busy || !!newStop || !selection.length || (assignedElsewhere && !moveConfirmed)
  const needsDate = dateMode === 'set' && !/^\d{4}-\d{2}-\d{2}$/.test(date)
  const stop = trip.visits.find((visit) => visit.id === destination?.id)
  const changedStop = stop && stop.assignment_version !== destination?.assignment_version
  const suggestedStop = (item: ImportItem) => trip.visits.find((visit) =>
    visit.id === item.suggested_visit && visit.assignment_version === item.suggested_visit_version
  )
  const suggestions = new Map<string, string[]>()
  if (status === 'pending') {
    for (const item of results) {
      if (!item.photo || !item.suggested_visit || !suggestedStop(item)) continue
      const ids = suggestions.get(item.suggested_visit) ?? []
      ids.push(item.photo.id)
      suggestions.set(item.suggested_visit, ids)
    }
  }
  const groups = trip.visits.flatMap((visit) => {
    const ids = suggestions.get(visit.id)
    return ids && ids.length > 1 ? [{ visit, ids }] : []
  })

  useEffect(() => {
    if (newStop) stopTitle.current?.focus()
  }, [newStop])

  function chooseStop(id: string) {
    setDestination(trip.visits.find((visit) => visit.id === id))
    setMoveConfirmed(false)
    setError('')
  }

  function select(ids: string[], visit = '') {
    setSelected(new Set(ids))
    chooseStop(visit)
    setDateMode('keep')
    setDate('')
  }

  function toggle(id: string) {
    const next = new Set(selected)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    if (!next.size) select([])
    else {
      setSelected(next)
      setMoveConfirmed(false)
      setError('')
    }
  }

  function selectPage() {
    const next = new Set(selected)
    for (const id of batchPhotoIds) {
      if (allSelected) next.delete(id)
      else next.add(id)
    }
    select([...next])
  }

  async function apply(state: Photo['state']) {
    if (disabled || (state === 'approved' && (!stop || changedStop || needsDate))) return
    setError('')
    setBusy(true)
    try {
      const body = {
        run: run.id,
        confirm_other_trip: assignedElsewhere && moveConfirmed,
        photo_ids: selection.map((photo) => photo.id),
        review_tokens: Object.fromEntries(selection.map((photo) => [photo.id, photo.review_token])),
        state,
        visit: state === 'approved' ? destination?.id : null,
        visit_version: state === 'approved' ? destination?.assignment_version : undefined,
        captured_on: state !== 'approved' || dateMode === 'keep' ? undefined : dateMode === 'clear' ? null : date,
      }
      const response = await api<{ updated: number }>('imports/review/', { method: 'POST', body })
      onUpdate(state, response.updated)
    } catch (error) {
      setError(messageFor(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {newStop && (
        <section className="panel workflow-card workflow-stop-editor form-stack">
          <h2 ref={stopTitle} tabIndex={-1}>Add a stop for {trip.title}</h2>
          {places.error && <p className="error" role="alert">{places.error}</p>}
          <VisitEditor
            key={`${newStop.hint?.latitude},${newStop.hint?.longitude}`}
            trip={trip}
            places={places.data ?? []}
            hint={newStop.hint}
            onPlaceSaved={() => { places.reload(); onPlaceSaved() }}
            onSave={(saved) => {
              setNewStop(null)
              setDestination(saved)
              setMoveConfirmed(false)
              onVisitSaved()
              assignmentTitle.current?.focus()
            }}
            onCancel={() => setNewStop(null)}
          />
        </section>
      )}
      <div className={photoIds.length ? 'review-workspace has-photos' : 'review-workspace'}>
        <section className="review-photo-stream" aria-label="Import items">
          {groups.length > 0 && (
            <div className="review-groups">
              <h3>Suggested stops on this page</h3>
              <div className="actions">
                {groups.map(({ visit, ids }) => (
                  <button className="button" type="button" key={visit.id} disabled={busy} onClick={() => select(ids, visit.id)}>
                    <MapPin size={16} aria-hidden="true" />
                    <span>Select {ids.length} for {visit.place.name} <small>Stop {visit.position} · {formatDate(visit.visited_on)}</small></span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {status === 'all' && <p className="muted review-source-hint">All source entries, including duplicates. Entries for the same file share one selection.</p>}
          {photoIds.length > 0 && (
            <div className="review-select-bar">
              {status !== 'all' && (
                <label className="check">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    disabled={busy || !batchPhotoIds.length}
                    ref={(input) => { if (input) input.indeterminate = batchPhotoIds.some((id) => selected.has(id)) && !allSelected }}
                    onChange={selectPage}
                  />
                  {otherTripIds.size ? `Select ${unit} for this trip` : 'Select this page'}
                </label>
              )}
              <span role="status" className="review-selected-count">{selected.size} selected</span>
              {selected.size > 0 && <button type="button" className="button review-jump" onClick={() => assignmentTitle.current?.focus()}>Review selection</button>}
            </div>
          )}
          <ul className="review-list" role="list">
            {results.map((item) => {
              const photo = item.photo
              const sourceDate = item.captured_on ?? item.captured_at?.slice(0, 10)
              const photoCaptureDate = photo?.captured_on ?? photo?.captured_at?.slice(0, 10)
              const suggestion = status === 'pending' && photo && suggestedStop(item)
              const assigned = photo?.visit && trip.visits.find((visit) => visit.id === photo.visit)
              const hint = item.latitude === null || item.longitude === null ? undefined : { latitude: item.latitude, longitude: item.longitude }
              return (
                <li key={item.id} className="review-item review-record" data-selected={photo && selected.has(photo.id) ? 'true' : undefined}>
                  {photo && (
                    <button className="image-button" onClick={() => setPreview({ photos, index: photoIds.indexOf(photo.id) })}
                      aria-label={photo.video_url ? `Preview video ${item.name}` : `Preview ${item.name}`}>
                      <MediaThumbnail photo={photo} />
                    </button>
                  )}
                  <div className="review-description">
                    <strong>{item.name}</strong>
                    {status === 'all' && <span className="review-result">{item.result}</span>}
                    {photo && <p className="muted">{photo.video_url && 'Video · '}{photoDate(photo)} · {reviewLabels[photo.state]}</p>}
                    {assigned && <p>{assigned.place.name} · Stop {assigned.position} · {formatDate(assigned.visited_on)}</p>}
                    {sourceDate && sourceDate !== photoCaptureDate && (
                      <p className="muted">Source capture date {formatDate(sourceDate)}</p>
                    )}
                    {item.published_at && <p className="muted">Posted {formatDate(item.published_at)}</p>}
                    {item.issue && <p className="muted">{item.issue}</p>}
                    {photo && otherTripIds.has(photo.id) && (
                      <p className="error">{item.issue ? 'Select individually to change its assignment.' : 'Already assigned to another trip.'}</p>
                    )}
                    {hint && <p className="muted">GPS {hint.latitude.toFixed(4)}, {hint.longitude.toFixed(4)}</p>}
                    {suggestion && (
                      <>
                        <p className="muted">{item.suggestion_reason} · Stop {suggestion.position} · {formatDate(suggestion.visited_on)}</p>
                        <button type="button" className="button review-inline-action" disabled={busy} onClick={() => {
                          select([photo.id], suggestion.id)
                          assignmentTitle.current?.focus()
                        }}>Use {suggestion.place.name}</button>
                      </>
                    )}
                    {hint && photo && !suggestion && <button type="button" className="button review-inline-action" disabled={busy || !!newStop} onClick={() => {
                      select([photo.id])
                      setNewStop({ hint })
                    }}>Add stop at GPS</button>}
                  </div>
                  {photo && (
                    <label className="review-item-check">
                      <input type="checkbox" aria-label={`Select ${item.name}`} disabled={busy} checked={selected.has(photo.id)} onChange={() => toggle(photo.id)} />
                    </label>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
        {photoIds.length > 0 && (
          <section className="panel workflow-card review-controls form-stack" aria-labelledby="review-assignment-title" aria-busy={busy}>
            <h2 id="review-assignment-title" ref={assignmentTitle} tabIndex={-1}>Assign {unit}</h2>
            {selection.length > 0 && (
              <div className="review-selection">
                <div className="section-heading">
                  <strong>{selection.length} selected</strong>
                  <button className="button quiet" disabled={busy} onClick={() => select([])}>Clear</button>
                </div>
                <div className="review-thumbnails">
                  {selection.map((photo, index) => (
                    <button className="image-button" key={photo.id} aria-label={`Preview selected ${photo.video_url ? 'video' : 'photo'} ${index + 1}`} onClick={() => setPreview({ photos: selection, index })}>
                      <MediaThumbnail photo={photo} />
                    </button>
                  ))}
                </div>
              </div>
            )}
            {assignedElsewhere && (
              <label className="check error">
                <input type="checkbox" checked={moveConfirmed} disabled={busy} onChange={(event) => setMoveConfirmed(event.target.checked)} />
                Change {unit} assigned to another trip
              </label>
            )}
            <label>Assign to stop
              <select value={changedStop ? '' : stop?.id ?? ''} disabled={busy} onChange={(event) => chooseStop(event.target.value)}>
                <option value="">Choose a stop</option>
                {trip.visits.map((visit) => <option value={visit.id} key={visit.id}>{visit.place.name} · Stop {visit.position} · {formatDate(visit.visited_on)}</option>)}
              </select>
            </label>
            <button type="button" className="button quiet review-add-stop" disabled={busy} onClick={() => newStop ? stopTitle.current?.focus() : setNewStop({})}>
              {newStop ? 'Finish adding stop' : 'Add stop'}
            </button>
            <details className="workflow-disclosure review-date-options">
              <summary>{dateMode === 'keep' ? 'Adjust capture date' : dateMode === 'clear' ? 'Clear capture date' : 'Set capture date'}</summary>
              <div className="form-stack">
                <label>Capture date
                  <select value={dateMode} disabled={busy} onChange={(event) => setDateMode(event.target.value)}>
                    <option value="keep">Keep dates</option>
                    <option value="set">Set date</option>
                    <option value="clear">Clear date</option>
                  </select>
                </label>
                {dateMode === 'set' && <label>New date<input type="date" max="9999-12-31" value={date} disabled={busy} onChange={(event) => setDate(event.target.value)} /></label>}
              </div>
            </details>
            {changedStop && <p className="error" role="alert">The selected stop changed. Check its details and choose a stop again.</p>}
            {selection.length > 0 && stop && !changedStop && (
              <p className="review-decision">
                Approve for <strong>{stop.place.name}</strong> in {trip.title}.
                {dateMode === 'clear' && ' Clear all selected dates.'}
                {dateMode === 'set' && !needsDate && ` Set all selected dates to ${formatDate(date)}.`}
              </p>
            )}
            <button type="button" className="button primary" disabled={disabled || !stop || changedStop || needsDate} onClick={() => apply('approved')}>{busy ? 'Saving…' : 'Apply to selection'}</button>
            <div className="actions review-secondary-actions">
              {status !== 'ignored' && <button type="button" className="button quiet" disabled={disabled} onClick={() => apply('ignored')}>Ignore</button>}
              {status !== 'pending' && <button type="button" className="button quiet" disabled={disabled} onClick={() => apply('pending')}>Return to pending</button>}
            </div>
            {error && <p role="alert" className="error">{error}</p>}
          </section>
        )}
      </div>
      {preview && (
        <PhotoDialog
          photo={preview.photos[preview.index]}
          onClose={() => setPreview(null)}
          previous={preview.index > 0 ? () => setPreview({ ...preview, index: preview.index - 1 }) : undefined}
          next={preview.index + 1 < preview.photos.length ? () => setPreview({ ...preview, index: preview.index + 1 }) : undefined}
        />
      )}
    </>
  )
}

function ReviewQueue({ run, trip, onVisitSaved, status, mediaType, gps, page, nextBatch, onPage, onUpdate }: {
  run: ImportRun
  trip: TripDetail
  onVisitSaved: () => void
  status: ReviewFilter
  mediaType: string
  gps: boolean
  page: number
  nextBatch?: ImportRun
  onPage: (page: number) => void
  onUpdate: (message: string, page: number) => void
}) {
  const byPhoto = status === 'pending' || status === 'approved' || status === 'ignored'
  const query = new URLSearchParams({ status, page: String(page) })
  if (byPhoto) query.set('unique', '1')
  if (mediaType) query.set('media_type', mediaType)
  if (gps) query.set('gps', '1')
  const items = useApi<PageResult<ImportItem>>(`imports/${run.id}/items/?${query}`)
  const data = items.data

  if (items.error) {
    return (
      <div className="actions">
        <p className="error" role="alert">{items.error}</p>
        <button className="button" onClick={items.reload}>Retry</button>
        {page > 1 && <button className="button" onClick={() => onPage(1)}>First page</button>}
      </div>
    )
  }
  if (!data) return <p role="status" className="muted">Loading photos…</p>

  if (data.results.length === 0) {
    if (mediaType || gps) return <p role="status" className="muted">No items match these filters.</p>
    if (status !== 'pending') return <p className="muted">No items match this filter.</p>
    return (
      <section className="panel workflow-card review-complete">
        <div className="actions"><CheckCircle2 size={21} aria-hidden="true" />No photos are waiting for review.</div>
        <div className="actions">
          <a className="button" href={`?view=archive&trip=${run.trip}`}>View in archive</a>
          {nextBatch && (
            <a className="button primary" href={`?view=imports&run=${nextBatch.id}&status=pending`}>
              Next batch to review <ArrowRight size={16} aria-hidden="true" />
            </a>
          )}
        </div>
      </section>
    )
  }

  return (
    <>
      {(mediaType || gps) && <p role="status" className="muted">{data.count} {data.count === 1 ? 'match' : 'matches'} in {reviewLabels[status]}</p>}
      <ReviewItems
        key={data.results.map((item) => `${item.id}:${item.photo?.review_token}`).join(',')}
        results={data.results}
        run={run}
        status={status}
        trip={trip}
        onPlaceSaved={onVisitSaved}
        onVisitSaved={() => { onVisitSaved(); items.reload() }}
        onUpdate={(state, count) => {
          const emptied = byPhoto && status !== state && !data.next && count === data.results.length
          const result = state === 'pending' ? 'returned to review' : state
          const unit = run.source === 'instagram' ? 'item' : 'photo'
          onUpdate(`${count} ${unit}${count === 1 ? '' : 's'} ${result}.`, emptied && page > 1 ? page - 1 : page)
        }}
      />
      <Pagination page={page} next={data.next} previous={data.previous} onPage={onPage} />
    </>
  )
}

export function ImportsPage({ params, change }: { params: URLSearchParams; change: ChangeQuery }) {
  const runs = useList<ImportRun>('imports/')
  const trips = useList<Trip>('trips/')
  const tripScope = params.get('trip')
  const visibleRuns = tripScope ? runs.data?.filter((item) => item.trip === tripScope) : runs.data
  const runId = params.get('run')
  const run = runId ? visibleRuns?.find((item) => item.id === runId) : visibleRuns?.[0]
  const trip = useApi<TripDetail>(run ? `trips/${run.trip}/` : null)
  const nextBatch = visibleRuns?.find((item) => item.id !== run?.id && item.review_counts.pending > 0)
  const status = filterValue(params.get('status'))
  const media = params.get('media_type')
  const mediaType = media === 'photo' || media === 'video' ? media : ''
  const gps = params.get('gps') === '1'
  const filters = `${status}:${mediaType}:${gps}`
  const page = pageNumber(params)
  const [refresh, setRefresh] = useState(0)
  const [notice, setNotice] = useState<{ run: string; filters: string; page: number; message: string }>()
  const stream = useRef<HTMLDivElement>(null)

  const changeFilters: ChangeQuery = (changes) => {
    if (!run || (changes.status === status && page === 1)) return
    if (!confirmDiscard('Discard this stop draft and change filters?')) return
    setNotice(undefined)
    change({ run: run.id, ...changes, page: null })
  }

  function goToPage(number: number) {
    if (!run || !confirmDiscard('Discard this stop draft and change pages?')) return
    setNotice(undefined)
    change({ run: run.id, page: number === 1 ? null : String(number) })
    stream.current?.scrollIntoView({ block: 'start' })
  }

  function refreshBatch() {
    if (!confirmDiscard('Discard this stop draft and refresh the batch?')) return
    setNotice(undefined)
    runs.reload()
    trips.reload()
    trip.reload()
    setRefresh((revision) => revision + 1)
  }

  return (
    <div className="workflow-imports">
      <div className="page-heading workflow-heading">
        <h1>Imports</h1>
        {run && <a className="button" href={`?view=trips&trip=${encodeURIComponent(run.trip)}`}>Open trip</a>}
      </div>
      <section className="form-stack" aria-label="Import review">
        {runs.loading && <p role="status" className="muted">Loading imports…</p>}
        {(runs.error || trips.error || trip.error) && (
          <div className="actions">
            <p className="error" role="alert">{runs.error || trips.error || trip.error}</p>
            <button className="button" onClick={refreshBatch}>Retry</button>
          </div>
        )}
        {!run && !!visibleRuns?.length && (
          <div className="actions">
            <p role="alert">This batch is unavailable.</p>
            <button className="button" onClick={() => change({ run: null, page: null, status: null, media_type: null, gps: null })}>Open latest batch</button>
          </div>
        )}
        {visibleRuns?.length === 0 && (
          <section className="panel workflow-card form-stack">
            <h2>{tripScope ? 'No imports for this trip yet' : 'No imports yet'}</h2>
            <p className="muted">{tripScope ? 'Copy the import command from the trip to start a batch.' : 'Create a trip and run its import command to add photos.'}</p>
            <div className="actions">
              <a className="button primary" href={tripScope ? `?view=trips&trip=${encodeURIComponent(tripScope)}` : '?view=trips'}>{tripScope ? 'Open trip' : 'Open trips'}</a>
              {tripScope && <a className="button" href="?view=imports">Show all batches</a>}
            </div>
          </section>
        )}
        {run && (
          <section className="panel workflow-card review-batch form-stack" aria-label="Batch details">
            <div className="review-batch-filter">
              <label>Import batch
                <select value={run.id} onChange={(event) => {
                  if (!confirmDiscard('Discard this stop draft and switch batches?')) return
                  setNotice(undefined)
                  change({ run: event.target.value, page: null, status: null, media_type: null, gps: null })
                }}>
                  {visibleRuns?.map((item) => (
                    <option key={item.id} value={item.id}>
                      {sources[item.source] || item.source} · {trips.data?.find((entry) => entry.id === item.trip)?.title ?? 'Trip'} · {batchDate.format(new Date(item.created_at))} · {item.review_counts.pending} to review
                    </option>
                  ))}
                </select>
              </label>
              <div className="actions">
                <button className="button" onClick={refreshBatch}><RefreshCw size={16} aria-hidden="true" />Refresh</button>
                {tripScope && <a className="button quiet" href="?view=imports">Show all batches</a>}
              </div>
            </div>
            <BatchSummary run={run} status={status} mediaType={mediaType} gps={gps} onFilter={changeFilters} />
          </section>
        )}
        {trip.loading && <p role="status" className="muted">Loading trip…</p>}
        {run && trip.data && (
          <div ref={stream} className="review-stream form-stack">
            {notice?.run === run.id && notice.filters === filters && notice.page === page && <p role="status" className="success">{notice.message}</p>}
            <ReviewQueue
              key={`${run.id}:${filters}:${page}:${refresh}`}
              run={run}
              trip={trip.data}
              onVisitSaved={trip.reload}
              status={status}
              mediaType={mediaType}
              gps={gps}
              page={page}
              nextBatch={nextBatch}
              onPage={goToPage}
              onUpdate={(message, number) => {
                runs.reload()
                if (params.toString() !== new URLSearchParams(window.location.search).toString()) return
                goToPage(number)
                setNotice({ run: run.id, filters, page: number, message })
                setRefresh((revision) => revision + 1)
              }}
            />
          </div>
        )}
      </section>
    </div>
  )
}
