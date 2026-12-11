import L from 'leaflet'
import { useEffect } from 'react'
import { Marker, useMap, useMapEvents } from 'react-leaflet'
import { isInMexico } from '../../lib/location'
import type { LatLngTuple } from '../../types'
import { pinIcon } from './icons'

/**
 * Pin de la ubicación de entrega. Con `draggable` se arrastra o se toca el mapa
 * para moverlo; `focus` (con `seq` creciente) centra el mapa en un punto.
 */
export function PinLayer({
  pos,
  onMove,
  draggable = true,
  focus = null,
  onOutside,
}: {
  pos: LatLngTuple
  onMove?: (p: LatLngTuple) => void
  draggable?: boolean
  focus?: { lat: number; lng: number; seq: number } | null
  /** Se tocó o soltó el pin fuera de México (no se mueve). */
  onOutside?: () => void
}) {
  const map = useMap()
  useMapEvents({
    click: (e) => {
      if (!draggable) return
      if (!isInMexico(e.latlng.lat, e.latlng.lng)) onOutside?.()
      else onMove?.([e.latlng.lat, e.latlng.lng])
    },
  })
  useEffect(() => {
    if (!focus) return
    map.flyTo([focus.lat, focus.lng], Math.max(map.getZoom(), 15), { duration: 0.8 })
  }, [focus, map])
  useEffect(() => {
    const t = window.setTimeout(() => map.invalidateSize(), 200)
    return () => window.clearTimeout(t)
  }, [map])
  return (
    <Marker
      position={pos}
      icon={pinIcon}
      draggable={draggable}
      title={draggable ? 'Punto de entrega (arrástrame)' : 'Punto de entrega'}
      alt="Punto de entrega"
      zIndexOffset={900}
      eventHandlers={{
        dragend: (e) => {
          const marker = e.target as L.Marker
          const ll = marker.getLatLng()
          if (!isInMexico(ll.lat, ll.lng)) {
            marker.setLatLng(pos)
            onOutside?.()
            return
          }
          onMove?.([ll.lat, ll.lng])
        },
      }}
    />
  )
}
