import { useEffect, useRef } from 'react'
import { photoDate } from './catalog'
import type { Photo } from './catalog'

interface PhotoDialogProps {
  photo: Photo
  onClose: () => void
  position?: { current: number; total: number }
  previous?: () => void
  next?: () => void
  loading?: boolean
  navigationError?: string
}

export function PhotoDialog({ photo, onClose, position, previous, next, loading, navigationError }: PhotoDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const element = dialog.current
    if (!element) return
    const trigger = document.activeElement
    element.showModal()
    return () => {
      element.close()
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus()
    }
  }, [])

  return (
    <dialog
      ref={dialog}
      className="photo-dialog"
      aria-label="Photo preview"
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose() }}
      onKeyDown={(event) => {
        if ((!previous && !next) || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
        event.preventDefault()
        if (loading) return
        if (event.key === 'ArrowLeft') previous?.()
        else next?.()
      }}
    >
      <div className="dialog-content">
        <div className="section-heading">
          <div className="photo-dialog-meta">
            {position && <p className="photo-position" role="status">{position.current} of {position.total}</p>}
            <p className="muted">{photoDate(photo)}</p>
          </div>
          <button className="button" onClick={onClose} autoFocus>Close</button>
        </div>
        <img src={photo.display_url} alt={photo.caption || 'Travel photo'} />
        {photo.caption && <p className="photo-caption">{photo.caption}</p>}
        {loading && <p className="muted" role="status">Loading photos…</p>}
        {navigationError && <p className="error" role="alert">{navigationError}</p>}
        {(previous || next) && (
          <div className="section-heading">
            <button className="button" onClick={loading ? undefined : previous} aria-disabled={loading || !previous}>Previous photo</button>
            <button className="button" onClick={loading ? undefined : next} aria-disabled={loading || !next}>Next photo</button>
          </div>
        )}
      </div>
    </dialog>
  )
}
