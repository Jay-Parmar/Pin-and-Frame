import { ArrowUpRight, Heart, Images, MapPin, Pencil, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api, messageFor } from './api'
import type { PageResult, Photo } from './catalog'
import { MediaThumbnail } from './MediaThumbnail'
import { Pagination } from './Pagination'
import { pageNumber, useUnsavedChanges } from './navigation'
import { mediaDate, PhotoDialog } from './PhotoDialog'
import { useApi } from './useData'

const captionLimit = 2_200

interface LibraryPhoto extends Omit<Photo, 'state'> {
  favorite: boolean
  trip: string
  trip_title: string
  place: string
  place_name: string
  visited_on: string
}

interface LibraryPage extends PageResult<LibraryPhoto> {
  offset: number
}

interface ViewerPage {
  data: LibraryPage
  index: number
  page: number
  outside?: LibraryPhoto
}

function pagePath(scope: string, page: number | 'last') {
  const query = new URLSearchParams(scope)
  query.set('page', String(page))
  return 'photos/?' + query
}

async function refreshMatches(scope: string, current: ViewerPage, saved: LibraryPhoto, signal: AbortSignal): Promise<ViewerPage> {
  // Removing or restoring the final photo can remove or create an entire page.
  // Edits earlier in the list must stay on the same page even if the total grows.
  const atEnd = current.outside
    ? current.index === current.data.results.length
    : current.data.results.length === 1
  const path = pagePath(scope, !current.data.next && atEnd ? 'last' : current.page)
  const data = await api<LibraryPage>(path, { signal })
  const page = data.previous ? pageNumber(new URL(data.previous, window.location.origin).searchParams) + 1 : 1
  const index = data.results.findIndex((item) => item.id === saved.id)
  if (index >= 0) return { data, page, index }
  const expectedCount = current.data.count - (current.outside ? 0 : 1)
  if (data.count !== expectedCount) throw new Error('The filtered list changed in another tab.')

  // Keep the edited photo open between its two neighbors, including across pages.
  const slot = current.data.offset + current.index - data.offset
  return { data, page, index: Math.max(0, Math.min(slot, data.results.length)), outside: saved }
}

