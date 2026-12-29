import { ImageOff, Minus, Plus, RotateCcw, ScanSearch, StepBack, StepForward, Video } from 'lucide-react'
import { useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent, Ref } from 'react'
import type { Photo } from './catalog'

export type InspectionKeys = (event: KeyboardEvent<HTMLDialogElement>) => boolean

interface StageProps {
  ref: Ref<InspectionKeys>
  photo: Omit<Photo, 'state'>
  previous?: () => void
  next?: () => void
}

interface Point { x: number; y: number }
interface View extends Point { scale: number }

const center = { x: 0, y: 0 }
const fit = { ...center, scale: 1 }
const maxZoom = 6

function midpoint(a: Point, b: Point) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

function distance(a: Point, b: Point) {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function frameTime(seconds: number) {
  const tenths = Math.round(seconds * 10)
  return Math.floor(tenths / 600) + ':' + ((tenths % 600) / 10).toFixed(1).padStart(4, '0')
}

export function InspectionStage({ ref, photo, previous, next }: StageProps) {
  const viewport = useRef<HTMLDivElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const pointers = useRef(new Map<number, Point>())
  const swipe = useRef<Point | null>(null)
  const [missing, setMissing] = useState(false)
  const [view, setView] = useState<View>(fit)
  const [inspecting, setInspecting] = useState(false)
  const [time, setTime] = useState(0)
  const [aspect, setAspect] = useState(photo.width / photo.height)
  const instructions = useId()
  const nativePlayer = Boolean(photo.video_url && !inspecting)
  const zoomed = view.scale > 1

  // Anchor the same detail under the cursor or fingers. Only pan where the
  // actual fitted picture extends beyond the viewport, excluding letterboxes.
  function adjust(delta = 0, from = center, to = from, factor = 1) {
    const frame = viewport.current
    if (!frame) return
    const { clientWidth: width, clientHeight: height } = frame
    if (!width || !height) return
    setView(current => {
      const scale = Math.min(maxZoom, Math.max(1, current.scale * factor + delta))
      if (scale === 1) return fit
      const clamp = (n: number, overflow: number) => Math.sign(n) * Math.min(Math.abs(n), Math.max(0, overflow / 2))
      const ratio = scale / current.scale
      return {
        scale,
        x: clamp(to.x + (current.x - from.x) * ratio, Math.min(width, height * aspect) * scale - width),
        y: clamp(to.y + (current.y - from.y) * ratio, Math.min(height, width / aspect) * scale - height),
      }
    })
  }

  useLayoutEffect(() => {
    const player = video.current
    return () => player?.pause()
  }, [missing])

  useEffect(() => {
    const frame = viewport.current
    if (!frame) return
    const observer = new ResizeObserver(() => adjust())
    observer.observe(frame)
    function wheel(event: WheelEvent) {
      if (event.ctrlKey || event.metaKey || !event.deltaY) return
      if (!zoomed && (event.deltaY > 0 || frame?.closest('dialog')?.scrollTop)) return
      event.preventDefault()
      const point = relativePoint(event)
      const amount = event.deltaMode === 0 ? event.deltaY : Math.sign(event.deltaY) * 100
      adjust(0, point, point, Math.exp(-Math.max(-200, Math.min(200, amount)) / 260))
    }
    if (!nativePlayer) frame.addEventListener('wheel', wheel, { passive: false })
    return () => {
      observer.disconnect()
      frame.removeEventListener('wheel', wheel)
    }
  }, [aspect, missing, nativePlayer, zoomed])

  function relativePoint(event: { clientX: number; clientY: number }) {
    const box = viewport.current!.getBoundingClientRect()
    return { x: event.clientX - box.left - box.width / 2, y: event.clientY - box.top - box.height / 2 }
  }

  function startInspecting(delta = 1) {
    const player = video.current
    if (!player) return
    player.pause()
    // Seeking to the start also replaces an unplayed video's poster with its first frame.
    if (player.currentTime === 0) player.currentTime = 0
    setTime(player.currentTime)
    setInspecting(true)
    adjust(delta)
  }

  function reset() {
    pointers.current.clear()
    swipe.current = null
    setView(fit)
    setInspecting(false)
  }

  function step(seconds: number) {
    const player = video.current
    if (!player || !Number.isFinite(player.duration)) return
    player.currentTime = Math.max(0, Math.min(player.duration, player.currentTime + seconds))
    setTime(player.currentTime)
  }

  useImperativeHandle(ref, () => event => {
    if (missing) return false
    const key = event.key
    if (key === '+' || key === '=') {
      if (nativePlayer) startInspecting(.5)
      else adjust(.5)
    } else if (key === '-' && !nativePlayer) adjust(-.5)
    else if (key === '0' && !nativePlayer) reset()
    else if (inspecting && (key === ',' || key === '.')) step(key === ',' ? -.1 : .1)
    else if (zoomed && event.shiftKey && key.startsWith('Arrow')) {
      adjust(0, center, {
        x: key === 'ArrowLeft' ? 64 : key === 'ArrowRight' ? -64 : 0,
        y: key === 'ArrowUp' ? 64 : key === 'ArrowDown' ? -64 : 0,
      })
    } else return false
    event.preventDefault()
    return true
  })

  function start(event: PointerEvent<HTMLDivElement>) {
    if (nativePlayer || event.button !== 0) return
    const point = relativePoint(event)
    event.currentTarget.setPointerCapture(event.pointerId)
    pointers.current.set(event.pointerId, point)
    swipe.current = !zoomed && !inspecting && pointers.current.size === 1 && event.pointerType === 'touch' ? point : null
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const contacts = pointers.current
    const before = contacts.get(event.pointerId)
    if (!before) return
    const after = relativePoint(event)
    contacts.set(event.pointerId, after)
    if (contacts.size === 2) {
      const other = Array.from(contacts.values()).find(point => point !== after)!
      adjust(0, midpoint(before, other), midpoint(after, other), distance(after, other) / Math.max(1, distance(before, other)))
    } else if (contacts.size === 1 && zoomed) {
      adjust(0, before, after)
    }
  }

  function end(event: PointerEvent<HTMLDivElement>) {
    const origin = swipe.current
    pointers.current.delete(event.pointerId)
    swipe.current = null
    if (!origin || event.type !== 'pointerup' || zoomed) return
    const point = relativePoint(event)
    const dx = point.x - origin.x
    if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(point.y - origin.y) * 2) {
      if (dx > 0) previous?.()
      else next?.()
    }
  }

  if (missing) return (
    <div className="viewer-stage">
      <p className="photo-missing" role="alert">
        <ImageOff size={32} aria-hidden="true" />
        {photo.video_url ? 'This video is unavailable or cannot play in this browser.' : 'This photo copy is unavailable.'}
        <button className="button" onClick={() => { reset(); setMissing(false) }}>Retry</button>
      </p>
    </div>
  )

  const style = zoomed ? { transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` } : undefined
  return (
    <div className="viewer-stage inspect-stage">
      <div className="inspect-viewport" ref={viewport} data-native={nativePlayer} data-zoomed={zoomed}
        onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
        onDoubleClick={event => {
          if (nativePlayer) return
          if (zoomed) setView(fit)
          else adjust(1, relativePoint(event))
        }}>
        {photo.video_url ? (
          <video ref={video} controls={nativePlayer} playsInline preload={nativePlayer ? 'metadata' : 'auto'}
            disableRemotePlayback poster={nativePlayer ? photo.display_url : undefined} src={photo.video_url}
            style={style} aria-label={photo.caption || 'Travel video'}
            onLoadedMetadata={({ currentTarget }) => {
              if (currentTarget.videoHeight) setAspect(currentTarget.videoWidth / currentTarget.videoHeight)
            }}
            onSeeked={({ currentTarget }) => { if (inspecting) setTime(currentTarget.currentTime) }}
            onPlay={() => { if (inspecting) reset() }}
            onError={() => setMissing(true)} />
        ) : (
          <img src={photo.display_url} alt={photo.caption || 'Travel photo'} style={style} draggable={false}
            onLoad={({ currentTarget }) => setAspect(currentTarget.naturalWidth / currentTarget.naturalHeight)}
            onError={() => setMissing(true)} />
        )}
      </div>
      <div className="inspect-tools" role="group" aria-label="Media inspection">
        <span className="inspect-tip" id={instructions}>
          {nativePlayer ? 'Pause and zoom in for a closer look' : zoomed ? 'Drag to pan or use Shift + arrow keys' : 'Double-click or pinch to zoom'}
        </span>
        {inspecting && (
          <div className="frame-steps">
            <button type="button" aria-label="Step back 0.1 seconds" aria-keyshortcuts="," title="Back 0.1 s (,)" onClick={() => step(-.1)}><StepBack size={17} /></button>
            <output aria-label="Frame time">{frameTime(time)}</output>
            <button type="button" aria-label="Step forward 0.1 seconds" aria-keyshortcuts="." title="Forward 0.1 s (.)" onClick={() => step(.1)}><StepForward size={17} /></button>
          </div>
        )}
        {!nativePlayer && (
          <div className="zoom-steps">
            <button type="button" aria-label="Zoom out" aria-keyshortcuts="-" title="Zoom out (−)" aria-disabled={!zoomed}
              onClick={() => { if (zoomed) adjust(-.5) }}><Minus size={18} /></button>
            <output aria-label="Zoom level">{Math.round(view.scale * 100)}%</output>
            <button type="button" aria-label="Zoom in" aria-keyshortcuts="Plus =" title="Zoom in (+)" aria-disabled={view.scale >= maxZoom}
              onClick={() => { if (view.scale < maxZoom) adjust(.5) }}><Plus size={18} /></button>
          </div>
        )}
        <button type="button" className="inspect-toggle" aria-describedby={instructions}
          aria-label={nativePlayer ? 'Inspect frame' : inspecting ? 'Return to video' : 'Reset zoom'}
          title={nativePlayer ? 'Inspect frame' : inspecting ? 'Return to video (0)' : 'Reset zoom (0)'}
          aria-keyshortcuts={nativePlayer ? undefined : '0'} aria-disabled={!photo.video_url && !zoomed}
          onClick={() => { if (nativePlayer) startInspecting(); else if (zoomed || inspecting) reset() }}>
          {nativePlayer ? <><ScanSearch size={17} />Inspect frame</> : inspecting ? <><Video size={17} /><span>Return to video</span></> : <><RotateCcw size={16} /><span>Reset</span></>}
        </button>
      </div>
    </div>
  )
}
