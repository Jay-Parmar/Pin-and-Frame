import { ArrowLeftRight, ChevronLeft, ChevronRight, ImageOff, MapPin, Play, X, ZoomIn } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api, messageFor } from './api'
import { formatDate, photoDate } from './catalog'
import type { PageResult, Photo, Visit } from './catalog'
import { MediaThumbnail } from './MediaThumbnail'
import { PhotoDialog } from './PhotoDialog'
import './stopComparison.css'

type EvidencePhoto = Omit<Photo, 'state'> & { published_at?: string | null; visited_on?: string }
type Side = 'selected' | 'approved'

function evidenceDate(photo: EvidencePhoto) {
  const captured = photo.captured_on || photo.captured_at
  const posted = photo.published_at
  if (!captured) return posted ? `Posted ${formatDate(posted)}` : 'Capture date unknown'
  const date = `Captured ${photoDate(photo)}`
  return posted && posted.slice(0, 10) !== captured.slice(0, 10) ? `${date} · Posted ${formatDate(posted)}` : date
}

function ComparisonImage({ photo }: { photo: EvidencePhoto }) {
  const [failed, setFailed] = useState(false)
  return (
    <>
      {failed
        ? <span className="comparison-missing"><ImageOff size={24} />Preview unavailable</span>
        : <img src={photo.display_url} alt={photo.caption || 'Travel photo'} onError={() => setFailed(true)} />}
      <span className="comparison-enlarge" aria-hidden="true">
        {photo.video_url ? <Play size={17} fill="currentColor" /> : <ZoomIn size={18} />}
      </span>
    </>
  )
}

interface Pane {
  photos: EvidencePhoto[]
  index: number
  count: number
  choose: (id: string) => void
}

function ComparisonPane({ side, pane, onPreview }: {
  side: Side
  pane: Pane
  onPreview: () => void
}) {
  const { photos, index, count, choose } = pane
  const photo = photos[index]
  const selected = side === 'selected'
  const name = selected ? 'Selected' : 'Approved'
  const strip = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const row = strip.current
    const active = row?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
    if (!row || !active) return
    if (row.contains(document.activeElement)) active.focus({ preventScroll: true })
    row.scrollLeft = active.offsetLeft - (row.clientWidth - active.offsetWidth) / 2
  }, [index])

  return (
    <section className="comparison-pane" aria-label={name} data-side={side}>
      <div className="comparison-tools">
        <strong>{name}</strong>
        <div>
          <button type="button" className="icon-button" disabled={!index}
            aria-label={`Previous ${side} item`} aria-keyshortcuts={selected ? 'Shift+ArrowLeft' : 'ArrowLeft'}
            onClick={() => choose(photos[index - 1].id)}><ChevronLeft size={18} /></button>
          <span role="status">{index + 1} of {count}</span>
          <button type="button" className="icon-button" disabled={index + 1 >= photos.length}
            aria-label={`Next ${side} item`} aria-keyshortcuts={selected ? 'Shift+ArrowRight' : 'ArrowRight'}
            onClick={() => choose(photos[index + 1].id)}><ChevronRight size={18} /></button>
        </div>
      </div>
      <button type="button" className="comparison-image" aria-label={`Open ${side} ${photo.video_url ? 'video' : 'photo'}`}
        onClick={onPreview}>
        <ComparisonImage key={photo.id} photo={photo} />
      </button>
      <div className="comparison-meta">
        <strong>{evidenceDate(photo)}</strong>
        {photo.caption && <p title={photo.caption}>{photo.caption}</p>}
      </div>
      {photos.length > 1 && (
        <div ref={strip} className="comparison-thumbnails">
          {photos.map((item, i) => (
            <button type="button" className="image-button" key={item.id} aria-pressed={i === index}
              aria-label={`Show ${side} item ${i + 1}, ${evidenceDate(item)}`}
              tabIndex={i === index ? 0 : -1} onClick={() => choose(item.id)}>
              <MediaThumbnail photo={item} />
            </button>
          ))}
        </div>
      )}
    </section>
  )
}

function ComparisonDialog({ stop, selected, approved, onClose, onPreview, children }: {
  stop: Visit
  selected: Pane
  approved: Pane
  onClose: () => void
  onPreview: (side: Side) => void
  children: React.ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const element = dialog.current
    if (!element) return
    const trigger = document.activeElement
    element.showModal()
    return () => {
      element.close()
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true })
    }
  }, [])

  useEffect(() => {
    // Reaching an end can disable the focused navigation button.
    if (dialog.current?.open && document.activeElement === document.body) {
      dialog.current.querySelector('button')?.focus({ preventScroll: true })
    }
  })

  return (
    <dialog ref={dialog} className="comparison-dialog" aria-labelledby="comparison-title"
      onCancel={(event) => { event.preventDefault(); onClose() }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose() }}
      onKeyDown={(event) => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        event.preventDefault()
        const pane = event.shiftKey ? selected : approved
        const next = pane.photos[pane.index + (event.key === 'ArrowRight' ? 1 : -1)]
        if (next) pane.choose(next.id)
      }}>
      <div className="comparison-content">
        <header className="comparison-heading">
          <div>
            <h2 id="comparison-title" title={stop.place.name}>Compare with {stop.place.name}</h2>
            <p><MapPin size={14} aria-hidden="true" />Stop {stop.position} · Visited {formatDate(stop.visited_on)}</p>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close comparison"><X size={21} /></button>
        </header>
        <div className="comparison-pair">
          <ComparisonPane side="selected" pane={selected} onPreview={() => onPreview('selected')} />
          <ComparisonPane side="approved" pane={approved} onPreview={() => onPreview('approved')} />
        </div>
        {children}
        <footer className="comparison-keys">
          <span><kbd>←</kbd><kbd>→</kbd> Approved</span>
          <span><kbd>Shift</kbd> + <kbd>←</kbd><kbd>→</kbd> Selected</span>
          <span><kbd>Esc</kbd> Back to review</span>
        </footer>
      </div>
    </dialog>
  )
}

