import { useEffect, useRef, useState } from 'react'
import * as maplibregl from 'maplibre-gl'
import type { GeoJSONSource, Map as MapLibreMap, Marker, StyleSpecification } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import 'maplibre-gl/dist/maplibre-gl.css'
import type { AnalyzeResponse, SegmentBand } from '@fogahead/contracts'
import { BAND_COLORS, bandLabel, formatVisibility } from '../lib/bands'
import { localizePlaceName } from '../config/locations'
import { formatIst } from '../lib/format'
import { copy, type Language } from '../i18n'
import { findWorstFogPoint } from '../lib/worstFog'

interface Props {
  data: AnalyzeResponse
  departureIndex: number
  language: Language
  badgeLabel: string
  selectedSegmentId: string | null
  onSelectSegment: (segmentId: string | null) => void
}

const colors = BAND_COLORS
const emptyCollection = { type: 'FeatureCollection' as const, features: [] }

maplibregl.setWorkerUrl(workerUrl)

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

export function RouteMap({
  data,
  departureIndex,
  language,
  badgeLabel,
  selectedSegmentId,
  onSelectSegment,
}: Props) {
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const markersRef = useRef<{ origin?: Marker; destination?: Marker; worst?: Marker }>({})
  const lastRouteKeyRef = useRef<string>('')
  const onSelectRef = useRef(onSelectSegment)
  useEffect(() => {
    onSelectRef.current = onSelectSegment
  }, [onSelectSegment])

  const [mapLoaded, setMapLoaded] = useState(false)
  const [tileFailed, setTileFailed] = useState(false)
  const [mapFailed, setMapFailed] = useState(false)
  const [mapInteractive, setMapInteractive] = useState(false)

  // 1. Initialize one persistent MapLibre instance on mount
  useEffect(() => {
    const el = container.current
    if (!el) return
    const styleUrl = import.meta.env.VITE_MAP_STYLE_URL as string | undefined
    const style: string | StyleSpecification = styleUrl || {
      version: 8,
      sources: {
        osm: {
          type: 'raster',
          tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
          tileSize: 256,
          attribution: '© OpenStreetMap contributors',
        },
      },
      layers: [{ id: 'osm', type: 'raster', source: 'osm' }],
    }

    let map: MapLibreMap
    try {
      map = new maplibregl.Map({
        container: el,
        style,
        center: [77.625, 27.92],
        zoom: 6,
        scrollZoom: false,
        dragPan: false,
        touchZoomRotate: false,
        attributionControl: { compact: true },
      })
      mapRef.current = map
    } catch {
      queueMicrotask(() => setMapFailed(true))
      return
    }

    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right')
    map.on('error', (event) => {
      if ('source' in event || 'tile' in event) setTileFailed(true)
    })

    map.on('load', () => {
      map.addSource('route-casing', { type: 'geojson', data: emptyCollection })
      map.addLayer({
        id: 'route-casing',
        type: 'line',
        source: 'route-casing',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-width': 11,
          'line-color': '#FFFFFF',
          'line-opacity': 0.9,
        },
      })

      map.addSource('segments-known', { type: 'geojson', data: emptyCollection })
      map.addLayer({
        id: 'segments-known',
        type: 'line',
        source: 'segments-known',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-width': 7,
          'line-color': [
            'match',
            ['get', 'band'],
            'lt200', colors.lt200,
            'm200_500', colors.m200_500,
            'm500_1000', colors.m500_1000,
            'm1000_5000', colors.m1000_5000,
            'ge5000', colors.ge5000,
            colors.unknown,
          ],
        },
      })

      map.addSource('segments-unknown', { type: 'geojson', data: emptyCollection })
      map.addLayer({
        id: 'segments-unknown',
        type: 'line',
        source: 'segments-unknown',
        layout: { 'line-cap': 'butt', 'line-join': 'round' },
        paint: {
          'line-width': 6,
          'line-color': colors.unknown,
          'line-dasharray': [2, 2],
        },
      })

      map.addSource('segments-highlight', { type: 'geojson', data: emptyCollection })
      map.addLayer({
        id: 'segments-highlight-casing',
        type: 'line',
        source: 'segments-highlight',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-width': 16,
          'line-color': '#19354D',
          'line-opacity': 0.92,
        },
      })
      map.addLayer({
        id: 'segments-highlight-fill',
        type: 'line',
        source: 'segments-highlight',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-width': 9,
          'line-color': [
            'match',
            ['get', 'band'],
            'lt200', colors.lt200,
            'm200_500', colors.m200_500,
            'm500_1000', colors.m500_1000,
            'm1000_5000', colors.m1000_5000,
            'ge5000', colors.ge5000,
            colors.unknown,
          ],
        },
      })

      const interactiveLayers = ['segments-known', 'segments-unknown']
      for (const layerId of interactiveLayers) {
        map.on('mouseenter', layerId, () => { map.getCanvas().style.cursor = 'pointer' })
        map.on('mouseleave', layerId, () => { map.getCanvas().style.cursor = '' })
        map.on('click', layerId, (e) => {
          const segId = e.features?.[0]?.properties?.segmentId
          if (typeof segId === 'string') onSelectRef.current(segId)
        })
      }

      map.resize()
      setMapLoaded(true)
    })

    const ro = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => {
          if (mapRef.current) mapRef.current.resize()
        })
      : null
    ro?.observe(el)

    return () => {
      ro?.disconnect()
      markersRef.current.origin?.remove()
      markersRef.current.destination?.remove()
      markersRef.current.worst?.remove()
      markersRef.current = {}
      map.remove()
      mapRef.current = null
      setMapLoaded(false)
    }
  }, [])

  // Toggle map pan/zoom lock so scrolling the page never gets trapped
  useEffect(() => {
    const map = mapRef.current
    if (!mapLoaded || !map) return
    if (mapInteractive) {
      map.scrollZoom.enable()
      map.dragPan.enable()
      map.touchZoomRotate.enable()
    } else {
      map.scrollZoom.disable()
      map.dragPan.disable()
      map.touchZoomRotate.disable()
    }
  }, [mapInteractive, mapLoaded])

  // Update localized zoom control labels when language changes
  useEffect(() => {
    const el = container.current
    if (!el) return
    const zoomIn = el.querySelector('.maplibregl-ctrl-zoom-in')
    const zoomOut = el.querySelector('.maplibregl-ctrl-zoom-out')
    if (zoomIn instanceof HTMLElement) zoomIn.setAttribute('aria-label', copy[language].zoomIn)
    if (zoomOut instanceof HTMLElement) zoomOut.setAttribute('aria-label', copy[language].zoomOut)
  }, [language, mapLoaded])

  // 2. Smoothly update route geometry, markers, and overlays without remounting the map
  useEffect(() => {
    const map = mapRef.current
    if (!mapLoaded || !map) return

    const assessments = data.departures[departureIndex]?.assessments ?? []
    const knownFeatures = [] as Array<{
      type: 'Feature'
      properties: { segmentId: string; band: SegmentBand }
      geometry: typeof data.route.segments[number]['geometry']
    }>
    const unknownFeatures = [] as typeof knownFeatures

    for (const segment of data.route.segments) {
      const assessment = assessments.find((item) => item.segmentId === segment.id)
      const band: SegmentBand = assessment?.band ?? 'unknown'
      const feature = {
        type: 'Feature' as const,
        properties: { segmentId: segment.id, band },
        geometry: segment.geometry,
      }
      if (band === 'unknown') {
        unknownFeatures.push(feature)
      } else {
        knownFeatures.push(feature)
      }
    }

    ;(map.getSource('route-casing') as GeoJSONSource | undefined)?.setData({
      type: 'FeatureCollection',
      features: [...knownFeatures, ...unknownFeatures],
    })
    ;(map.getSource('segments-known') as GeoJSONSource | undefined)?.setData({
      type: 'FeatureCollection',
      features: knownFeatures,
    })
    ;(map.getSource('segments-unknown') as GeoJSONSource | undefined)?.setData({
      type: 'FeatureCollection',
      features: unknownFeatures,
    })

    markersRef.current.origin?.remove()
    markersRef.current.destination?.remove()
    markersRef.current.worst?.remove()

    const originName = localizePlaceName(data.origin.id, data.origin.name, language)
    const destinationName = localizePlaceName(data.destination.id, data.destination.name, language)

    const originMarker = new maplibregl.Marker({ color: '#0D9488' })
      .setLngLat(data.origin.position)
      .setPopup(new maplibregl.Popup().setText(originName))
      .addTo(map)
    originMarker.getElement().setAttribute('aria-label', originName)

    const destinationMarker = new maplibregl.Marker({ color: '#19354D' })
      .setLngLat(data.destination.position)
      .setPopup(new maplibregl.Popup().setText(destinationName))
      .addTo(map)
    destinationMarker.getElement().setAttribute('aria-label', destinationName)

    let worstMarker: Marker | undefined
    const worst = findWorstFogPoint(data, departureIndex)
    if (worst) {
      worstMarker = new maplibregl.Marker({ color: '#C2413B' })
        .setLngLat(worst)
        .setPopup(new maplibregl.Popup().setText(copy[language].worstFog))
        .addTo(map)
      worstMarker.getElement().setAttribute('aria-label', copy[language].worstFog)
    }
    markersRef.current = { origin: originMarker, destination: destinationMarker, worst: worstMarker }

    const routeKey = `${data.origin.id}->${data.destination.id}:${data.route.totalDistanceM}`
    if (lastRouteKeyRef.current !== routeKey) {
      const isInitial = lastRouteKeyRef.current === ''
      lastRouteKeyRef.current = routeKey
      const coords = data.route.geometry.coordinates
      if (coords.length > 0) {
        const bounds = new maplibregl.LngLatBounds()
        coords.forEach((point) => bounds.extend(point))
        map.fitBounds(bounds, {
          padding: 48,
          maxZoom: 9,
          duration: isInitial || prefersReducedMotion() ? 0 : 450,
        })
      }
    }
  }, [data, departureIndex, language, mapLoaded])

  // 3. Highlight selected segment and smoothly transition camera on explicit segment selection
  useEffect(() => {
    const map = mapRef.current
    if (!mapLoaded || !map) return

    const source = map.getSource('segments-highlight') as GeoJSONSource | undefined
    if (!source) return

    if (!selectedSegmentId) {
      source.setData(emptyCollection)
      return
    }

    const segment = data.route.segments.find((s) => s.id === selectedSegmentId)
    if (!segment) {
      source.setData(emptyCollection)
      return
    }

    const assessment = data.departures[departureIndex]?.assessments.find((a) => a.segmentId === segment.id)
    const band: SegmentBand = assessment?.band ?? 'unknown'
    source.setData({
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        properties: { segmentId: segment.id, band },
        geometry: segment.geometry,
      }],
    })

    const coords = segment.geometry.coordinates
    if (coords.length > 0) {
      const bounds = new maplibregl.LngLatBounds()
      coords.forEach((point) => bounds.extend(point))
      map.fitBounds(bounds, {
        padding: 96,
        maxZoom: 10.5,
        duration: prefersReducedMotion() ? 0 : 450,
      })
    }
  }, [data, departureIndex, mapLoaded, selectedSegmentId])

  const handleResetView = () => {
    onSelectSegment(null)
    const map = mapRef.current
    if (!map || !mapLoaded) return
    const coords = data.route.geometry.coordinates
    if (coords.length > 0) {
      const bounds = new maplibregl.LngLatBounds()
      coords.forEach((point) => bounds.extend(point))
      map.fitBounds(bounds, {
        padding: 48,
        maxZoom: 9,
        duration: prefersReducedMotion() ? 0 : 450,
      })
    }
  }

  const selectedSegment = selectedSegmentId ? data.route.segments.find((s) => s.id === selectedSegmentId) : undefined
  const selectedAssessment = selectedSegmentId ? data.departures[departureIndex]?.assessments.find((a) => a.segmentId === selectedSegmentId) : undefined
  const t = copy[language]

  return (
    <div className={`map-wrap${mapInteractive ? ' is-interactive' : ''}`}>
      <div className="map-top-overlays">
        <div className="map-active-badge">{badgeLabel}</div>
        <button
          type="button"
          className="map-reset-btn"
          onClick={handleResetView}
        >
          {t.viewFullRoute}
        </button>
        <button
          type="button"
          className={`map-lock-btn${mapInteractive ? ' active' : ''}`}
          aria-pressed={mapInteractive}
          onClick={() => setMapInteractive((v) => !v)}
        >
          {mapInteractive ? t.lockMap : t.unlockMap}
        </button>
      </div>
      <div ref={container} className={tileFailed || mapFailed ? 'map-hidden' : 'map'} />
      {(tileFailed || mapFailed) && (
        <MapFallback
          data={data}
          departureIndex={departureIndex}
          language={language}
          selectedSegmentId={selectedSegmentId}
          onSelectSegment={(segmentId) => onSelectSegment(segmentId)}
        />
      )}
      {(tileFailed || mapFailed) && <div className="map-fallback-note">{t.mapFallback}</div>}
      {selectedSegment && selectedAssessment && (
        <div className="segment-info-bar" role="region" aria-live="polite" aria-label={t.segmentLabel}>
          <div className="segment-info-head">
            <strong>
              <i
                className={`band-dot${selectedAssessment.band === 'unknown' ? ' is-unknown' : ''}`}
                style={{ backgroundColor: BAND_COLORS[selectedAssessment.band] }}
                aria-hidden="true"
              />
              {language === 'hi'
                ? `रास्ते का ${(selectedSegment.startM / 1000).toFixed(0)}–${(selectedSegment.endM / 1000).toFixed(0)} किमी वाला हिस्सा`
                : `${(selectedSegment.startM / 1000).toFixed(0)}–${(selectedSegment.endM / 1000).toFixed(0)} km stretch`}
              {' · '}
              {bandLabel(selectedAssessment.band, language)}
            </strong>
            <button
              type="button"
              className="segment-info-close"
              aria-label={language === 'hi' ? 'बंद करें' : 'Close'}
              onClick={() => onSelectSegment(null)}
            >
              ×
            </button>
          </div>
          <div className="segment-info-meta tabular-num">
            <span>{t.stretchArrivalLabel}: {formatIst(selectedAssessment.etaMidpointUtc, language)}</span>
            <span>{formatVisibility(selectedAssessment.visibilityM, language)}</span>
          </div>
        </div>
      )}
    </div>
  )
}

