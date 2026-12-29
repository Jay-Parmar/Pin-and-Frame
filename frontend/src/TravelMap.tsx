import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Crosshair, Minus, Plus, Route } from 'lucide-react'
import * as L from 'leaflet'
import type { Position } from 'geojson'
import { feature } from 'topojson-client'
import type { GeometryCollection, Topology } from 'topojson-specification'
import world from 'world-atlas/countries-110m.json'
import type { Coordinates } from './catalog'
import { memoryPin, NearbyPlaces } from './AtlasPins'
import type { MapPoint } from './AtlasPins'
import 'leaflet/dist/leaflet.css'
import './map.css'
import './atlas.css'

const StreetMap = lazy(() => import('./StreetMap'))
const atlas = world as unknown as Topology<{ countries: GeometryCollection<{ name: string }> }>
const countries = feature(atlas, atlas.objects.countries)
const land = ['#e6eadb', '#f4f0de', '#e9eddd', '#f7f2e3', '#eae8d5']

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

export interface TravelMapProps {
  points: MapPoint[]
  stops?: readonly { place: Coordinates }[]
  selected?: string | null
  highlighted?: string | null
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
function fit(map: L.Map, points: MapPoint[], maxZoom = 10) {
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
    paddingTopLeft: [47, 94], paddingBottomRight: [88, 87], maxZoom, animate: false,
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
    const existing = groups.find(g => Math.abs(g.x - x) < 73 && Math.abs(g.y - y) < 72)
    if (existing) existing.pins.push(p)
    else groups.push({ pins: [p], anchor, x, y })
  }
  return groups
}

// Reserve space for both the pins and earlier labels, starting with the selected place.
function labelledGroups(groups: Group[], size: L.Point, selected?: string | null) {
  const labelled = new Set<Group>()
  for (const group of groups) {
    const { pins, x, y } = group
    const active = pins[0].id === selected
    if (!active && (pins.length > 1 || x < 70 || x > size.x - 70 || y > size.y - 90)) continue
    if (groups.some(other => other !== group && Math.abs(other.x - x) < 110
        && other.y > y && other.y - y < 94)) continue
    if (Array.from(labelled).some(other => Math.abs(other.x - x) < 136 && Math.abs(other.y - y) < 27)) continue
    labelled.add(group)
  }
  return labelled
}

// Keep the graticule tied to geographic coordinates as the map is panned and zoomed.
function drawGrid(map: L.Map) {
  const width = map.getPixelWorldBounds().getSize().x
  const target = 110 * 360 / width
  const step = [.005, .01, .025, .05, .1, .25, .5, 1, 2, 5, 10, 15, 30, 45, 90].find(n => n >= target) ?? 90
  const bounds = map.getBounds().pad(.4)
  const north = Math.min(bounds.getNorth(), 85)
  const south = Math.max(bounds.getSouth(), -85)
  const west = bounds.getWest()
  const east = bounds.getEast()
  const lines: L.LatLngTuple[][] = []
  for (let lon = Math.ceil(west / step) * step; lon <= east; lon += step) {
    lines.push([[south, lon], [north, lon]])
  }
  for (let lat = Math.ceil(south / step) * step; lat <= north; lat += step) {
    lines.push([[lat, west], [lat, east]])
  }
  return lines
}