// The parent keys this component by stop, so switching stops cancels all outstanding requests.
export function StopComparison({ stop, selection, onOpen }: {
  stop: Visit
  selection: EvidencePhoto[]
  onOpen: () => void
}) {
  const [pages, setPages] = useState<PageResult<EvidencePhoto>[]>([])
  const [error, setError] = useState('')
  const [comparing, setComparing] = useState(false)
  const [preview, setPreview] = useState<Side>()
  const [selectedId, setSelectedId] = useState('')
  const [approvedId, setApprovedId] = useState('')
  const selectedIds = new Set(selection.map((item) => item.id))
  const references = new Map<string, EvidencePhoto>()
  for (const page of pages) {
    for (const item of page.results) {
      if (item.visit === stop.id && !selectedIds.has(item.id)) references.set(item.id, item)
    }
  }

  const last = pages.at(-1)
  const approvedPhotos = Array.from(references.values())
  const approved: Pane = {
    photos: approvedPhotos,
    index: Math.max(0, approvedPhotos.findIndex((item) => item.id === approvedId)),
    count: last?.next ? last.count - selection.filter((item) => item.visit === stop.id).length : references.size,
    choose: setApprovedId,
  }
  const selected: Pane = {
    photos: selection,
    index: Math.max(0, selection.findIndex((item) => item.id === selectedId)),
    count: selection.length,
    choose: setSelectedId,
  }
  const viewing = preview === 'selected' ? selected : preview === 'approved' ? approved : undefined
  const posted = viewing?.photos[viewing.index].published_at
  const page = pages.length + 1
  const nearEnd = !!(comparing || preview) && approved.index >= references.size - 4
  const loadPage = !last || (!!last.next && (!references.size || nearEnd))

  useEffect(() => {
    if (!loadPage || error) return
    const controller = new AbortController()
    const query = new URLSearchParams({ visit: stop.id, page: String(page) })
    api<PageResult<EvidencePhoto>>(`photos/?${query}`, { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) setPages((previous) => [...previous, result])
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(messageFor(failure))
    })
    return () => controller.abort()
  }, [stop.id, loadPage, page, error])

  const message = error ? (
    <p role="status" className="comparison-notice">
      Could not load {last ? 'more ' : ''}approved items.
      <button type="button" className="review-link" onClick={() => setError('')}>Retry</button>
    </p>
  ) : loadPage && <p role="status" className="comparison-notice">Loading approved items…</p>

  if (!references.size) return message || (
    <p className="comparison-notice">{last?.count ? 'All approved items here are selected.' : 'No approved items at this stop yet.'}</p>
  )
  const action = selection.length ? 'Compare photos' : 'View approved items'
  return (
    <>
      <button type="button" className="comparison-launch" aria-label={action} aria-haspopup="dialog" aria-describedby="comparison-count"
        onClick={() => {
          // Keep the trigger focusable if the window narrows while a dialog is open.
          onOpen()
          if (selection.length) setComparing(true)
          else setPreview('approved')
        }}>
        <span className="comparison-samples" aria-hidden="true">
          {approved.photos.slice(0, 3).map((photo) => (
            <span className="image-button" key={photo.id}><MediaThumbnail photo={photo} /></span>
          ))}
        </span>
        <span>
          <strong>{action}</strong>
          <small id="comparison-count">{approved.count} approved here</small>
        </span>
        <ArrowLeftRight size={17} aria-hidden="true" />
      </button>
      {comparing && createPortal(
        <ComparisonDialog stop={stop} selected={selected} approved={approved}
          onPreview={setPreview} onClose={() => setComparing(false)}>
          {message}
        </ComparisonDialog>, document.body,
      )}
      {viewing && createPortal(
        <PhotoDialog photo={viewing.photos[viewing.index]}
          position={`${preview === 'selected' ? 'Selected' : 'Approved'} · ${viewing.index + 1} of ${viewing.count}`}
          onClose={() => setPreview(undefined)}
          previous={viewing.index > 0 ? () => viewing.choose(viewing.photos[viewing.index - 1].id) : undefined}
          next={viewing.index + 1 < viewing.photos.length ? () => viewing.choose(viewing.photos[viewing.index + 1].id) : undefined}>
          {preview === 'approved' ? (
            <>
              <strong>{stop.place.name} · Stop {stop.position}</strong>
              {message}
            </>
          ) : posted && (
            <p>Posted {formatDate(posted)}</p>
          )}
        </PhotoDialog>, document.body,
      )}
    </>
  )
}
