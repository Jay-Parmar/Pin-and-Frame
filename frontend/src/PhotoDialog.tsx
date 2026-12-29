import { ChevronLeft, ChevronRight, ImageOff, Maximize2, Minimize2, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { formatDate, photoDate } from './catalog'
import type { Photo } from './catalog'
import './library.css'

type Preview = Omit<Photo, 'state'> & { visited_on?: string }

export function mediaDate(photo: Preview) {
  if (!photo.captured_on && !photo.captured_at && photo.visited_on) {
    return 'Visited ' + formatDate(photo.visited_on)
  }
  return photoDate(photo)
}

interface PhotoDialogProps {
  photo: Preview
  onClose: () => void
  previous?: () => void
  next?: () => void
  position?: string
  editing?: boolean
  error?: string
  children?: React.ReactNode
}

export function PhotoDialog({ photo, onClose, previous, next, position, editing, error, children }: PhotoDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const swipe = useRef<{ x: number; y: number } | null>(null)
  const [missing, setMissing] = useState('')
  const [expanded, setExpanded] = useState(false)
  const hasDetails = Boolean(children || photo.caption)

  useLayoutEffect(() => {
    const player = video.current
    swipe.current = null
    if (dialog.current) dialog.current.scrollTop = 0
    return () => player?.pause()
  }, [photo.id, missing])

  useEffect(() => {
    const element = dialog.current
    if (!element) return
    const trigger = document.activeElement
    element.showModal()
    closeButton.current?.focus()
    return () => {
      element.close()
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus()
    }
  }, [])

  useEffect(() => {
    // Page changes and saves can remove the currently focused control.
    if (dialog.current?.open && document.activeElement === document.body) {
      closeButton.current?.focus({ preventScroll: true })
    }
  })

  return (
    <dialog
      ref={dialog}
      className="photo-dialog"
      data-expanded={expanded}
      data-editing={Boolean(editing)}
      aria-label={photo.video_url ? 'Video preview' : 'Photo preview'}
      onCancel={(event) => { event.preventDefault(); onClose() }}
      onClick={(event) => { if (!editing && event.target === event.currentTarget) onClose() }}
      onKeyDown={(event) => {
        // Leave seeking, volume and fullscreen shortcuts to the native player.
        if (event.target instanceof HTMLVideoElement || document.fullscreenElement) return
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
          event.preventDefault()
          onClose()
          return
        }
        if (event.target instanceof HTMLTextAreaElement || event.altKey || event.ctrlKey || event.metaKey) return
        if (event.key === 'ArrowLeft' && previous) { event.preventDefault(); previous() }
        if (event.key === 'ArrowRight' && next) { event.preventDefault(); next() }
      }}
    >
      <div className="dialog-content">
        <div className="viewer-toolbar">
          <div className="photo-dialog-meta">
            {position && <p className="photo-position" role="status">{position}</p>}
            <p className="viewer-date">{mediaDate(photo)}</p>
          </div>
          <div className="viewer-controls">
            {(previous || next) && (
              <>
                <button className="icon-button" aria-label={photo.video_url ? 'Previous item' : 'Previous photo'} aria-keyshortcuts="ArrowLeft" onClick={previous} disabled={!previous}><ChevronLeft size={21} /></button>
                <button className="icon-button" aria-label={photo.video_url ? 'Next item' : 'Next photo'} aria-keyshortcuts="ArrowRight" onClick={next} disabled={!next}><ChevronRight size={21} /></button>
              </>
            )}
            {!editing && (
              <button className="icon-button" aria-label={expanded ? 'Restore preview' : 'Expand preview'}
                title={expanded ? 'Restore preview' : 'Expand preview'} onClick={() => setExpanded(!expanded)}>
                {expanded ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
              </button>
            )}
            <button ref={closeButton} className="icon-button viewer-close" aria-label="Close" aria-keyshortcuts="Escape" onClick={onClose}><X size={20} /></button>
          </div>
        </div>
        <div className="viewer-stage">
          {missing === photo.id ? (
            <p className="photo-missing" role="alert">
              <ImageOff size={32} aria-hidden="true" />
              {photo.video_url ? 'This video is unavailable or cannot play in this browser.' : 'This photo copy is unavailable.'}
              <button className="button" onClick={() => setMissing('')}>Retry</button>
            </p>
          ) : photo.video_url ? (
            <video key={photo.id} ref={video} controls playsInline preload="metadata" disableRemotePlayback
              poster={photo.display_url} src={photo.video_url} aria-label={photo.caption || 'Travel video'}
              onError={() => setMissing(photo.id)} />
          ) : (
            <img key={photo.id} src={photo.display_url} alt={photo.caption || 'Travel photo'}
              onError={() => setMissing(photo.id)}
              onTouchStart={({ touches }) => {
                swipe.current = touches.length === 1 ? { x: touches[0].clientX, y: touches[0].clientY } : null
              }}
              onTouchCancel={() => { swipe.current = null }}
              onTouchEnd={({ changedTouches }) => {
                const start = swipe.current
                swipe.current = null
                if (!start || !changedTouches.length) return
                const dx = changedTouches[0].clientX - start.x
                const dy = changedTouches[0].clientY - start.y
                if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 2) {
                  if (dx > 0) previous?.()
                  else next?.()
                }
              }}
            />
          )}
        </div>
        {error && expanded && <p className="viewer-alert" role="alert">{error}</p>}
        {hasDetails && !expanded && (
          <div className="viewer-notes">
            {children}
            {error && <p className="error" role="alert">{error}</p>}
            {!editing && photo.caption && <p className="photo-caption">{photo.caption}</p>}
          </div>
        )}
      </div>
    </dialog>
  )
}
