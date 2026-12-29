import { Component, lazy, Suspense, useEffect, useId, useRef, useState } from 'react'
import { Layers, Maximize, Minimize } from 'lucide-react'
import type { TravelMapProps } from './TravelMap'

const TravelMap = lazy(() => import('./TravelMap'))
const preferenceKey = 'pinframe:show-map'
let temporaryPreference: boolean | undefined

function mapEnabled() {
  if (temporaryPreference !== undefined) return temporaryPreference
  try {
    return localStorage.getItem(preferenceKey) !== 'false'
  } catch {
    return true
  }
}

export function SafeTravelMap(props: TravelMapProps) {
  const [enabled, setEnabled] = useState(mapEnabled)
  const [detailed, setDetailed] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const frame = useRef<HTMLDivElement>(null)
  const description = useId()

  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key !== preferenceKey && event.key !== null) return
      temporaryPreference = undefined
      setEnabled(mapEnabled())
    }
    window.addEventListener('storage', sync)
    const resize = () => setExpanded(document.fullscreenElement === frame.current)
    document.addEventListener('fullscreenchange', resize)
    return () => {
      window.removeEventListener('storage', sync)
      document.removeEventListener('fullscreenchange', resize)
    }
  }, [])

  function toggle(visible: boolean) {
    setEnabled(visible)
    setDetailed(false)
    try {
      localStorage.setItem(preferenceKey, String(visible))
      temporaryPreference = undefined
    } catch {
      temporaryPreference = visible
    }
  }

  return (
    <div className={props.onPick ? 'safe-map choosing-map' : 'safe-map'}>
      {enabled && (
        <div className="map-stage" ref={frame}>
          <MapBoundary {...props} key={String(detailed)} detailed={detailed} onSelect={id => {
            if (document.fullscreenElement === frame.current) void document.exitFullscreen()
            props.onSelect?.(id)
          }} />
          {!props.onPick && (
            <div className="map-modes">
              <button type="button" className="button" onClick={() => setDetailed(!detailed)}
                title={detailed ? 'Use the offline map' : 'Street detail loads external map tiles'}>
                <Layers size={16} aria-hidden="true" />{detailed ? 'Offline map' : 'Street detail'}
              </button>
              {document.fullscreenEnabled && (
                <button type="button" className="icon-button" aria-label={expanded ? 'Exit full screen' : 'Expand map'}
                  onClick={() => void (expanded ? document.exitFullscreen() : frame.current?.requestFullscreen())?.catch(() => {})}>
                  {expanded ? <Minimize size={16}/> : <Maximize size={16}/>}
                </button>
              )}
            </div>
          )}
        </div>
      )}
      <div className="map-preference">
        <label className="check">
          <input type="checkbox" aria-describedby={description} checked={enabled} onChange={(event) => toggle(event.target.checked)} />
          Show map
        </label>
        <p id={description} className="muted">
          {props.onPick ? 'The map loads external tiles for the area you view.'
            : enabled ? 'Street detail uses external tiles.' : 'Browse your places in the list.'}
          {temporaryPreference !== undefined && ' Browser storage is unavailable. This choice lasts until reload.'}
        </p>
      </div>
    </div>
  )
}

// A failed map chunk must leave the place list and the stop editor usable.
class MapBoundary extends Component<TravelMapProps> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (this.state.failed) {
      return (
        <p role="status" className="map-fallback">
          Map unavailable. {this.props.onPick ? 'Enter coordinates below.' : 'Browse places in the list.'}
        </p>
      )
    }
    return (
      <Suspense fallback={<p className="map-frame map-loading muted" role="status">Opening map…</p>}>
        <TravelMap {...this.props} />
      </Suspense>
    )
  }
}
