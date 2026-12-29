import { ArrowLeft, ArrowUpRight, CalendarDays, ChevronRight, Heart, Images, Inbox, Map as MapIcon, Pencil, Plus, Route, Search, X } from 'lucide-react'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArchiveCover, searchWords } from './ArchiveCover'
import { formatDate, tripDates } from './catalog'
import type { Pin, TimelineTrip, Trip, TripDetail, Visit } from './catalog'
import { pageNumber } from './navigation'
import type { ChangeQuery } from './navigation'
import { Gallery } from './Gallery'
import { SafeTravelMap } from './SafeTravelMap'
import { useApi, useList } from './useData'
import './archive.css'

const emptyPins: Pin[] = []
const emptyVisits: Visit[] = []

function scrollToGallery(element: HTMLElement | null) {
  if (!element) return
  const box = element.getBoundingClientRect()
  if (window.innerWidth <= 860 || box.top < 68 || box.top > window.innerHeight - 180) {
    element.scrollIntoView({ block: 'start' })
  }
}

function tripYears(trips: Trip[]) {
  const years = new Set<string>()
  for (const trip of trips) {
    const start = Number(trip.start_date.slice(0, 4))
    const end = Number(trip.end_date.slice(0, 4))
    for (let year = start; year <= end; year += 1) years.add(String(year).padStart(4, '0'))
  }
  return Array.from(years).sort().reverse()
}

interface TimelineProps {
  trips: TimelineTrip[]
  tripId: string | null
  visits: Visit[]
  visitId: string | null
  onTrip: (id: string | null) => void
  onVisit: (visit: Visit) => void
  onPhotos: () => void
  onHighlight: (id: string | null) => void
  pins: Pin[]
  loading: boolean
  error?: string
}

const compactDate = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' })

function timelineDate(trip: Trip) {
  if (trip.start_date.slice(0, 4) !== trip.end_date.slice(0, 4)) return tripDates(trip)
  return compactDate.formatRange(new Date(trip.start_date), new Date(trip.end_date))
}

function TripSummary({ trip }: { trip: TimelineTrip }) {
  return (
    <small className="trip-summary">
      <span><Route size={13} aria-hidden="true" />{trip.stop_count} {trip.stop_count === 1 ? 'stop' : 'stops'}</span>
      {trip.photo_count > 0 && <span>
        <Images size={13} aria-hidden="true" />{trip.photo_count.toLocaleString()} {trip.photo_count === 1 ? 'item' : 'items'}
      </span>}
    </small>
  )
}

