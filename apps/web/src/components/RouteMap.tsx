import { useEffect, useRef, useState } from 'react'
import * as maplibregl from 'maplibre-gl'
import type { Map as MapLibreMap, StyleSpecification } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import 'maplibre-gl/dist/maplibre-gl.css'
import type { AnalyzeResponse, SegmentBand } from '@fogahead/contracts'
import { BAND_COLORS, SEGMENT_BANDS, bandLabel, formatVisibility } from '../lib/bands'
import { bandPatternId, createDitherImageData, ditherDataUrl } from '../lib/dither'
import { formatIst } from '../lib/format'
import { copy, type Language } from '../i18n'
import { findWorstFogPoint } from '../lib/worstFog'

interface Props {
  data: AnalyzeResponse
  departureIndex: number
  language: Language
  badgeLabel: string
}

const colors = BAND_COLORS

maplibregl.setWorkerUrl(workerUrl)

export function RouteMap({ data, departureIndex, language, badgeLabel }: Props) {
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const [tileFailed, setTileFailed] = useState(false)
  const [mapFailed, setMapFailed] = useState(false)
  const selectionKey = `${data.requestId}-${departureIndex}`
  const [selection, setSelection] = useState<{ key: string; segmentId: string } | null>(null)
  const selectedSegmentId = selection?.key === selectionKey ? selection.segmentId : null

  useEffect(() => {
    if (!container.current) return
    const styleUrl = import.meta.env.VITE_MAP_STYLE_URL as string | undefined
    const style: string | StyleSpecification = styleUrl || {
      version: 8,
      sources: { osm: { type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256, attribution: '© OpenStreetMap contributors' } },
      layers: [{ id: 'osm', type: 'raster', source: 'osm' }],
    }
    let map: MapLibreMap
    try {
      map = new maplibregl.Map({ container: container.current, style, center: [77.625, 27.92], zoom: 6, attributionControl: { compact: true }, cooperativeGestures: true })
      mapRef.current = map
    } catch {
      queueMicrotask(() => setMapFailed(true))
      return
    }
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right')
    const zoomIn = container.current?.querySelector('.maplibregl-ctrl-zoom-in')
    const zoomOut = container.current?.querySelector('.maplibregl-ctrl-zoom-out')
    if (zoomIn instanceof HTMLElement) zoomIn.setAttribute('aria-label', copy[language].zoomIn)
    if (zoomOut instanceof HTMLElement) zoomOut.setAttribute('aria-label', copy[language].zoomOut)
    map.on('error', (event) => {
      if ('source' in event || 'tile' in event) setTileFailed(true)
    })
    map.on('load', () => {
      const assessments = data.departures[departureIndex].assessments
      const features = data.route.segments.map((segment) => {
        const assessment = assessments.find((item) => item.segmentId === segment.id)
        const band: SegmentBand = assessment?.band ?? 'unknown'
        return {
          type: 'Feature' as const,
          properties: {
            segmentId: segment.id,
            band,
            pattern: bandPatternId(band),
          },
          geometry: segment.geometry,
        }
      })

      let patternsReady = true
      try {
        for (const band of SEGMENT_BANDS) {
          const id = bandPatternId(band)
          if (!map.hasImage(id)) {
            map.addImage(id, createDitherImageData(band, 16, 16))
          }
        }
      } catch {
        patternsReady = false
      }

      map.addSource('segments', { type: 'geojson', data: { type: 'FeatureCollection', features } })
      if (patternsReady) {
        map.addLayer({
          id: 'segments',
          type: 'line',
          source: 'segments',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-width': 16,
            'line-pattern': ['get', 'pattern'],
          },
        })
      } else {
        map.addLayer({
          id: 'segments',
          type: 'line',
          source: 'segments',
          paint: {
            'line-width': 16,
            'line-opacity': 0.55,
            'line-color': ['match', ['get', 'band'], 'lt200', colors.lt200, 'm200_500', colors.m200_500, 'm500_1000', colors.m500_1000, 'm1000_5000', colors.m1000_5000, 'ge5000', colors.ge5000, colors.unknown],
            'line-dasharray': ['case', ['==', ['get', 'band'], 'unknown'], ['literal', [2, 2]], ['literal', [1, 0]]],
          },
        })
      }
      map.addLayer({
        id: 'segments-centerline',
        type: 'line',
        source: 'segments',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-width': 2,
          'line-color': '#0D9488',
        },
      })

      map.on('mouseenter', 'segments', () => { map.getCanvas().style.cursor = 'pointer' })
      map.on('mouseleave', 'segments', () => { map.getCanvas().style.cursor = '' })
      map.on('click', 'segments', (e) => {
        const segId = e.features?.[0]?.properties?.segmentId
        if (typeof segId === 'string') setSelection({ key: selectionKey, segmentId: segId })
      })
      const originMarker = new maplibregl.Marker({ color: '#0D9488' }).setLngLat(data.origin.position).setPopup(new maplibregl.Popup().setText(data.origin.name)).addTo(map)
      originMarker.getElement().setAttribute('aria-label', data.origin.name)
      const destinationMarker = new maplibregl.Marker({ color: '#0F172A' }).setLngLat(data.destination.position).setPopup(new maplibregl.Popup().setText(data.destination.name)).addTo(map)
      destinationMarker.getElement().setAttribute('aria-label', data.destination.name)
      const worst = findWorstFogPoint(data, departureIndex)
      if (worst) {
        const worstMarker = new maplibregl.Marker({ color: '#B45309' }).setLngLat(worst).setPopup(new maplibregl.Popup().setText(copy[language].worstFog)).addTo(map)
        worstMarker.getElement().setAttribute('aria-label', copy[language].worstFog)
      }
      const bounds = new maplibregl.LngLatBounds()
      data.route.geometry.coordinates.forEach((point) => bounds.extend(point))
      map.fitBounds(bounds, { padding: 55, maxZoom: 9 })
    })
    return () => { map.remove(); mapRef.current = null }
  }, [data, departureIndex, language, selectionKey])

  const selectedSegment = selectedSegmentId ? data.route.segments.find((s) => s.id === selectedSegmentId) : undefined
  const selectedAssessment = selectedSegmentId ? data.departures[departureIndex]?.assessments.find((a) => a.segmentId === selectedSegmentId) : undefined

  return (
    <div className="map-wrap">
      <div className="map-active-badge">{badgeLabel}</div>
      <div ref={container} className={tileFailed || mapFailed ? 'map-hidden' : 'map'} />
      {(tileFailed || mapFailed) && <MapFallback data={data} departureIndex={departureIndex} language={language} onSelectSegment={(segmentId) => setSelection({ key: selectionKey, segmentId })} />}
      {(tileFailed || mapFailed) && <div className="map-fallback-note">{copy[language].mapFallback}</div>}
      {selectedSegment && selectedAssessment && (
        <div className="segment-info-bar" role="region" aria-live="polite" aria-label={language === 'hi' ? 'चयनित मार्ग खंड विवरण' : 'Selected route segment details'}>
          <div className="segment-info-head">
            <strong>
              <i className="band-dot" style={{ backgroundImage: `url("${ditherDataUrl(selectedAssessment.band)}")` }} aria-hidden="true" />
              {language === 'hi' ? `खंड #${selectedSegment.index + 1}` : `Segment #${selectedSegment.index + 1}`} · {bandLabel(selectedAssessment.band, language)}
            </strong>
            <button type="button" className="segment-info-close" aria-label={language === 'hi' ? 'बंद करें' : 'Close segment details'} onClick={() => setSelection(null)}>×</button>
          </div>
          <div className="segment-info-meta">
            <span>{formatIst(selectedAssessment.etaMidpointUtc, language)}</span>
            <span>{formatVisibility(selectedAssessment.visibilityM, language)}</span>
            {selectedAssessment.status !== 'ok' && <span>{language === 'hi' ? `स्थिति: ${selectedAssessment.status}` : `Status: ${selectedAssessment.status}`}</span>}
            <span>{language === 'hi' ? 'मिलान अंतर:' : 'Match offset:'} {selectedAssessment.matchOffsetMin !== null ? `${selectedAssessment.matchOffsetMin} min` : '—'}</span>
          </div>
        </div>
      )}
    </div>
  )
}

