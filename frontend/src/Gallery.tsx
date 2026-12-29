import { ArrowUpRight, Heart, ImageOff, MapPin, Pencil, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api, messageFor } from './api'
import { photoDate } from './catalog'
import type { PageResult, Photo } from './catalog'
import { Pagination } from './Pagination'
import { useUnsavedChanges } from './navigation'
import { PhotoDialog } from './PhotoDialog'
import { useApi } from './useData'

const captionLimit = 2_200

interface LibraryPhoto extends Omit<Photo, 'state'> {
  favorite: boolean
  trip: string
  trip_title: string
  place: string
  place_name: string
}

interface LibraryPage extends PageResult<LibraryPhoto> {
  offset: number
}

function pagePath(scope: string, page: number) {
  const query = new URLSearchParams(scope)
  query.set('page', String(page))
  return 'photos/?' + query
}

function PhotoViewer({ initial, index, page, scope, onClose }: {
  initial: LibraryPage
  index: number
  page: number
  scope: string
  onClose: (page: number, changed: boolean) => void
}) {
  const [current, setCurrent] = useState({ data: initial, index, page })
  const request = useRef<AbortController | null>(null)
  const editButton = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(false)
  const [savedCaption, setSavedCaption] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [draft, setDraft] = useState<string | null>(null)
  const [changed, setChanged] = useState(false)
  const photo = current.data.results[current.index]
  const position = current.data.offset + current.index + 1
  const dirty = draft !== null && draft !== photo.caption
  const captionLength = Array.from(draft?.trim() ?? '').length
  const tooLong = captionLength > captionLimit
  const busy = loading || saving
  const locked = busy || draft !== null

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
    const nextIndex = current.index + step
    setError('')
    if (current.data.results[nextIndex]) {
      setCurrent({ ...current, index: nextIndex })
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
      const results = current.data.results.map((item) => item.id === photo.id ? { ...item, ...updated } : item)
      setCurrent({ ...current, data: { ...current.data, results } })
      if ('caption' in updated) {
        setSavedCaption(photo.id)
        closeEditor()
      }
      setChanged(true)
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
      position={position + ' of ' + current.data.count}
      previous={!locked && position > 1 ? () => move(-1) : undefined}
      next={!locked && position < current.data.count ? () => move(1) : undefined}
      onClose={() => {
        if (saving) return
        if (draft !== null) {
          if (!dirty || window.confirm('Discard your caption changes?')) closeEditor()
          return
        }
        onClose(current.page, changed)
      }}
      editing={draft !== null}
    >
      <div className="photo-details">
        <div className="photo-location">
          <strong>{photo.place_name}</strong>
          <span className="muted">{photo.trip_title}</span>
        </div>
        <div className="actions">
          <button className="button favorite" aria-pressed={photo.favorite} disabled={locked} onClick={() => save({ favorite: !photo.favorite })}>
            <Heart size={17} aria-hidden="true" fill={photo.favorite ? 'currentColor' : 'none'} />Favorite
          </button>
          {draft === null && (
            <>
              <button className="button" ref={editButton} disabled={busy} onClick={() => { setSavedCaption(null); setDraft(photo.caption) }}>
                <Pencil size={16} aria-hidden="true" />{photo.caption ? 'Edit caption' : 'Add caption'}
              </button>
              <a className="button" href={'?' + mapLink}><MapPin size={16} aria-hidden="true" />View stop</a>
            </>
          )}
        </div>
      </div>
      {savedCaption === photo.id && <span className="muted" role="status">Caption saved.</span>}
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
      {saving && <p className="muted" role="status">Updating photo…</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </PhotoDialog>
  )
}

function Thumbnail({ photo }: { photo: LibraryPhoto }) {
  const [broken, setBroken] = useState(false)
  return (
    <>
      {broken
        ? <span className="photo-missing"><ImageOff aria-hidden="true" />Preview unavailable</span>
        : <img src={photo.thumbnail_url} loading="lazy" decoding="async" alt={photo.caption} onError={() => setBroken(true)} />}
      {photo.favorite && <span className="gallery-photo-icon"><Heart size={16} fill="currentColor" aria-hidden="true" /></span>}
    </>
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
  const compact = Boolean(placeName)
  const name = compact ? placeName + ' gallery' : 'Photo library'
  const data = gallery.data
  const photos = data?.results ?? []

  function closeViewer(target: number, changed: boolean) {
    setPreview(null)
    const query = new URLSearchParams(scope)
    if (changed && (query.has('favorite') || query.has('q'))) target = 1
    if (target !== page) onPage(target)
    else {
      if (changed) gallery.reload()
      grid.current?.querySelectorAll('button')[preview ?? 0]?.focus({ preventScroll: true })
    }
  }

  return (
    <section className={compact ? 'panel form-stack gallery' : 'form-stack library'} aria-label={name}>
      <div className="section-heading">
        <div className="gallery-heading">
          {compact && <h2>{placeName}</h2>}
          {data && <p className="muted" role="status">{data.count} {data.count === 1 ? 'photo' : 'photos'}</p>}
        </div>
        {onExpand && <button className="icon-button" onClick={onExpand} aria-label="Expand gallery"><ArrowUpRight size={21} aria-hidden="true" /></button>}
        {onClose && <button className="icon-button" onClick={onClose} aria-label={'Close ' + name}><X size={19} aria-hidden="true" /></button>}
      </div>
      {children}
      {gallery.loading && <p role="status" className="muted">Loading photos…</p>}
      {gallery.error && (
        <div className="actions">
          <p role="alert" className="error">{gallery.error}</p>
          <button className="button" onClick={gallery.reload}>Retry</button>
          {page > 1 && <button className="button" onClick={() => onPage(1)}>First page</button>}
        </div>
      )}
      {data && !photos.length && <p className="muted">{compact ? 'No approved photos here yet.' : 'No approved photos match this view. Try changing the filters or reviewing your imports.'}</p>}
      {!!photos.length && (
        <ul ref={grid} className="photo-grid">
          {photos.map((photo, index) => (
            <li key={photo.id}>
              <button className="gallery-photo" onClick={() => setPreview(index)} aria-label={`Open photo ${data!.offset + index + 1}, ${photoDate(photo)}, ${photo.place_name}${photo.favorite ? ', favorite' : ''}`}>
                <Thumbnail photo={photo} />
              </button>
              {!compact && <strong>{photo.place_name}</strong>}
              <p className="muted">{photoDate(photo)}{!compact && ' · ' + photo.trip_title}</p>
            </li>
          ))}
        </ul>
      )}
      {data && <Pagination page={page} next={data.next} previous={data.previous} onPage={onPage} />}
      {preview !== null && data && (
        <PhotoViewer initial={data} page={page} index={preview} scope={scope} onClose={closeViewer} />
      )}
    </section>
  )
}
