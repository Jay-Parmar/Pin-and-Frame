import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Crosshair, Minus, Plus, Route, X, ZoomIn } from 'lucide-react'
import * as L from 'leaflet'
import { feature } from 'topojson-client'
import type { GeometryCollection, Topology } from 'topojson-specification'
import world from 'world-atlas/countries-110m.json'
import type { Coordinates, Place } from './catalog'
import 'leaflet/dist/leaflet.css'
import './map.css'
import './atlas.css'

const StreetMap = lazy(() => import('./StreetMap'))
const atlas = world as unknown as Topology<{ countries: GeometryCollection<{ name: string }> }>
const countries = feature(atlas, atlas.objects.countries)
const land = ['#e6ead9', '#f1f0df', '#e9eddf', '#f3f1e7', '#e8e8d7']

// TopoJSON joins the two edges of the world. Keep each coast continuous
// when projecting to a flat map, including the land around the South Pole.
for (const { geometry } of countries.features) {
  if (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon') continue
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
  for (const polygon of polygons) {
    for (const ring of polygon) {
      for (let n = 1; n < ring.length; n++) {
        ring[n][0] += 360 * Math.round((ring[n - 1][0] - ring[n][0]) / 360)
      }
      const end = ring[ring.length - 1][0]
      if (Math.abs(end - ring[0][0]) > 180) ring.push([end, -85], [ring[0][0], -85], ring[0])
    }
  }
}

interface MapPoint extends Omit<Place, 'version'> {
  photo_count?: number
  cover?: string | null
}

export interface TravelMapProps {
  points: MapPoint[]
  stops?: readonly { place: Coordinates }[]
  selected?: string | null
  onSelect?: (id: string) => void
  onPick?: (coordinates: Coordinates) => void
  detailed?: boolean
}

interface Group {
  pins: MapPoint[]
  anchor: L.LatLng
  x: number
  y: number
}

function coordinate(p: Coordinates, center: number) {
  return L.latLng(Math.min(85, Math.max(-85, p.latitude)),
    p.longitude + 360 * Math.round((center - p.longitude) / 360))
}

// Use the shortest longitude interval, including trips over the date line.
function fit(map: L.Map, points: MapPoint[]) {
  if (!points.length) {
    map.setView([20, 5], 1, { animate: false })
    return
  }
  const sorted = points.map(p => p.longitude).sort((a, b) => a - b)
  let start = sorted[0], gap = start + 360 - sorted[sorted.length - 1]
  sorted.forEach((lng, i) => {
    if (i > 0 && lng - sorted[i - 1] > gap) {
      gap = lng - sorted[i - 1]
      start = lng
    }
  })
  let middle = start + (360 - gap) / 2
  if (middle > 180) middle -= 360
  map.fitBounds(L.latLngBounds(points.map(p => coordinate(p, middle))), {
    paddingTopLeft: [45, 87], paddingBottomRight: [81, 84], maxZoom: 10, animate: false,
  })
}

function groupPins(map: L.Map, points: MapPoint[], selected?: string | null) {
  const groups: Group[] = []
  const { x: width, y: height } = map.getSize()
  const center = map.getCenter().lng
  const ranked = [...points].sort((a, b) => Number(b.id === selected) - Number(a.id === selected)
    || (b.photo_count ?? 0) - (a.photo_count ?? 0))
  for (const p of ranked) {
    const anchor = coordinate(p, center)
    const { x, y } = map.latLngToContainerPoint(anchor)
    if (x < -32 || x > width + 32 || y < -32 || y > height + 32) continue
    const existing = groups.find(g => Math.abs(g.x - x) < 62 && Math.abs(g.y - y) < 63)
    if (existing) existing.pins.push(p)
    else groups.push({ pins: [p], anchor, x, y })
  }
  return groups
}

function drawCountries(map: L.Map) {
  const labels: { point: L.LatLng; name: string; span: number }[] = []
  const copies = new Map<number, L.GeoJSON>()
  const names = L.layerGroup().addTo(map)
  function draw(offset: number) {
    let color = 0
    return L.geoJSON(countries, {
      coordsToLatLng: ([lng, lat]) => L.latLng(Math.max(-85, Math.min(85, lat)), lng + offset),
      interactive: false,
      style: () => ({ fillColor: land[color++ % land.length], color: '#b6c8b6', weight: .9, fillOpacity: 1 }),
      onEachFeature: (f, layer) => {
        if (offset || !(layer instanceof L.Polygon)) return
        const box = layer.getBounds()
        const span = box.getEast() - box.getWest()
        if (span < 2 || span > 150) return
        labels.push({ point: box.getCenter(), name: f.properties.name, span })
      },
    })
  }
  copies.set(0, draw(0).addTo(map))
  labels.sort((a, b) => b.span - a.span)
  return (groups: Group[]) => {
    const bounds = map.getBounds()
    for (const side of [-360, 360]) {
      const needed = side > 0 ? bounds.getEast() > 168 : bounds.getWest() < -168
      if (needed && !copies.has(side)) copies.set(side, draw(side).addTo(map))
      if (!needed && copies.has(side)) {
        copies.get(side)?.remove()
        copies.delete(side)
      }
    }
    names.clearLayers()
    const placed: L.Point[] = []
    for (const { point, name, span } of labels) {
      if (span * map.getPixelWorldBounds().getSize().x / 360 < name.length * 7 + 18) continue
      const pos = L.latLng(point.lat, point.lng + 360 * Math.round((map.getCenter().lng - point.lng) / 360))
      if (!bounds.contains(pos)) continue
      const at = map.latLngToContainerPoint(pos)
      if (groups.some(g => Math.abs(g.x - at.x) < 80 && Math.abs(g.y - at.y) < 52)
        || placed.some(p => Math.abs(p.x - at.x) < 117 && Math.abs(p.y - at.y) < 28)) continue
      placed.push(at)
      const text = document.createElement('span')
      text.textContent = name
      const icon = L.divIcon({ className: 'atlas-country', iconSize: [130, 20], html: text })
      L.marker(pos, { icon, interactive: false, keyboard: false, zIndexOffset: -1000 }).addTo(names)
    }
  }
}

function LocalMap({ points, selected, stops, onSelect }: TravelMapProps) {
  const canvas = useRef<HTMLDivElement>(null)
  const mapRef = useRef<L.Map | null>(null)
  const latest = useRef({ points, selected, onSelect })
  const renderPins = useRef<() => void>(() => {})
  const fitted = useRef(true)
  const close = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState<Group | null>(null)
  const [route, setRoute] = useState(true)

  useEffect(() => {
    latest.current = { points, selected, onSelect }
  }, [points, selected, onSelect])

  useEffect(() => {
    const el = canvas.current!
    const map = L.map(el, {
      attributionControl: false, zoomControl: false, zoomSnap: .1, scrollWheelZoom: false,
      zoomAnimation: false, fadeAnimation: false, minZoom: 0, maxZoom: 15,
      maxBounds: [[-85, -360], [85, 360]], keyboard: true, preferCanvas: true,
    })
    mapRef.current = map
    fit(map, latest.current.points)
    const labels = drawCountries(map)
    const markers = new Map<string, L.Marker>()
    const manual = () => { fitted.current = false }
    map.on('dragstart zoomstart', manual)
    function paint() {
      const { points, selected } = latest.current
      const groups = groupPins(map, points, selected)
      const active = new Set<string>()
      labels(groups)
      for (const group of groups) {
        const first = group.pins[0]
        const count = group.pins.length
        const label = count === 1 && group.x > 70 && group.x < map.getSize().x - 70
          && group.y < map.getSize().y - 78 && !groups.some(other => other !== group
            && Math.abs(other.x - group.x) < 112 && other.y > group.y && other.y - group.y < 88)
        const key = group.pins.map(p => p.id).join(':') + (first.cover ?? '') + (label ? ':label' : '')
        active.add(key)
        if (markers.has(key)) {
          const marker = markers.get(key)!
          marker.setLatLng(group.anchor)
          marker.getElement()?.querySelector('button')?.setAttribute('aria-pressed', String(first.id === selected))
          continue
        }
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'memory-pin'
        button.title = count > 1 ? count + ' nearby places' : first.name
        button.setAttribute('aria-label', button.title)
        button.setAttribute('aria-pressed', String(first.id === selected))
        if (first.cover) {
          const image = document.createElement('img')
          image.alt = ''
          image.src = first.cover
          image.draggable = false
          image.onerror = () => image.remove()
          button.appendChild(image)
        }
        if (count > 1) {
          const badge = document.createElement('span')
          badge.textContent = String(count)
          button.appendChild(badge)
        } else if (label) {
          const name = document.createElement('small')
          name.textContent = first.name
          button.appendChild(name)
        }
        const icon = L.divIcon({ className: 'atlas-anchor', iconSize: [46, 46], html: button })
        const marker = L.marker(group.anchor, { icon, keyboard: false, interactive: false }).addTo(map)
        L.DomEvent.disableClickPropagation(button)
        button.onclick = () => {
          if (count > 1) setOpen(group)
          else latest.current.onSelect?.(first.id)
        }
        markers.set(key, marker)
      }
      for (const [key, marker] of markers) {
        if (!active.has(key)) { marker.remove(); markers.delete(key) }
      }
    }
    renderPins.current = paint
    const dismiss = () => setOpen(null)
    map.on('movestart click', dismiss)
    map.on('moveend', paint)
    const resize = new ResizeObserver(() => {
      map.invalidateSize({ animate: false })
      if (fitted.current && !latest.current.selected) {
        fit(map, latest.current.points)
        fitted.current = true
      }
      paint()
    })
    resize.observe(el)
    return () => {
      resize.disconnect()
      map.off('dragstart zoomstart', manual)
      map.off('movestart click', dismiss)
      map.off('moveend', paint)
      map.remove()
      mapRef.current = null
    }
  }, [])

  useEffect(() => {
    setOpen(null)
    if (mapRef.current) fit(mapRef.current, points)
    fitted.current = true
    renderPins.current()
  }, [points])

  useEffect(() => {
    const map = mapRef.current
    const pin = points.find(p => p.id === selected)
    if (pin && map) map.setView(coordinate(pin, map.getCenter().lng), Math.max(map.getZoom(), 8), { animate: false })
    renderPins.current()
  }, [selected, points])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !route || !stops?.length) return
    const positions: L.LatLng[] = []
    let center = map.getCenter().lng
    for (const { place } of stops) {
      const pt = coordinate(place, center)
      positions.push(pt)
      center = pt.lng
    }
    const path = L.polyline(positions, { color: '#ad452d', weight: 3, dashArray: '5 6', interactive: false }).addTo(map)
    return () => { path.remove() }
  }, [stops, route])

  useEffect(() => { if (open) close.current?.focus({ preventScroll: true }) }, [open])
  function dismiss() {
    setOpen(null)
    canvas.current?.focus({ preventScroll: true })
  }
  return (
    <div className="map-frame atlas-map local-map" role="region" aria-label="Travel map">
      <div className="map-canvas" ref={canvas} aria-label="Pan with the arrow keys, zoom with plus and minus" />
      <div className="map-view-controls">
        <button className="map-fit-control" type="button" onClick={() => { fit(mapRef.current!, points); fitted.current = true }}>
          <Crosshair size={16} aria-hidden="true" />Fit places
        </button>
        {stops && stops.length > 1 && (
          <button className="map-fit-control map-stop-order" type="button" aria-pressed={route} onClick={() => setRoute(!route)} title="Straight lines in visit order">
            <Route size={16} aria-hidden="true" />Stop order
          </button>
        )}
      </div>
      <div className="atlas-zoom">
        <button type="button" aria-label="Zoom in" onClick={() => mapRef.current?.zoomIn()}><Plus size={18}/></button>
        <button type="button" aria-label="Zoom out" onClick={() => mapRef.current?.zoomOut()}><Minus size={18}/></button>
      </div>
      <span className="atlas-credit">Natural Earth · Leaflet</span>
      {open && (
        <div className="map-nearby" role="region" aria-label="Nearby places" onKeyDown={e => { if (e.key === 'Escape') dismiss() }}>
          <div className="map-nearby-heading">
            <strong>{open.pins.length} nearby places</strong>
            <button type="button" ref={close} aria-label="Close nearby places" onClick={dismiss}><X size={16}/></button>
          </div>
          <button className="cluster-zoom" type="button" onClick={() => { fit(mapRef.current!, open.pins); dismiss() }}>
            <ZoomIn size={15}/> Zoom to group
          </button>
          <ul>{open.pins.map(pin => <li key={pin.id}>
            <button type="button" onClick={() => { dismiss(); onSelect?.(pin.id) }}>
              {pin.cover && <img src={pin.cover} alt="" loading="lazy" />}
              <span>{pin.name}</span><small>{pin.photo_count || ''}</small>
            </button>
          </li>)}</ul>
        </div>
      )}
    </div>
  )
}

export default function TravelMap(props: TravelMapProps) {
  if (props.onPick || props.detailed) {
    return <Suspense fallback={<p className="map-frame map-loading muted" role="status">Opening street map…</p>}>
      <StreetMap {...props} />
    </Suspense>
  }
  return <LocalMap {...props} />
}
