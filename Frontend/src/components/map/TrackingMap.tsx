import L from 'leaflet'
import { useEffect } from 'react'
import { Marker, Polyline, Popup, useMap } from 'react-leaflet'
import type { LatLngTuple, Tier } from '../../types'
import { MapBase } from './MapBase'
import { pinIcon, truckIcon } from './icons'

function FitBounds({ points }: { points: LatLngTuple[] }) {
  const map = useMap()
  const key = points.map((p) => p.join(',')).join('|')
  useEffect(() => {
    if (points.length === 0) return
    map.invalidateSize()
    map.fitBounds(L.latLngBounds(points), { padding: [36, 36], maxZoom: 16, animate: false })
    // Solo se reajusta cuando cambian los puntos de referencia (ruta/destino).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, map])
  return null
}

/**
 * Mapa de seguimiento: ruta, destino y pipa en movimiento (estilo navegación).
 */
export function TrackingMap({
  route,
  destination,
  truck,
  tier = 'nuevo',
  truckLabel,
  className,
}: {
  route: LatLngTuple[]
  destination: LatLngTuple
  truck: { lat: number; lng: number } | null
  tier?: Tier
  truckLabel?: string
  className?: string
}) {
  const fit: LatLngTuple[] = route.length >= 2 ? route : truck ? [[truck.lat, truck.lng], destination] : [destination]
  return (
    <MapBase center={destination} zoom={15} className={className} label="Seguimiento de la pipa">
      <FitBounds points={fit} />
      {route.length >= 2 && (
        <Polyline positions={route} pathOptions={{ color: '#0a7c7a', weight: 5, opacity: 0.85 }} />
      )}
      <Marker position={destination} icon={pinIcon} title="Destino" alt="Destino de la entrega" />
      {truck && (
        <Marker position={[truck.lat, truck.lng]} icon={truckIcon(tier, true)} zIndexOffset={1000} alt="Pipa">
          {truckLabel && <Popup>{truckLabel}</Popup>}
        </Marker>
      )}
    </MapBase>
  )
}