const Timeline = memo(function Timeline({ trips, tripId, visits, visitId, pins, onTrip, onVisit, onPhotos, onHighlight, loading, error }: TimelineProps) {
  const [search, setSearch] = useState('')
  const query = searchWords(search)
  const matches = useMemo(() => query ? trips.filter(t => searchWords(t.title).includes(query)) : trips, [trips, query])
  const active = trips.find(t => t.id === tripId)
  const [returnTo, setReturnTo] = useState<string | null>(null)
  const back = useRef<HTMLButtonElement>(null)
  const selected = useRef<HTMLButtonElement>(null)
  const coverByPlace = useMemo(() => new Map(pins.map(p => [p.id, p.cover])), [pins])

  useEffect(() => {
    if (!returnTo) return
    if (tripId === returnTo) {
      back.current?.focus({ preventScroll: true })
    } else if (!tripId) {
      selected.current?.focus({ preventScroll: true })
      selected.current?.scrollIntoView({ block: 'nearest' })
      setReturnTo(null)
    }
  }, [returnTo, tripId])

  return (
    <aside className="timeline" aria-label="Trip timeline">
      <div className="timeline-top">
        {tripId ? (
          <div className="section-heading">
            <button ref={back} className="button quiet timeline-clear" onClick={() => { setReturnTo(tripId); onTrip(null) }}>
              <ArrowLeft size={16} aria-hidden="true" />All trips
            </button>
            <a href={'?view=trips&trip=' + encodeURIComponent(tripId)}><Pencil size={13} aria-hidden="true" />Edit trip</a>
          </div>
        ) : (
          <>
            <div className="section-heading">
              <h2>Trip timeline</h2>
              <span role="status">{query ? `${matches.length} of ${trips.length}` : trips.length}</span>
            </div>
            {(trips.length > 5 || search) && (
              <div className="place-search">
                <Search size={16} aria-hidden="true" />
                <input aria-label="Search trips" type="search" placeholder="Find a trip…" value={search} onChange={e => setSearch(e.target.value)} />
              </div>
            )}
          </>
        )}
      </div>
      {loading && <p role="status" className="muted">Loading trips…</p>}
      {error && <p role="alert" className="error">{error}</p>}
      {active ? (
        <div className="timeline-preview" key={active.id}>
          <div className="timeline-detail">
            <ArchiveCover src={active.cover} fallback={<Route className="timeline-mark" size={108} strokeWidth={1} aria-hidden="true" />} />
            <div className="timeline-caption">
              <h2>{active.title}</h2>
              <p>{tripDates(active)}</p>
              <TripSummary trip={active} />
            </div>
          </div>
          {active.photo_count > 0 && (
            <button type="button" className="timeline-media" onClick={onPhotos}>
              <Images size={16} aria-hidden="true" />View trip media<ArrowUpRight size={16} aria-hidden="true" />
            </button>
          )}
          <ol className="timeline-stops" aria-label="Trip stops">
            {!loading && !error && !visits.length && <li><a className="button" href={'?view=trips&trip=' + active.id}>Add a stop</a></li>}
            {visits.map(visit => (
              <li key={visit.id}>
                <button className="timeline-stop" aria-pressed={visitId === visit.id} onClick={() => onVisit(visit)}
                  onFocus={() => onHighlight(visit.place.id)} onBlur={() => onHighlight(null)}
                  onMouseEnter={() => onHighlight(visit.place.id)} onMouseLeave={() => onHighlight(null)}>
                  <span className="stop-number">{visit.position}</span>
                  <span className="timeline-trip-details"><strong>{visit.place.name}</strong><small>{formatDate(visit.visited_on)}</small></span>
                  {coverByPlace.get(visit.place.id) && <ArchiveCover src={coverByPlace.get(visit.place.id)} />}
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ol>
        </div>
      ) : (
        <ol className="timeline-trips">
          {!loading && !error && !matches.length && <li className="muted">{query ? 'No matching trips.' : 'No trips in this view.'}</li>}
          {matches.map((trip, i) => (
            <li key={trip.id}>
              {(i === 0 || matches[i - 1].start_date.slice(0, 4) !== trip.start_date.slice(0, 4)) && <h3>{trip.start_date.slice(0, 4)}</h3>}
              <button className="timeline-trip" ref={returnTo === trip.id ? selected : null}
                onClick={() => { setReturnTo(trip.id); onTrip(trip.id) }}>
                <span className="timeline-trip-icon">
                  <ArchiveCover src={trip.cover} fallback={<CalendarDays size={21} aria-hidden="true" />} />
                </span>
                <span className="timeline-trip-details">
                  <strong>{trip.title}</strong><small title={tripDates(trip)}>{timelineDate(trip)}</small>
                  <TripSummary trip={trip} />
                </span>
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ol>
      )}
    </aside>
  )
})

const PlaceDirectory = memo(function PlaceDirectory({ pins, selected, onSelect, onHighlight }: {
  pins: Pin[]
  selected: string | null
  onSelect: (id: string) => void
  onHighlight: (id: string | null) => void
}) {
  const [search, setSearch] = useState('')
  const query = searchWords(search)
  const visible = useMemo(() => query ? pins.filter((pin) => searchWords(pin.name).includes(query)) : pins, [pins, query])

  return (
    <div className="place-directory">
      <div className="place-directory-header">
        <h2>Places</h2>
        <div className="place-search">
          <Search size={16} aria-hidden="true" />
          <input aria-label="Search places" placeholder="Search places" type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
        </div>
      </div>
      {visible.length > 0 ? (
        <ul className="place-list" aria-label="Places">
          {visible.map((pin) => (
            <li key={pin.id}>
              <button className="button" aria-pressed={selected === pin.id} onClick={() => onSelect(pin.id)}
                onFocus={() => onHighlight(pin.id)} onBlur={() => onHighlight(null)}
                onMouseEnter={() => onHighlight(pin.id)} onMouseLeave={() => onHighlight(null)}>
                <span className="place-cover"><ArchiveCover src={pin.cover} /></span>
                <span className="place-name">{pin.name}</span>
                <span className="place-count">{pin.photo_count.toLocaleString()}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="muted" role="status">No places match your search.</p>}
    </div>
  )
})

export function ArchivePage({ params, change }: { params: URLSearchParams; change: ChangeQuery }) {
  const year = params.get('year')
  const tripId = params.get('trip')
  const placeId = params.get('place')
  const visitId = params.get('visit')
  const page = pageNumber(params)
  const galleryAnchor = useRef<HTMLDivElement>(null)
  const [highlighted, setHighlighted] = useState<string | null>(null)
  const revealGallery = useRef(false)
  const trips = useList<TimelineTrip>('trips/?covers=1')
  const { data: pending, reload: refreshPending } = useApi<{ pending_count: number; run: string | null }>('imports/summary/')
  const library = params.get('layout') === 'photos'
  const yearTrips = useList<TimelineTrip>(year && !library ? `trips/?covers=1&year=${encodeURIComponent(year)}` : null)
  const timeline = year ? yearTrips : trips
  const search = params.get('q') ?? ''
  const favorites = params.get('favorite') === '1'
  const oldest = params.get('sort') === 'oldest'
  const media = params.get('media_type')
  const mediaFilter = media === 'video' || media === 'photo' ? media : ''
  const searchInput = useRef<HTMLInputElement>(null)
  const focusSearch = useRef(false)
  const libraryAnchor = useRef<HTMLDivElement>(null)
  const trip = useApi<TripDetail>(tripId ? `trips/${encodeURIComponent(tripId)}/` : null)
  const pinQuery = new URLSearchParams()
  if (tripId) pinQuery.set('trip', tripId)
  if (year) pinQuery.set('year', year)
  const pins = useApi<Pin[]>(`places/map/?covers=1&${pinQuery}`)
  const allTrips = trips.data ?? []
  const visibleTrips = year
    ? allTrips.filter((item) => item.start_date.slice(0, 4) <= year && item.end_date.slice(0, 4) >= year)
    : allTrips
  const visits = trip.data?.visits ?? emptyVisits
  const visibleVisits = useMemo(
    () => year ? visits.filter((visit) => visit.visited_on.startsWith(`${year}-`)) : visits,
    [visits, year],
  )
  const activePlace = pins.data?.find((pin) => pin.id === placeId)
  const visitQuery = new URLSearchParams(pinQuery)
  if (placeId) visitQuery.set('place', placeId)
  const history = useList<{ id: string; trip: string; position: number; visited_on: string }>(
    !tripId && placeId ? 'visits/?' + visitQuery : null
  )
  const placeVisits = tripId
    ? visibleVisits.filter((visit) => visit.place.id === activePlace?.id).map((visit) => ({ ...visit, trip: tripId }))
    : history.data ?? []
  const years = useMemo(() => tripYears(trips.data ?? []), [trips.data])
  const photoCount = pins.data?.reduce((total, pin) => total + pin.photo_count, 0)
  const tripCount = tripId ? Number(visibleTrips.some((item) => item.id === tripId)) : visibleTrips.length

  const query = new URLSearchParams(visitQuery)
  if (visitId) query.set('visit', visitId)
  if (!library || oldest) query.set('sort', 'oldest')
  if (library && mediaFilter) query.set('media_type', mediaFilter)
  if (library && search) query.set('q', search)
  if (library && favorites) query.set('favorite', 'true')

  function showLibrary() {
    if (library) searchInput.current?.focus()
    else {
      focusSearch.current = true
      change({ layout: 'photos', page: null })
    }
  }

  function goToPage(number: number) {
    change({ page: number === 1 ? null : String(number) })
    const target = library ? libraryAnchor.current : galleryAnchor.current
    target?.scrollIntoView({ block: 'start' })
  }

  useEffect(() => {
    if (library && focusSearch.current) {
      searchInput.current?.focus()
      focusSearch.current = false
    }
    function shortcut(event: KeyboardEvent) {
      if (event.key.toLowerCase() !== 'k' || !(event.ctrlKey || event.metaKey)) return
      if (document.querySelector('dialog[open]') || !allTrips.length) return
      event.preventDefault()
      showLibrary()
    }
    window.addEventListener('keydown', shortcut)
    window.addEventListener('focus', refreshPending)
    return () => {
      window.removeEventListener('keydown', shortcut)
      window.removeEventListener('focus', refreshPending)
    }
  })

  useEffect(() => {
    if (!activePlace || !revealGallery.current) return
    revealGallery.current = false
    scrollToGallery(galleryAnchor.current)
  }, [activePlace, visitId])

  const choosePlace = useCallback((id: string, visit: string | null = null) => {
    setHighlighted(null)
    if (id === placeId && visit === visitId) scrollToGallery(galleryAnchor.current)
    else revealGallery.current = true
    change({ place: id, visit, page: null })
  }, [change, placeId, visitId])

  const chooseVisit = useCallback((visit: Visit) => choosePlace(visit.place.id, visit.id), [choosePlace])
  const chooseTrip = useCallback((id: string | null) => {
    setHighlighted(null)
    change({ trip: id, place: null, visit: null, page: null })
    if (!library) document.querySelector('.map-panel')?.scrollIntoView({block: 'nearest'})
  }, [change, library])

  const showTripMedia = useCallback(() => {
    change({ layout: 'photos', sort: 'oldest', page: null, place: null, visit: null, q: null, favorite: null, media_type: null })
    requestAnimationFrame(() => {
      libraryAnchor.current?.focus({ preventScroll: true })
      libraryAnchor.current?.scrollIntoView({ block: 'start' })
    })
  }, [change])

  const empty = trips.data?.length === 0 && !year && !tripId && !placeId
  const visitFilter = activePlace && (placeVisits.length > 1 || visitId) && (
    <label className="gallery-filter">Show photos from
      <select value={visitId ?? ''} onChange={(event) => change({ visit: event.target.value || null, page: null })}>
        <option value="">All stops in this view</option>
        {placeVisits.map((visit) => (
          <option value={visit.id} key={visit.id}>
            {!tripId && (allTrips.find((item) => item.id === visit.trip)?.title ?? 'Trip') + ' · '}
            Stop {visit.position} · {formatDate(visit.visited_on)}
          </option>
        ))}
      </select>
    </label>
  )
  const clearPlace = () => {
    change({ place: null, visit: null, page: null })
    if (!library) document.querySelector('.map-panel')?.scrollIntoView({block: 'nearest'})
  }
  const reset = () => change({ trip: null, year: null, place: null, visit: null, page: null, favorite: null, q: null, sort: null, media_type: null })

  return (
    <>
      <header className="page-heading archive-heading">
        <div className="archive-intro">
          <h1>Travel archive</h1>
          {!empty && trips.data && pins.data && (
            <dl className="archive-stats">
              <div><dt>Trips</dt><dd>{tripCount}</dd></div>
              <div><dt>Places</dt><dd>{pins.data.length}</dd></div>
              <div><dt>Media</dt><dd>{photoCount}</dd></div>
            </dl>
          )}
        </div>
        {!empty && (
          <div className="actions archive-actions">
            {pending?.run && (
              <a className="button review-inbox" href={`?view=imports&run=${pending.run}&status=pending`}>
                <Inbox size={17} aria-hidden="true" />{pending.pending_count} to review
              </a>
            )}
            <a className="button primary add-trip" href="?view=trips&new=1"><Plus size={18} aria-hidden="true" />Add a trip</a>
          </div>
        )}
      </header>
      {empty ? (
        <section className="archive-welcome">
          <div>
            <h2>Start with a trip</h2>
            <p>Give it a name and dates, then pin the places you visited. Import your photos and choose which ones belong at each stop.</p>
            <a className="button primary" href="?view=trips&new=1"><Plus size={18} aria-hidden="true" />Add a trip</a>
          </div>
        </section>
      ) : (
        <>
          <div className="archive-toolbar">
            <div className="view-switch" role="group" aria-label="Archive view">
              <button aria-pressed={!library} onClick={() => change({ layout: null, page: null, q: null, favorite: null, sort: null, media_type: null })}>
                <MapIcon size={17} aria-hidden="true" />Map
              </button>
              <button aria-pressed={library} aria-label="Photos" onClick={showLibrary}>
                <Images size={17} aria-hidden="true" />Photos &amp; videos
              </button>
            </div>
            <div className="archive-filters">
              <div className="map-year-filter">
                <CalendarDays size={16} aria-hidden="true" />
                <select className="year-select" aria-label="Filter by year" value={year ?? ''} onChange={(event) => (
                  change({ year: event.target.value || null, trip: null, place: null, visit: null, page: null })
                )}>
                  <option value="">All years</option>
                  {years.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
              </div>
              <select aria-label="Filter by trip" value={tripId ?? ''} onChange={(event) => chooseTrip(event.target.value || null)}>
                <option value="">All trips</option>
                {visibleTrips.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
              </select>
            </div>
            {!library && <button className="button search-trigger" aria-label="Search photos" onClick={showLibrary} aria-keyshortcuts="Control+k Meta+k"><Search size={17} aria-hidden="true" /><span>Search photos</span> <kbd>Ctrl K</kbd></button>}
          </div>
          {pins.error && <p role="alert" className="error">{pins.error}</p>}
          {history.error && <p role="alert" className="error">{history.error}</p>}
          {((placeId && pins.data && !activePlace) || (tripId && trips.data && !visibleTrips.some((item) => item.id === tripId)) ||
            (visitId && (trip.data || history.data) && !placeVisits.some((visit) => visit.id === visitId) && pins.data)) && (
            <div className="actions invalid-scope"><p role="status">This selection is unavailable.</p><button className="button" onClick={reset}>Reset filters</button></div>
          )}
          {library ? (
            <div className="library-anchor" ref={libraryAnchor} tabIndex={-1}>
              <div className="library-tools">
                <form role="search" className="photo-search" key={search} onSubmit={(event) => {
                  event.preventDefault()
                  change({ q: searchInput.current?.value.trim() || null, page: null })
                }}>
                  <input type="search" maxLength={120} aria-label="Search photos" ref={searchInput} defaultValue={search}
                    placeholder="Search places, trips and captions" />
                  <button className="button primary" aria-label="Search"><Search size={18} aria-hidden="true" /></button>
                </form>
                <select aria-label="Media type" value={mediaFilter} onChange={event => change({media_type: event.target.value || null, page: null})}>
                  <option value="">All media</option><option value="photo">Photos</option><option value="video">Videos</option>
                </select>
                <button className="button favorite" aria-pressed={favorites} onClick={() => change({ favorite: favorites ? null : '1', page: null })}>
                  <Heart size={17} fill={favorites ? 'currentColor' : 'none'} aria-hidden="true" />Favorites
                </button>
                <select aria-label="Photo order" value={oldest ? 'oldest' : 'newest'} onChange={(event) => change({ sort: event.target.value === 'newest' ? null : 'oldest', page: null })}>
                  <option value="newest">Newest first</option>
                  <option value="oldest">Oldest first</option>
                </select>
              </div>
              {(activePlace || search || year || tripId || favorites || mediaFilter) && (
                <div className="actions library-scope">
                  {activePlace && <button className="button" onClick={clearPlace}>{activePlace.name}<X size={15} aria-label="Remove place filter" /></button>}
                  {visitFilter}
                  {search && <button className="button" onClick={() => change({ q: null, page: null })}>{search}<X size={15} aria-label="Remove search" /></button>}
                  <button className="button quiet" onClick={reset}>Clear filters</button>
                </div>
              )}
              {trips.error && <p className="error" role="alert">{trips.error}</p>}
              <Gallery key={query.toString()} scope={query.toString()} page={page} onPage={goToPage} />
            </div>
          ) : (
            <div className="archive-layout">
              <section className="map-panel" aria-label="Places on the map">
                <SafeTravelMap points={pins.data ?? emptyPins} stops={visibleVisits} selected={placeId} highlighted={highlighted} onSelect={choosePlace} />
                {pins.loading && <p role="status" className="muted map-footer">Loading places…</p>}
                {pins.data?.length === 0 && (
                  <div className="actions map-footer">
                    <p className="muted">{tripId || year ? 'No places in this view.' : 'Add a stop to place a pin on the map.'}</p>
                    <a className="button" href={tripId ? '?view=trips&trip=' + encodeURIComponent(tripId) : '?view=trips'}>Manage stops</a>
                  </div>
                )}
              </section>
              <div className="archive-sidebar">
                {activePlace ? (
                  <div ref={galleryAnchor} className="gallery-anchor">
                    <button type="button" className="button quiet gallery-back" onClick={clearPlace}><ArrowLeft size={16} />{tripId ? 'Back to stops' : 'Trip timeline'}</button>
                    <Gallery key={query.toString()} placeName={activePlace.name} scope={query.toString()} page={page}
                      onExpand={() => change({ layout: 'photos', sort: 'oldest' })} onPage={goToPage} onClose={clearPlace}>
                      {visitFilter}
                    </Gallery>
                  </div>
                ) : (
                  <Timeline trips={timeline.data ?? []} tripId={tripId} visits={visibleVisits} visitId={visitId} pins={pins.data ?? emptyPins}
                    loading={timeline.loading || trip.loading} error={timeline.error || trips.error || trip.error}
                    onTrip={chooseTrip} onVisit={chooseVisit} onHighlight={setHighlighted} onPhotos={showTripMedia} />
                )}
              </div>
              {pins.data && pins.data.length > 0 && <PlaceDirectory pins={pins.data} selected={placeId} onSelect={choosePlace} onHighlight={setHighlighted} />}
            </div>
          )}
        </>
      )}
    </>
  )
}
