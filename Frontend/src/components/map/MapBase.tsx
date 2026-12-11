import type { ReactNode } from 'react'
import { MapContainer, TileLayer } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import type { LatLngTuple } from '../../types'

const ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>'

/** Mapa base con mosaicos de OpenStreetMap (sin llave de API). */
export function MapBase({
  center,
  zoom = 14,
  className = 'h-full w-full',
  children,
  label = 'Mapa',
}: {
  center: LatLngTuple
  zoom?: number
  className?: string
  children?: ReactNode
  label?: string
}) {
  return (
    <MapContainer
      center={center}
      zoom={zoom}
      className={className}
      scrollWheelZoom
      aria-label={label}
    >
      <TileLayer
        attribution={ATTRIBUTION}
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        maxZoom={19}
      />
      {children}
    </MapContainer>
  )
}