function PhotoViewer({ initial, index, page, scope, onClose }: {
  initial: LibraryPage
  index: number
  page: number
  scope: string
  onClose: (page: number, index: number, changed: boolean) => void
}) {
  const [current, setCurrent] = useState<ViewerPage>({ data: initial, index, page })
  const request = useRef<AbortController | null>(null)
  const editButton = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(false)
  const [savedCaption, setSavedCaption] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [draft, setDraft] = useState<string | null>(null)
  const [changed, setChanged] = useState(false)
  const [refreshFailed, setRefreshFailed] = useState(false)
  const photo = current.outside ?? current.data.results[current.index]
  const position = current.data.offset + current.index + 1
  const dirty = draft !== null && draft !== photo.caption
  const captionLength = Array.from(draft?.trim() ?? '').length
  const tooLong = captionLength > captionLimit
  const busy = loading || saving
  const locked = busy || draft !== null || refreshFailed

  useUnsavedChanges(dirty)

  useEffect(() => () => request.current?.abort(), [])

  useEffect(() => {
    if (draft === null && restoreFocus.current && !busy) {
      restoreFocus.current = false
      editButton.current?.focus()
    }
  }, [draft, busy])

  function closeEditor() {
    restoreFocus.current = true
    setDraft(null)
    setError('')
  }

  async function move(step: 1 | -1) {
    if (request.current) return
    const nextIndex = current.index + (step === 1 && current.outside ? 0 : step)
    setSavedCaption(null)
    setError('')
    if (current.data.results[nextIndex]) {
      setCurrent({ data: current.data, page: current.page, index: nextIndex })
      return
    }
    const controller = new AbortController()
    request.current = controller
    setLoading(true)
    try {
      const nextPage = current.page + step
      const data = await api<LibraryPage>(pagePath(scope, nextPage), { signal: controller.signal })
      if (controller.signal.aborted) return
      if (!data.results.length) throw new Error('These photos have changed. Reopen the gallery.')
      setCurrent({ data, index: step === 1 ? 0 : data.results.length - 1, page: nextPage })
    } catch (error) {
      if (!controller.signal.aborted) setError('Could not load more photos. ' + messageFor(error))
    } finally {
      if (!controller.signal.aborted) {
        request.current = null
        setLoading(false)
      }
    }
  }

  async function save(body: { favorite: boolean } | { caption: string; previous_caption: string }) {
    if (request.current || tooLong) return
    const controller = new AbortController()
    request.current = controller
    setSaving(true)
    setError('')
    try {
      const field = 'favorite' in body ? 'favorite' : 'caption'
      const updated = await api<{ favorite: boolean } | { caption: string }>(
        `photos/${photo.id}/${field}/`, { method: 'PATCH', body, signal: controller.signal },
      )
      if (controller.signal.aborted) return
      if ('caption' in updated) {
        setSavedCaption(photo.id)
        closeEditor()
      }
      setChanged(true)
      const saved = { ...photo, ...updated }
      const filters = new URLSearchParams(scope)
      if (filters.has(field === 'favorite' ? 'favorite' : 'q')) {
        try {
          const next = await refreshMatches(scope, current, saved, controller.signal)
          if (!controller.signal.aborted) setCurrent(next)
          return
        } catch {
          if (controller.signal.aborted) return
          setRefreshFailed(true)
          setError('Your change was saved. Close the preview to reload the filtered photos.')
        }
      }
      const results = current.data.results.map((item) => item.id === photo.id ? saved : item)
      setCurrent({ ...current, data: { ...current.data, results }, outside: current.outside && saved })
    } catch (error) {
      if (!controller.signal.aborted) setError(messageFor(error))
    } finally {
      if (!controller.signal.aborted) {
        request.current = null
        setSaving(false)
      }
    }
  }

  const mapLink = new URLSearchParams({ trip: photo.trip, place: photo.place, visit: photo.visit! })
  return (
    <PhotoDialog
      photo={photo}
      position={current.outside ? 'Outside current filters' : position + ' of ' + current.data.count}
      previous={!locked && position > 1 ? () => move(-1) : undefined}
      next={!locked && (current.outside ? position <= current.data.count : position < current.data.count) ? () => move(1) : undefined}
      onClose={() => {
        if (saving) return
        if (draft !== null) {
          if (!dirty || window.confirm('Discard your caption changes?')) closeEditor()
          return
        }
        onClose(refreshFailed ? 1 : current.page, current.index, changed)
      }}
      editing={draft !== null}
      error={error}
    >
      <div className="photo-details">
        <div className="photo-location">
          <strong>{photo.place_name}</strong>
          <span className="muted">{photo.trip_title}</span>
        </div>
        {draft === null && (
          <div className="photo-actions">
            <button className="button favorite" aria-pressed={photo.favorite} disabled={locked} onClick={() => save({ favorite: !photo.favorite })}>
              <Heart size={17} aria-hidden="true" fill={photo.favorite ? 'currentColor' : 'none'} />Favorite
            </button>
            <button className="button" ref={editButton} disabled={locked} onClick={() => { setSavedCaption(null); setDraft(photo.caption) }}>
              <Pencil size={16} aria-hidden="true" />{photo.caption ? 'Edit caption' : 'Add caption'}
            </button>
            <a className="button" href={'?' + mapLink}><MapPin size={16} aria-hidden="true" />View stop</a>
          </div>
        )}
      </div>
      {savedCaption === photo.id && <span className="caption-saved" role="status">Caption saved.</span>}
      {draft !== null && (
        <form className="caption-editor" onSubmit={(event) => {
          event.preventDefault()
          save({ caption: draft, previous_caption: photo.caption })
        }}>
          <label>Caption
            <textarea value={draft} rows={3} autoFocus readOnly={busy}
              aria-describedby="caption-limit" aria-invalid={tooLong}
              onChange={(event) => { setDraft(event.target.value); setError('') }} />
          </label>
          <p className={tooLong ? 'error' : 'muted'} id="caption-limit">
            {captionLength.toLocaleString()} / {captionLimit.toLocaleString()} characters
          </p>
          <div className="actions">
            <button className="button primary" disabled={busy || !dirty || tooLong}>Save caption</button>
            <button className="button" type="button" disabled={busy} onClick={closeEditor}>Cancel</button>
          </div>
        </form>
      )}
      {loading && <p className="muted" role="status">Loading photos…</p>}
      {saving && <p className="muted" role="status">Updating {photo.video_url ? 'video' : 'photo'}…</p>}
    </PhotoDialog>
  )
}