// Place names on a wide strip of land in the largest polygon. A bounding box
// across all islands and overseas territories can put a label in the ocean.
function countryLabel(polygons: Position[][][]) {
  const area = (ring: Position[]) => {
    let sum = 0
    for (let i = 1; i < ring.length; i++) {
      const [x, y] = ring[i - 1], [u, v] = ring[i]
      sum += x * v - y * u
    }
    return Math.abs(sum)
  }
  const largest = polygons.reduce((a, b) => area(a[0]) >= area(b[0]) ? a : b)
  const latitudes = largest[0].map(p => p[1])
  const south = Math.min(...latitudes), north = Math.max(...latitudes)
  let best = { point: L.latLng(0, 0), span: 0, score: 0 }
  for (const fraction of [.5, .4, .6, .3, .7]) {
    const lat = south + (north - south) * fraction
    const crossings: number[] = []
    for (const ring of largest) {
      for (let i = 1; i < ring.length; i++) {
        const [x, y] = ring[i - 1], [u, v] = ring[i]
        if ((y > lat) !== (v > lat)) crossings.push(x + (lat - y) * (u - x) / (v - y))
      }
    }
    crossings.sort((a, b) => a - b)
    for (let i = 1; i < crossings.length; i += 2) {
      const span = crossings[i] - crossings[i - 1]
      const score = span * (1 - Math.abs(fraction - .5))
      if (score > best.score) best = { point: L.latLng(lat, crossings[i] - span / 2), span, score }
    }
  }
  return best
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
      style: () => ({ fillColor: land[color++ % land.length], color: '#adbfae', weight: .85, fillOpacity: 1 }),
      onEachFeature: ({ geometry, properties }) => {
        if (offset || (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon')) return
        const { point, span } = countryLabel(geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates)
        if (span >= 2 && span <= 150) labels.push({ point, name: properties.name, span })
      },
    })
  }
  copies.set(0, draw(0).addTo(map))
  const grid = L.polyline([], { color: '#3b7266', weight: 1, opacity: .08, interactive: false }).addTo(map)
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
    grid.setLatLngs(drawGrid(map)).bringToFront()
    names.clearLayers()
    const placed: L.Point[] = []
    const size = map.getSize()
    for (const { point, name, span } of labels) {
      if (span * map.getPixelWorldBounds().getSize().x / 360 < name.length * 7 + 18) continue
      const pos = L.latLng(point.lat, point.lng + 360 * Math.round((map.getCenter().lng - point.lng) / 360))
      if (!bounds.contains(pos)) continue
      const at = map.latLngToContainerPoint(pos)
      if (at.x < 68 || at.x > size.x - 68 || at.y < 22 || at.y > size.y - 32) continue
      if (at.x < 195 && (at.y < 68 || at.y > size.y - 72)) continue
      if (at.x > size.x - 125 && (at.y < 110 || at.y > size.y - 72)) continue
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

function LocalMap({ points, selected, stops, highlighted, onSelect }: TravelMapProps) {
  const canvas = useRef<HTMLDivElement>(null)
  const mapRef = useRef<L.Map | null>(null)
  const latest = useRef({ points, selected, onSelect })
  const renderPins = useRef<() => void>(() => {})
  const fitted = useRef(true)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const buttons = useRef(new Map<string, HTMLButtonElement>())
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
    L.control.scale({ imperial: false, position: 'bottomright', maxWidth: 74 }).addTo(map)
    const markers = new Map<string, { marker: L.Marker; button: HTMLButtonElement }>()
    const manual = () => { fitted.current = false }
    map.on('dragstart zoomstart', manual)
    function paint() {
      const { points, selected } = latest.current
      const groups = groupPins(map, points, selected)
      const labelled = labelledGroups(groups, map.getSize(), selected)
      const active = new Set<string>()
      buttons.current.clear()
      labels(groups)
      for (const group of groups) {
        const first = group.pins[0]
        const count = group.pins.length
        const key = group.pins.map(p => p.id).join(':') + group.pins.slice(0, 3).map(p => p.cover).join(':')
        active.add(key)
        let entry = markers.get(key)
        if (!entry) {
          const button = memoryPin(group.pins)
          const icon = L.divIcon({ className: 'atlas-anchor', iconSize: [46, 46], html: button })
          const marker = L.marker(group.anchor, { icon, keyboard: false, interactive: false }).addTo(map)
          L.DomEvent.disableClickPropagation(button)
          entry = { marker, button }
          markers.set(key, entry)
        } else entry.marker.setLatLng(group.anchor)
        const { button } = entry
        for (const pin of group.pins) buttons.current.set(pin.id, button)
        button.classList.toggle('pin-labelled', labelled.has(group))
        button.setAttribute('aria-pressed', String(first.id === selected))
        button.querySelector('small')!.textContent = first.id === selected ? first.name : button.title
        button.onclick = () => {
          if (count === 1) {
            latest.current.onSelect?.(first.id)
            return
          }
          trigger.current = button
          setOpen(group)
        }
      }
      for (const [key, { marker }] of markers) {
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
      buttons.current.clear()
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
    const path = L.layerGroup([
      L.polyline(positions, { color: '#fffdf5', weight: 5, opacity: .78, interactive: false }),
      L.polyline(positions, { color: '#ad452d', weight: 2.5, dashArray: '5 6', interactive: false }),
    ]).addTo(map)
    return () => { path.remove() }
  }, [stops, route])

  useEffect(() => {
    if (!open) return
    const button = trigger.current
    button?.setAttribute('aria-expanded', 'true')
    return () => button?.setAttribute('aria-expanded', 'false')
  }, [open])
  useEffect(() => {
    if (!highlighted) return
    const button = buttons.current.get(highlighted)
    button?.classList.add('pin-preview')
    return () => { button?.classList.remove('pin-preview') }
  }, [highlighted, points, selected])

  function dismiss(restore = true) {
    setOpen(null)
    const target = restore && trigger.current?.isConnected ? trigger.current : canvas.current
    target?.focus({ preventScroll: true })
  }
  const canZoom = open && open.pins.some(p => p.latitude !== open.pins[0].latitude || p.longitude !== open.pins[0].longitude)
    && mapRef.current && mapRef.current.getZoom() < mapRef.current.getMaxZoom()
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
      {open && <NearbyPlaces key={open.pins[0].id} pins={open.pins} selected={selected} onDismiss={dismiss}
        onZoom={canZoom ? () => { fit(mapRef.current!, open.pins, 15); dismiss(false) } : undefined}
        onSelect={id => { dismiss(false); onSelect?.(id) }} />}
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