function MapFallback({
  data,
  departureIndex,
  language,
  selectedSegmentId,
  onSelectSegment,
}: {
  data: AnalyzeResponse
  departureIndex: number
  language: Language
  selectedSegmentId: string | null
  onSelectSegment: (id: string) => void
}) {
  const points = data.route.geometry.coordinates
  const xs = points.map((p) => p[0])
  const ys = points.map((p) => p[1])
  const minX = Math.min(...xs)
  const maxX = Math.max(...xs)
  const minY = Math.min(...ys)
  const maxY = Math.max(...ys)
  const project = (p: [number, number]) => [
    36 + ((p[0] - minX) / (maxX - minX || 1)) * 528,
    274 - ((p[1] - minY) / (maxY - minY || 1)) * 218,
  ] as [number, number]
  const assessments = data.departures[departureIndex].assessments

  return (
    <svg className="fallback-map" viewBox="0 0 600 320" role="img" aria-label={copy[language].simplifiedRouteMap}>
      <polyline
        points={points.map(project).map((p) => p.join(',')).join(' ')}
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="12"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {data.route.segments.map((segment) => {
        const coords = segment.geometry.coordinates.map(project)
        const band = assessments.find((a) => a.segmentId === segment.id)?.band ?? 'unknown'
        const isSelected = segment.id === selectedSegmentId
        return (
          <polyline
            key={segment.id}
            points={coords.map((p) => p.join(',')).join(' ')}
            fill="none"
            stroke={isSelected ? '#19354D' : BAND_COLORS[band]}
            strokeWidth={isSelected ? '12' : '8'}
            strokeLinecap={band === 'unknown' ? 'butt' : 'round'}
            strokeDasharray={band === 'unknown' ? '8 6' : undefined}
            style={{ cursor: 'pointer' }}
            onClick={() => onSelectSegment(segment.id)}
          />
        )
      })}
      <circle cx={project(data.origin.position)[0]} cy={project(data.origin.position)[1]} r="7" fill="#0D9488" stroke="#FFFFFF" strokeWidth="2" />
      <circle cx={project(data.destination.position)[0]} cy={project(data.destination.position)[1]} r="7" fill="#19354D" stroke="#FFFFFF" strokeWidth="2" />
      {(() => {
        const worst = findWorstFogPoint(data, departureIndex)
        if (!worst) return null
        const [x, y] = project(worst)
        return <circle cx={x} cy={y} r="7" fill="#C2413B" stroke="#FFFFFF" strokeWidth="2" aria-label={copy[language].worstFog} />
      })()}
    </svg>
  )
}
