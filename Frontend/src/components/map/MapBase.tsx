import { useEffect, type ReactNode } from 'react'
import { MapContainer, TileLayer, useMap } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import type { LatLngTuple } from '../../types'

const ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>'

/** Re-mide el mapa cuando su contenedor cambia de tamaño (rotar, plegar el panel, resize). */
function AutoResize() {
  const map = useMap()
  useEffect(() => {
    const el = map.getContainer()
    const ro = new ResizeObserver(() => map.invalidateSize())
    ro.observe(el)
    return () => ro.disconnect()
  }, [map])
  return null
}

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
      <AutoResize />
      {children}
    </MapContainer>
  )
}
