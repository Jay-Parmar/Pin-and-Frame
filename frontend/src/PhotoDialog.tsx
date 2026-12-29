import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { photoDate } from './catalog'
import type { Photo } from './catalog'

interface PhotoDialogProps {
  photo: Omit<Photo, 'state'>
  onClose: () => void
  previous?: () => void
  next?: () => void
  position?: string
  editing?: boolean
  children?: React.ReactNode
}

export function PhotoDialog({ photo, onClose, previous, next, position, editing, children }: PhotoDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const swipe = useRef<{ x: number; y: number } | null>(null)
  const [missing, setMissing] = useState('')

  useLayoutEffect(() => {
    const player = video.current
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
        <div className="section-heading viewer-toolbar">
          <div className="photo-dialog-meta">
            {position && <p className="photo-position" role="status">{position}</p>}
            <p className="muted">{photoDate(photo)}</p>
          </div>
          <div className="actions">
            {(previous || next) && (
              <>
                <button className="icon-button" aria-label={photo.video_url ? 'Previous item' : 'Previous photo'} onClick={previous} disabled={!previous}><ChevronLeft /></button>
                <button className="icon-button" aria-label={photo.video_url ? 'Next item' : 'Next photo'} onClick={next} disabled={!next}><ChevronRight /></button>
              </>
            )}
            <button ref={closeButton} className="icon-button" aria-label="Close" onClick={onClose}><X /></button>
          </div>
        </div>
        {missing === photo.id ? (
          <p className="photo-missing" role="alert">
            {photo.video_url ? 'This video is unavailable or cannot play in this browser.' : 'This photo copy is unavailable.'}
            <button className="button" onClick={() => setMissing('')}>Retry</button>
          </p>
        ) : photo.video_url ? (
          <video key={photo.id} ref={video} controls playsInline preload="metadata" disableRemotePlayback
            poster={photo.display_url} src={photo.video_url} aria-label={photo.caption || 'Travel video'}
            style={{ aspectRatio: `${photo.width} / ${photo.height}` }}
            onError={() => setMissing(photo.id)} />
        ) : (
          <img key={photo.id} src={photo.display_url} alt={photo.caption || 'Travel photo'}
            onError={() => setMissing(photo.id)}
            onTouchStart={({ touches }) => {
              swipe.current = touches.length === 1 ? { x: touches[0].clientX, y: touches[0].clientY } : null
            }}
            onTouchEnd={({ changedTouches }) => {
              const start = swipe.current
              swipe.current = null
              if (!start) return
              const dx = changedTouches[0].clientX - start.x
              const dy = changedTouches[0].clientY - start.y
              if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 2) {
                if (dx > 0) previous?.()
                else next?.()
              }
            }}
          />
        )}
        {!editing && photo.caption && <p className="photo-caption">{photo.caption}</p>}
        {children}
      </div>
    </dialog>
  )
}