interface GalleryProps {
  scope: string
  page: number
  onPage: (page: number) => void
  placeName?: string
  onExpand?: () => void
  onClose?: () => void
  children?: React.ReactNode
}

export function Gallery({ scope, page, placeName, onPage, onExpand, onClose, children }: GalleryProps) {
  const gallery = useApi<LibraryPage>(pagePath(scope, page))
  const [preview, setPreview] = useState<number | null>(null)
  const grid = useRef<HTMLUListElement>(null)
  const count = useRef<HTMLParagraphElement>(null)
  const returnIndex = useRef<number | null>(null)
  const compact = Boolean(placeName)
  const name = compact ? placeName + ' gallery' : 'Photo library'
  const data = gallery.data
  const photos = data?.results ?? []
  const videosOnly = new URLSearchParams(scope).get('media_type') === 'video'
  const hasVideo = videosOnly || photos.some((photo) => photo.video_url)
  const unit = data?.count === 1 ? (hasVideo ? 'video' : 'photo') : videosOnly ? 'videos' : hasVideo ? 'items' : 'photos'

  useEffect(() => {
    setPreview(null)
  }, [page])

  useEffect(() => {
    if (!data || returnIndex.current === null) return
    const buttons = grid.current?.querySelectorAll('button')
    const target = buttons?.[Math.min(returnIndex.current, buttons.length - 1)] ?? count.current
    target?.focus()
    returnIndex.current = null
  }, [data])

  function closeViewer(target: number, index: number, changed: boolean) {
    setPreview(null)
    if (!changed && target === page) return
    returnIndex.current = index
    if (target !== page) onPage(target)
    else gallery.reload()
  }

  return (
    <section className={compact ? 'media-gallery gallery panel' : 'media-gallery library'} aria-label={name}>
      <div className="gallery-toolbar">
        <div className="gallery-heading">
          {compact && <h2>{placeName}</h2>}
          {data && <p ref={count} tabIndex={-1} className="gallery-count" role="status">{data.count} {unit}</p>}
        </div>
        {onExpand && <button className="icon-button" onClick={onExpand} aria-label="Expand gallery" title="Expand gallery"><ArrowUpRight size={20} aria-hidden="true" /></button>}
        {onClose && <button className="icon-button" onClick={onClose} aria-label={'Close ' + name} title="Close gallery"><X size={18} aria-hidden="true" /></button>}
      </div>
      {children}
      {gallery.loading && <p role="status" className="muted">Loading {videosOnly ? 'videos' : 'photos'}…</p>}
      {gallery.error && (
        <div className="actions">
          <p role="alert" className="error">{gallery.error}</p>
          <button className="button" onClick={gallery.reload}>Retry</button>
          {page > 1 && <button className="button" onClick={() => onPage(1)}>First page</button>}
        </div>
      )}
      {data && !photos.length && (
        <div className="gallery-empty">
          <Images size={27} aria-hidden="true" />
          <p>{compact ? 'No approved photos here yet.' : `No approved ${unit} match this view. Try changing the filters or reviewing your imports.`}</p>
        </div>
      )}
      {!!photos.length && (
        <ul ref={grid} className="photo-grid" role="list">
          {photos.map((photo, index) => (
            <li key={photo.id}>
              <button className="gallery-entry" onClick={() => setPreview(index)}
                aria-label={`Open ${photo.video_url ? 'video' : 'photo'} ${data!.offset + index + 1}, ${mediaDate(photo)}, ${photo.place_name}${photo.favorite ? ', favorite' : ''}`}>
                <span className="gallery-photo">
                  <MediaThumbnail photo={photo} alt={photo.caption} />
                  {photo.favorite && <span className="gallery-photo-icon"><Heart size={15} fill="currentColor" aria-hidden="true" /></span>}
                </span>
                <span className="gallery-info">
                  {!compact && <strong title={photo.place_name}>{photo.place_name}</strong>}
                  <span className="gallery-date">{mediaDate(photo)}</span>
                  {!compact && <span className="gallery-trip" title={photo.trip_title}>{photo.trip_title}</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {data && <Pagination page={page} next={data.next} previous={data.previous} onPage={(target) => {
        returnIndex.current = 0
        onPage(target)
      }} />}
      {preview !== null && data && (
        <PhotoViewer initial={data} page={page} index={preview} scope={scope} onClose={closeViewer} />
      )}
    </section>
  )
}
