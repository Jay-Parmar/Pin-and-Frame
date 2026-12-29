import {
  ArrowRight, ArrowUpRight, CalendarDays, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight,
  CircleAlert, FileMinus, LocateFixed, MapPin, Plus, RefreshCw, RotateCcw, X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api, messageFor } from './api'
import { formatDate, photoDate, tripDates } from './catalog'
import type { Coordinates, PageResult, Photo, Place, Trip, TripDetail, Visit } from './catalog'
import { MediaThumbnail } from './MediaThumbnail'
import { confirmDiscard, pageNumber } from './navigation'
import type { ChangeQuery } from './navigation'
import { PhotoDialog } from './PhotoDialog'
import { StopComparison } from './StopComparison'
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
type GpsFilter = '' | '0' | '1'
const reviewLabels: Record<ReviewFilter, string> = {
  pending: 'To review', approved: 'Approved', ignored: 'Ignored', failed: 'Failed', skipped: 'Skipped', all: 'All items',
}

function filterValue(value: string | null): ReviewFilter {
  return reviewStates.find((status) => status === value) ?? 'pending'
}

function sourceOnly(status: ReviewFilter) {
  return status === 'failed' || status === 'skipped'
}

function BatchProgress({ run }: { run: ImportRun }) {
  const { approved, ignored, pending } = run.review_counts
  const reviewed = approved + ignored
  const total = reviewed + pending
  const { imported, reused } = run.counts
  return (
    <div className="review-progress">
      <div>
        <strong>{total ? `${reviewed} of ${total} reviewed` : 'No media to review'}</strong>
        <span className="review-run-status" data-status={run.status}>
          {run.status === 'completed' ? 'Import complete' : run.status === 'running' ? 'Importing' : 'Interrupted'}
        </span>
      </div>
      <progress aria-label="Unique items reviewed" value={reviewed} max={total || 1} />
      <div className="review-tally">
        {imported} new · {reused} reused
        {imported + reused > total && ' · Duplicates counted once for review'}
      </div>
    </div>
  )
}

function BatchFilters({ run, status, mediaType, gps, onFilter }: {
  run: ImportRun
  status: ReviewFilter
  mediaType: string
  gps: GpsFilter
  onFilter: ChangeQuery
}) {
  const { imported, reused, failed, skipped } = run.counts
  const counts = { ...run.review_counts, failed, skipped, all: imported + reused + failed + skipped }
  const filtered = mediaType || gps
  return (
    <div className="review-filters">
      <div role="group" aria-label="Filter import items" className="review-tabs">
        {reviewStates.map((state) => (
          <button type="button" className="review-filter" key={state} data-state={state} aria-pressed={status === state}
            onClick={() => onFilter(sourceOnly(state)
              ? { status: state, media_type: null, gps: null }
              : { status: state })}>
            {reviewLabels[state]}
            {!filtered && <span>{counts[state]}</span>}
          </button>
        ))}
      </div>
      {!sourceOnly(status) && (
        <div className="review-media-filters">
          <select aria-label="Media type" value={mediaType} onChange={(event) => onFilter({ media_type: event.target.value || null })}>
            <option value="">All media</option>
            <option value="photo">Photos</option>
            <option value="video">Videos</option>
          </select>
          <select aria-label="GPS filter" value={gps} onChange={(event) => onFilter({ gps: event.target.value || null })}>
            <option value="">Any GPS</option>
            <option value="1">With GPS</option>
            <option value="0">No GPS</option>
          </select>
          {filtered && <button className="review-link" onClick={() => onFilter({ media_type: null, gps: null })}>
            <X size={15} aria-hidden="true" />Clear
          </button>}
        </div>
      )}
    </div>
  )
}

