import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { messageFor } from './api'
import { photoDate } from './catalog'
import type { Photo } from './catalog'

interface PhotoDialogProps {
  photo: Photo
  onClose: () => void
  onSaveCaption?: (caption: string, signal: AbortSignal) => Promise<void>
  position?: { current: number; total: number }
  previous?: () => void
  next?: () => void
  loading?: boolean
  navigationError?: string
}

const captionLimit = 2_200

export function PhotoDialog({
  photo, onClose, onSaveCaption, position, previous, next, loading, navigationError,
}: PhotoDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const editButton = useRef<HTMLButtonElement>(null)
  const captionInput = useRef<HTMLTextAreaElement>(null)
  const restoreEditFocus = useRef(false)
  const saveRequest = useRef<AbortController | null>(null)
  const [draft, setDraft] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [savedPhoto, setSavedPhoto] = useState<string | null>(null)
  const editing = draft !== null
  const captionLength = Array.from(draft?.trim() ?? '').length
  const tooLong = captionLength > captionLimit
  const navigationLocked = Boolean(loading || editing)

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

  useEffect(() => () => saveRequest.current?.abort(), [])

  useEffect(() => {
    if (editing) captionInput.current?.focus()
    else if (restoreEditFocus.current) {
      restoreEditFocus.current = false
      editButton.current?.focus()
    }
  }, [editing])

  function closeEditor() {
    restoreEditFocus.current = true
    setDraft(null)
    setSaveError('')
  }

  async function saveCaption(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!onSaveCaption || draft === null || tooLong || saveRequest.current) return
    const controller = new AbortController()
    saveRequest.current = controller
    setSaving(true)
    setSaveError('')
    try {
      await onSaveCaption(draft, controller.signal)
      if (controller.signal.aborted) return
      setSavedPhoto(photo.id)
      closeEditor()
    } catch (error) {
      if (!controller.signal.aborted) setSaveError(`Could not save caption. ${messageFor(error)}`)
    } finally {
      if (!controller.signal.aborted) {
        saveRequest.current = null
        setSaving(false)
      }
    }
  }

  return (
    <dialog
      ref={dialog}
      className="photo-dialog"
      aria-label="Photo preview"
      onCancel={(event) => {
        event.preventDefault()
        if (saving) return
        if (editing) closeEditor()
        else onClose()
      }}
      onClick={(event) => {
        if (!editing && event.target === event.currentTarget) onClose()
      }}
      onKeyDown={(event) => {
        if (editing || (!previous && !next) || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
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
          <button className="button" onClick={editing ? undefined : onClose} aria-disabled={editing} autoFocus>Close</button>
        </div>
        <img src={photo.display_url} alt={photo.caption || 'Travel photo'} />
        {editing ? (
          <form className="caption-editor form-stack" onSubmit={saveCaption}>
            <label>Caption
              <textarea
                ref={captionInput}
                value={draft}
                readOnly={saving}
                onChange={(event) => {
                  setDraft(event.target.value)
                  setSaveError('')
                }}
                aria-describedby="caption-limit"
                aria-invalid={tooLong}
                rows={3}
              />
            </label>
            <p className={tooLong ? 'error' : 'muted'} id="caption-limit">{captionLength.toLocaleString()} / {captionLimit.toLocaleString()} characters</p>
            {saveError && <p className="error" role="alert">{saveError}</p>}
            <div className="actions">
              <button className="button primary" aria-disabled={saving || tooLong}>{saving ? 'Saving…' : 'Save caption'}</button>
              <button type="button" className="button" onClick={saving ? undefined : closeEditor} aria-disabled={saving}>Cancel</button>
            </div>
          </form>
        ) : (
          <>
            {photo.caption && <p className="photo-caption">{photo.caption}</p>}
            {onSaveCaption && (
              <div className="actions">
                <button ref={editButton} className="button" disabled={loading} onClick={() => {
                  setSavedPhoto(null)
                  setDraft(photo.caption)
                }}>{photo.caption ? 'Edit caption' : 'Add caption'}</button>
                {savedPhoto === photo.id && <span className="muted" role="status">Caption saved.</span>}
              </div>
            )}
          </>
        )}
        {loading && <p className="muted" role="status">Loading photos…</p>}
        {navigationError && <p className="error" role="alert">{navigationError}</p>}
        {(previous || next) && (
          <div className="section-heading">
            <button className="button" onClick={navigationLocked ? undefined : previous} aria-disabled={navigationLocked || !previous}>Previous photo</button>
            <button className="button" onClick={navigationLocked ? undefined : next} aria-disabled={navigationLocked || !next}>Next photo</button>
          </div>
        )}
      </div>
    </dialog>
  )
}
