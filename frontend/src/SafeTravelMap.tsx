import { Component, lazy, Suspense, useEffect, useId, useState } from 'react'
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
  const description = useId()

  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key !== preferenceKey && event.key !== null) return
      temporaryPreference = undefined
      setEnabled(mapEnabled())
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])

  function toggle(visible: boolean) {
    setEnabled(visible)
    try {
      localStorage.setItem(preferenceKey, String(visible))
      temporaryPreference = undefined
    } catch {
      temporaryPreference = visible
    }
  }

  return (
    <>
      <div className="map-preference">
        <label className="check">
          <input type="checkbox" aria-describedby={description} checked={enabled} onChange={(event) => toggle(event.target.checked)} />
          Show map
        </label>
        <p id={description} className="muted">
          The map loads external tiles for the area you view.
          {temporaryPreference !== undefined && ' Browser storage is unavailable. This choice lasts until reload.'}
        </p>
      </div>
      {enabled && <MapBoundary {...props} />}
    </>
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