function ReviewTile({ item, showResult, suggestion, assigned, otherTrip, assignedTrip, selected, busy, addingStop,
  onToggle, onPreview, onSuggest, onAddStop,
}: {
  item: ImportItem
  showResult: boolean
  suggestion?: Visit
  assigned?: Visit
  assignedTrip?: string
  otherTrip: boolean
  selected: boolean
  busy: boolean
  addingStop: boolean
  onToggle: () => void
  onPreview: () => void
  onSuggest: (visit: Visit) => void
  onAddStop: (hint: Coordinates) => void
}) {
  const { photo, name, published_at: posted, latitude, longitude } = item
  const hint = latitude === null || longitude === null ? undefined : { latitude, longitude }
  const sourceDate = item.captured_on ?? item.captured_at?.slice(0, 10)
  const gps = hint && `GPS ${hint.latitude.toFixed(4)}, ${hint.longitude.toFixed(4)}`
  if (!photo) {
    const Icon = item.result === 'failed' ? CircleAlert : FileMinus
    return (
      <li className="review-file" data-result={item.result}>
        <Icon size={19} aria-hidden="true" />
        <div>
          <strong>{name}</strong>
          <p>{item.issue || item.result}</p>
          {sourceDate && <p>Captured {formatDate(sourceDate)}</p>}
          {posted && <p>Posted {formatDate(posted)}</p>}
          {gps && <p>{gps}</p>}
        </div>
      </li>
    )
  }
  const captured = photo.captured_on ?? photo.captured_at?.slice(0, 10)
  return (
    <li className="review-tile" data-selected={selected}>
      <div className="review-frame">
        <button type="button" className="review-preview" onClick={onPreview}
          data-full-frame={photo.height > photo.width || photo.width > photo.height * 1.8}
          aria-label={photo.video_url ? `Preview video ${name}` : `Preview ${name}`}>
          <MediaThumbnail photo={photo} />
          {gps && <span className="review-gps" aria-hidden="true"><LocateFixed size={13} />GPS</span>}
        </button>
        <label className="review-item-check">
          <input type="checkbox" aria-label={`Select ${name}`} disabled={busy} checked={selected} onChange={onToggle} />
        </label>
      </div>
      <div className="review-caption">
        <details>
          <summary>
            <span>{!captured && posted ? `Posted ${formatDate(posted)}` : photoDate(photo)}</span>
            <ChevronDown size={15} aria-hidden="true" />
          </summary>
          <div className="review-file-details">
            <p>{name}</p>
            {sourceDate && sourceDate !== captured && <p>Source date {formatDate(sourceDate)}</p>}
            {posted && captured && <p>Posted {formatDate(posted)}</p>}
            {gps && <p>{gps}</p>}
            {suggestion && <p>{item.suggestion_reason} · Stop {suggestion.position} · {formatDate(suggestion.visited_on)}</p>}
          </div>
        </details>
        {showResult && <p className="review-result">{item.result} · {reviewLabels[photo.state]}</p>}
        {assigned && <p className="review-assigned">{assigned.place.name} · Stop {assigned.position} · {formatDate(assigned.visited_on)}</p>}
        {item.issue && <p className="review-issue">{item.issue}</p>}
        {otherTrip && <p className="error">{assignedTrip ? `Assigned to ${assignedTrip}.` : 'Already assigned to another trip.'} Select individually to change it.</p>}
        {suggestion ? (
          <button type="button" className="review-link review-inline-action" disabled={busy || addingStop}
            title={`${item.suggestion_reason} · Stop ${suggestion.position} · ${formatDate(suggestion.visited_on)}`}
            onClick={() => onSuggest(suggestion)}>
            <MapPin size={14} aria-hidden="true" />
            <span>Use {suggestion.place.name}</span>
          </button>
        ) : hint && (
          <button type="button" className="review-link review-inline-action" disabled={busy || addingStop} onClick={() => onAddStop(hint)}>
            <Plus size={14} aria-hidden="true" />Add stop at GPS
          </button>
        )}
      </div>
    </li>
  )
}