function MapFallback({ data, departureIndex, language, onSelectSegment }: { data: AnalyzeResponse; departureIndex: number; language: Language; onSelectSegment: (id: string) => void }) {
  const points = data.route.geometry.coordinates
  const xs = points.map((p) => p[0])
  const ys = points.map((p) => p[1])
  const minX = Math.min(...xs)
  const maxX = Math.max(...xs)
  const minY = Math.min(...ys)
  const maxY = Math.max(...ys)
  const project = (p: [number, number]) => [36 + ((p[0] - minX) / (maxX - minX || 1)) * 528, 274 - ((p[1] - minY) / (maxY - minY || 1)) * 218] as [number, number]
  const assessments = data.departures[departureIndex].assessments
  return (
    <svg className="fallback-map" viewBox="0 0 600 320" role="img" aria-label={copy[language].simplifiedRouteMap}>
      {data.route.segments.map((segment) => {
        const coords = segment.geometry.coordinates.map(project)
        const band = assessments.find((a) => a.segmentId === segment.id)?.band ?? 'unknown'
        return <polyline key={segment.id} points={coords.map((p) => p.join(',')).join(' ')} fill="none" stroke={band === 'unknown' ? '#B45309' : band === 'ge5000' ? '#0D9488' : '#1E293B'} strokeWidth="14" strokeOpacity={band === 'lt200' ? 0.9 : band === 'm200_500' ? 0.65 : band === 'm500_1000' ? 0.45 : band === 'm1000_5000' ? 0.25 : 0.3} strokeLinecap="round" strokeDasharray={band === 'unknown' ? '8 6' : undefined} style={{ cursor: 'pointer' }} onClick={() => onSelectSegment(segment.id)} />
      })}
      <polyline points={points.map(project).map((p) => p.join(',')).join(' ')} fill="none" stroke="#0D9488" strokeWidth="2" />
      <circle cx={project(data.origin.position)[0]} cy={project(data.origin.position)[1]} r="7" fill="#0D9488" />
      <circle cx={project(data.destination.position)[0]} cy={project(data.destination.position)[1]} r="7" fill="#0F172A" />
      {(() => {
        const worst = findWorstFogPoint(data, departureIndex)
        if (!worst) return null
        const [x, y] = project(worst)
        return <circle cx={x} cy={y} r="7" fill="#B45309" aria-label={copy[language].worstFog} />
      })()}
    </svg>
  )
}