function ReviewItems({
  data, run, status, trip, trips, destinationId, onDestinationChange, filtered, page, notice,
  onPage, onPlaceSaved, onVisitSaved, onUpdate,
}: {
  data: PageResult<ImportItem>
  page: number
  filtered: boolean
  notice?: string
  onPage: (page: number) => void
  run: ImportRun
  status: ReviewFilter
  trip: TripDetail
  trips: Trip[]
  destinationId: string
  onDestinationChange: (id: string) => void
  onPlaceSaved: () => void
  onVisitSaved: () => void
  onUpdate: (state: Photo['state'], count: number) => void
}) {
  const { results } = data
  const sourceTrip = destinationId === run.trip
  const destinationDetails = useApi<TripDetail>(sourceTrip ? null : `trips/${destinationId}/`)
  const target = sourceTrip ? trip : destinationDetails.data
  const [expanded, setExpanded] = useState(false)
  const [submitted, setSubmitted] = useState<ImportItem[]>()
  const [selected, setSelected] = useState(new Set<string>())
  const [destination, setDestination] = useState<Pick<Visit, 'id' | 'assignment_version'>>()
  const [dateMode, setDateMode] = useState('keep')
  const [date, setDate] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const busy = saving || submitted === results
  const [preview, setPreview] = useState<{ photos: ReviewPhoto[]; index: number } | null>(null)
  const [confirmation, setConfirmation] = useState<'move' | 'remove'>()
  const [newStop, setNewStop] = useState<{ hint?: Coordinates } | null>(null)
  const places = useList<Place>(newStop ? 'places/' : null)
  const assignmentTitle = useRef<HTMLHeadingElement>(null)
  const stopTitle = useRef<HTMLHeadingElement>(null)
  const photos = Array.from(new Map(results.flatMap(({ photo }) => photo ? [[photo.id, photo] as const] : [])).values())
  const mostlyPortrait = photos.filter((photo) => photo.height > photo.width).length > photos.length / 2
  const unit = photos.some((photo) => photo.video_url) ? 'items' : 'photos'
  const photoIds = photos.map((photo) => photo.id)
  const selection = photos.filter((photo) => selected.has(photo.id))
  const otherTripIds = new Set(photos
    .filter((photo) => photo.assigned_trip && photo.assigned_trip !== run.trip)
    .map((photo) => photo.id))
  const batchPhotoIds = photoIds.filter((id) => !otherTripIds.has(id))
  const allSelected = batchPhotoIds.length > 0 && batchPhotoIds.every((id) => selected.has(id))
  const moving = selection.some((photo) => photo.assigned_trip && photo.assigned_trip !== destinationId)
  const changingOtherTrip = selection.some((photo) => otherTripIds.has(photo.id))
  const disabled = busy || !!newStop || !selection.length
  const disableOtherActions = disabled || (changingOtherTrip && confirmation !== 'remove')
  const currentPreview = preview?.photos[preview.index]
  const needsDate = dateMode === 'set' && !/^\d{4}-\d{2}-\d{2}$/.test(date)
  const stop = target?.visits.find((visit) => visit.id === destination?.id)
  const changedStop = stop && stop.assignment_version !== destination?.assignment_version
  const disableApproval = disabled || !stop || changedStop || needsDate || (moving && confirmation !== 'move')
  const suggestedStop = (item: ImportItem) => trip.visits.find((visit) =>
    visit.id === item.suggested_visit && visit.assignment_version === item.suggested_visit_version
  )
  const suggestions = new Map<string, string[]>()
  if (status === 'pending' && sourceTrip) {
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

  function openControls() {
    setExpanded(true)
    requestAnimationFrame(() => assignmentTitle.current?.focus())
  }

  function chooseStop(id: string) {
    setDestination(target?.visits.find((visit) => visit.id === id))
    setConfirmation(undefined)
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
      setConfirmation(undefined)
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
    if (state === 'approved' ? disableApproval : disableOtherActions) return
    setError('')
    setSaving(true)
    try {
      const body = {
        run: run.id,
        destination_trip: state === 'approved' && !sourceTrip ? destinationId : undefined,
        confirm_other_trip: state === 'approved' ? confirmation === 'move' : confirmation === 'remove',
        photo_ids: selection.map((photo) => photo.id),
        review_tokens: Object.fromEntries(selection.map((photo) => [photo.id, photo.review_token])),
        state,
        visit: state === 'approved' ? destination?.id : null,
        visit_version: state === 'approved' ? destination?.assignment_version : undefined,
        captured_on: state !== 'approved' || dateMode === 'keep' ? undefined : dateMode === 'clear' ? null : date,
      }
      const response = await api<{ updated: number }>('imports/review/', { method: 'POST', body })
      setSubmitted(results)
      select([])
      setExpanded(false)
      onUpdate(state, response.updated)
    } catch (error) {
      setError(messageFor(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      {newStop && target && (
        <section className="panel workflow-card workflow-stop-editor form-stack">
          <h2 ref={stopTitle} tabIndex={-1}>Add a stop for {target.title}</h2>
          {places.error && <p className="error" role="alert">{places.error}</p>}
          <VisitEditor
            key={`${newStop.hint?.latitude},${newStop.hint?.longitude}`}
            trip={target}
            places={places.data ?? []}
            hint={newStop.hint}
            onPlaceSaved={() => { places.reload(); onPlaceSaved() }}
            onSave={(saved) => {
              setNewStop(null)
              setDestination(saved)
              setConfirmation(undefined)
              if (!sourceTrip) destinationDetails.reload()
              onVisitSaved()
              openControls()
            }}
            onCancel={() => setNewStop(null)}
          />
        </section>
      )}

      <div className={photos.length ? 'review-workspace has-photos' : 'review-workspace'}>
        <section className="review-photo-stream" aria-label="Import items">
          {status === 'all' && (
            <p className="muted review-source-hint">
              {filtered ? 'Matching imported and reused entries.' : 'All source entries, including duplicates.'} Entries for the same file share one selection.
            </p>
          )}
          {groups.length > 0 && (
            <div className="review-groups" role="group" aria-label="Suggested stops on this page">
              <span>Suggested stops</span>
              {groups.map(({ visit, ids }) => (
                <button className="button" type="button" key={visit.id} disabled={busy || !!newStop} onClick={() => {
                  select(ids, visit.id)
                  openControls()
                }}>
                  <MapPin size={15} aria-hidden="true" />
                  <span>Select {ids.length} for {visit.place.name} <small>Stop {visit.position} · {formatDate(visit.visited_on)}</small></span>
                </button>
              ))}
            </div>
          )}
          <div className="review-select-bar">
            {photos.length > 0 && status !== 'all' && (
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
            <span className="review-selected-count" role="status">
              {selected.size ? `${selected.size} selected` : notice || (filtered
                ? `${data.count} ${data.count === 1 ? 'match' : 'matches'} in ${reviewLabels[status]}`
                : `${results.length} of ${data.count} shown`)}
            </span>
            {photos.length > 0 && (
              <button type="button" className="review-skip" onClick={openControls}>Jump to assignment</button>
            )}
            {(data.next || data.previous) && (
              <nav className="review-paging" aria-label="Pagination">
                <button type="button" className="icon-button" aria-label="Previous" disabled={!data.previous || busy} onClick={() => onPage(page - 1)}>
                  <ChevronLeft size={18} />
                </button>
                <span>Page {page}</span>
                <button type="button" className="icon-button" aria-label="Next" disabled={!data.next || busy} onClick={() => onPage(page + 1)}>
                  <ChevronRight size={18} />
                </button>
              </nav>
            )}
          </div>
          <ul className={photos.length ? 'review-grid' : 'review-files'} role="list" data-portrait={mostlyPortrait}>
            {results.map((item) => {
              const photo = item.photo
              return (
                <ReviewTile
                  key={item.id}
                  item={item}
                  showResult={status === 'all'}
                  suggestion={status === 'pending' && sourceTrip ? suggestedStop(item) : undefined}
                  assigned={photo?.visit ? trip.visits.find((visit) => visit.id === photo.visit) : undefined}
                  assignedTrip={photo?.assigned_trip && photo.assigned_trip !== run.trip
                    ? trips.find((entry) => entry.id === photo.assigned_trip)?.title : undefined}
                  otherTrip={!!photo && otherTripIds.has(photo.id)}
                  selected={!!photo && selected.has(photo.id)}
                  busy={busy}
                  addingStop={!!newStop || !target}
                  onToggle={() => photo && toggle(photo.id)}
                  onPreview={() => photo && setPreview({ photos, index: photoIds.indexOf(photo.id) })}
                  onSuggest={(visit) => {
                    if (!photo) return
                    select([photo.id], visit.id)
                    openControls()
                  }}
                  onAddStop={(hint) => {
                    if (!photo) return
                    select([photo.id])
                    setNewStop({ hint })
                  }}
                />
              )
            })}
          </ul>
        </section>
        {photos.length > 0 && (
          <section className="panel review-controls" aria-labelledby="review-assignment-title" aria-busy={busy} data-expanded={expanded}>
            <div className="review-mobile-actions">
              <span>{selection.length} selected</span>
              <button className="button" aria-controls="review-options" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
                {expanded ? 'Hide actions' : selection.length ? 'Review selection' : 'Assignment options'}
                <ChevronDown size={16} aria-hidden="true" />
              </button>
            </div>
            <div id="review-options" className="review-options">
              <div className="section-heading">
                <h2 id="review-assignment-title" ref={assignmentTitle} tabIndex={-1}>Assign {unit}</h2>
                {selection.length > 0 && <button className="review-link" disabled={busy} onClick={() => select([])}>Clear</button>}
              </div>
              {!selection.length && (
                <p className="muted review-instructions">
                  Select {unit} and choose a stop. Apply your selection to add them to the archive.
                </p>
              )}
              {selection.length > 0 && (
                <div className="review-selection">
                  <strong>{selection.length} selected</strong>
                  <div className="review-thumbnails">
                    {selection.map((photo, index) => (
                      <button className="image-button" key={photo.id} aria-label={`Preview selected ${photo.video_url ? 'video' : 'photo'} ${index + 1}`} onClick={() => setPreview({ photos: selection, index })}>
                        <MediaThumbnail photo={photo} />
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {(trips.length > 1 || !sourceTrip) && (
                <label>Destination trip
                  <select value={destinationId} disabled={busy || !!newStop} onChange={(event) => {
                    chooseStop('')
                    onDestinationChange(event.target.value)
                  }}>
                    <option value={run.trip}>{trip.title} · Import trip</option>
                    {trips.filter((entry) => entry.id !== run.trip).map((entry) => (
                      <option key={entry.id} value={entry.id}>{entry.title} · {tripDates(entry)}</option>
                    ))}
                  </select>
                </label>
              )}
              {destinationDetails.error && (
                <div className="actions">
                  <p className="error" role="alert">{destinationDetails.error}</p>
                  <button type="button" className="review-link" onClick={destinationDetails.reload}>Retry</button>
                </div>
              )}
              <label>Assign to stop
                <select value={changedStop ? '' : stop?.id ?? ''} disabled={busy || !!newStop || !target} onChange={(event) => chooseStop(event.target.value)}>
                  <option value="">{destinationDetails.loading ? 'Loading stops…' : target?.visits.length === 0 ? 'No stops yet' : 'Choose a stop'}</option>
                  {target?.visits.map((visit) => <option value={visit.id} key={visit.id}>{visit.place.name} · Stop {visit.position} · {formatDate(visit.visited_on)}</option>)}
                </select>
              </label>
              <button type="button" className="button quiet review-add-stop" disabled={busy || !target} onClick={() => newStop ? stopTitle.current?.focus() : setNewStop({})}>
                <Plus size={16} aria-hidden="true" />{newStop ? 'Finish adding stop' : 'Add stop'}
              </button>
              {stop && !changedStop && !newStop && !busy && (
                  <StopComparison key={stop.id} stop={stop} onOpen={() => setExpanded(true)} selection={selection.map((photo) => ({
                  ...photo,
                  published_at: results.find((item) => item.photo?.id === photo.id)?.published_at,
                }))} />
              )}
              <details className="workflow-disclosure review-date-options">
                <summary><CalendarDays size={16} aria-hidden="true" />{dateMode === 'keep' ? 'Adjust capture date' : dateMode === 'clear' ? 'Clear capture date' : 'Set capture date'}<ChevronDown size={16} aria-hidden="true" /></summary>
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
              {selection.length > 0 && stop && target && !changedStop && (
                <p className="review-decision">
                  Approve for <strong>{stop.place.name}</strong> in {target.title}.
                  {dateMode === 'clear' && ' Clear all selected dates.'}
                  {dateMode === 'set' && !needsDate && ` Set all selected dates to ${formatDate(date)}.`}
                </p>
              )}
              {moving && stop && !changedStop && (
                <label className="check error">
                  <input type="checkbox" checked={confirmation === 'move'} disabled={busy} onChange={(event) => setConfirmation(event.target.checked ? 'move' : undefined)} />
                  Allow moving approved {unit} between trips
                </label>
              )}
              <button type="button" className="button primary" disabled={disableApproval} onClick={() => apply('approved')}><Check size={17} aria-hidden="true" />{busy ? 'Saving…' : 'Apply to selection'}</button>
              {changingOtherTrip && (
                <label className="check error">
                  <input type="checkbox" checked={confirmation === 'remove'} disabled={busy} onChange={(event) => setConfirmation(event.target.checked ? 'remove' : undefined)} />
                  Allow removing {unit} from another trip
                </label>
              )}
              <div className="actions review-secondary-actions">
                {status !== 'ignored' && <button type="button" className="button quiet" disabled={disableOtherActions} onClick={() => apply('ignored')}><FileMinus size={15} aria-hidden="true" />Ignore</button>}
                {status !== 'pending' && <button type="button" className="button quiet" disabled={disableOtherActions} onClick={() => apply('pending')}><RotateCcw size={15} aria-hidden="true" />Return to pending</button>}
              </div>
              {error && <p role="alert" className="error">{error}</p>}
            </div>
          </section>
        )}
      </div>
      {preview && currentPreview && (
        <PhotoDialog
          photo={currentPreview}
          position={`${preview.index + 1} of ${preview.photos.length}`}
          onClose={() => setPreview(null)}
          previous={preview.index > 0 ? () => setPreview({ ...preview, index: preview.index - 1 }) : undefined}
          next={preview.index + 1 < preview.photos.length ? () => setPreview({ ...preview, index: preview.index + 1 }) : undefined}
        >
          <div className="review-preview-controls">
            <span className="muted">{otherTripIds.has(currentPreview.id) ? 'Already assigned to another trip.' : `${selected.size} selected`}</span>
            <button type="button" className="button" aria-pressed={selected.has(currentPreview.id)}
              disabled={busy} onClick={() => toggle(currentPreview.id)}>
              {selected.has(currentPreview.id) ? <Check size={16} aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />}
              {selected.has(currentPreview.id) ? 'Selected' : 'Select'}
            </button>
          </div>
        </PhotoDialog>
      )}
    </>
  )
}

function ReviewQueue({ run, trip, trips, onVisitSaved, status, mediaType, gps, page, nextBatch, notice, onPage, onUpdate, onClearFilters }: {
  run: ImportRun
  trip: TripDetail
  trips: Trip[]
  onVisitSaved: () => void
  status: ReviewFilter
  mediaType: string
  gps: GpsFilter
  page: number
  nextBatch?: ImportRun
  notice?: string
  onClearFilters: () => void
  onPage: (page: number) => void
  onUpdate: (message: string, page: number) => void
}) {
  const [destinationId, setDestinationId] = useState(run.trip)
  const byPhoto = status === 'pending' || status === 'approved' || status === 'ignored'
  const query = new URLSearchParams({ status, page: String(page) })
  if (byPhoto) query.set('unique', '1')
  if (mediaType) query.set('media_type', mediaType)
  if (gps) query.set('gps', gps)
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
  if (!data) return <p role="status" className="muted">Loading items…</p>

  if (data.results.length === 0) {
    if (mediaType || gps) return (
      <div className="review-empty">
        {notice && <p role="status" className="success">{notice}</p>}
        <p role="status" className="muted">No items match these filters.</p>
        <button className="button" onClick={onClearFilters}>Clear filters</button>
      </div>
    )
    if (status !== 'pending') return (
      <div className="review-empty">
        {notice && <p role="status" className="success">{notice}</p>}
        <p className="muted">No items match this filter.</p>
      </div>
    )
    return (
      <section className="panel workflow-card review-complete">
        <div>
          {notice && <p role="status" className="success">{notice}</p>}
          <p className="actions"><CheckCircle2 size={21} aria-hidden="true" />
            {run.source === 'instagram' ? 'No items are waiting for review.' : 'No photos are waiting for review.'}
          </p>
        </div>
        <div className="actions">
          <a className="button" href={`?view=archive&trip=${destinationId}`}>View in archive</a>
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
      <ReviewItems
        key={data.results.map((item) => `${item.id}:${item.photo?.review_token}`).join(',')}
        data={data}
        filtered={!!mediaType || !!gps}
        page={page}
        notice={notice}
        onPage={onPage}
        run={run}
        status={status}
        trip={trip}
        trips={trips}
        destinationId={destinationId}
        onDestinationChange={setDestinationId}
        onPlaceSaved={onVisitSaved}
        onVisitSaved={() => { onVisitSaved(); items.reload() }}
        onUpdate={(state, count) => {
          const emptied = byPhoto && status !== state && !data.next && count === data.results.length
          if (!emptied || page === 1) items.reload()
          const result = state === 'pending' ? 'returned to review' : state
          const unit = run.source === 'instagram' ? 'item' : 'photo'
          onUpdate(`${count} ${unit}${count === 1 ? '' : 's'} ${result}.`, emptied && page > 1 ? page - 1 : page)
        }}
      />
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
  const mediaType = !sourceOnly(status) && (media === 'photo' || media === 'video') ? media : ''
  const coordinates = params.get('gps')
  const gps = !sourceOnly(status) && (coordinates === '0' || coordinates === '1') ? coordinates : ''
  const filters = `${status}:${mediaType}:${gps}`
  const page = pageNumber(params)
  const [refresh, setRefresh] = useState(0)
  const [notice, setNotice] = useState<{ run: string; filters: string; page: number; message: string }>()
  const stream = useRef<HTMLDivElement>(null)

  const changeFilters: ChangeQuery = (changes) => {
    if (!run || (changes.status === status && page === 1)) return
    if (!confirmDiscard('Discard this stop draft and change filters?')) return
    setNotice(undefined)
    change({ run: run.id, ...(sourceOnly(status) ? { media_type: null, gps: null } : {}), ...changes, page: null })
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
        {run && (
          <div className="actions">
            <button className="button quiet" onClick={refreshBatch}><RefreshCw size={16} aria-hidden="true" />Refresh</button>
            <a className="button" href={`?view=trips&trip=${encodeURIComponent(run.trip)}`}>Open trip<ArrowUpRight size={16} aria-hidden="true" /></a>
          </div>
        )}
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
          <section className="review-batch" aria-label="Batch details">
            <div className="review-batch-filter">
              <div className="review-batch-label">
                <label htmlFor="review-run">Import batch</label>
                {tripScope && <a href="?view=imports">Show all batches</a>}
              </div>
              <select id="review-run" value={run.id} onChange={(event) => {
                if (!confirmDiscard('Discard this stop draft and switch batches?')) return
                setNotice(undefined)
                change({ run: event.target.value, page: null, status: null, media_type: null, gps: null })
              }}>
                {visibleRuns?.map((item) => (
                  <option key={item.id} value={item.id}>
                    {trips.data?.find((entry) => entry.id === item.trip)?.title ?? 'Trip'} · {sources[item.source] || item.source} · {batchDate.format(new Date(item.created_at))} · {item.review_counts.pending} to review
                  </option>
                ))}
              </select>
            </div>
            <BatchProgress run={run} />
            <BatchFilters run={run} status={status} mediaType={mediaType} gps={gps} onFilter={changeFilters} />
          </section>
        )}
        {trip.loading && <p role="status" className="muted">Loading trip…</p>}
        {run && trip.data && (
          <div ref={stream} className="review-stream form-stack">
            <ReviewQueue
              key={`${run.id}:${filters}:${page}:${refresh}`}
              run={run}
              trip={trip.data}
              trips={trips.data ?? []}
              onVisitSaved={trip.reload}
              status={status}
              mediaType={mediaType}
              gps={gps}
              page={page}
              nextBatch={nextBatch}
              notice={notice?.run === run.id && notice.filters === filters && notice.page === page ? notice.message : undefined}
              onClearFilters={() => changeFilters({ media_type: null, gps: null })}
              onPage={goToPage}
              onUpdate={(message, number) => {
                runs.reload()
                if (params.toString() !== new URLSearchParams(window.location.search).toString()) return
                if (number !== page) goToPage(number)
                else if (!runId) change({ run: run.id })
                setNotice({ run: run.id, filters, page: number, message })
              }}
            />
          </div>
        )}
      </section>
    </div>
  )
}
