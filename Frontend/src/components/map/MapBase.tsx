import { useEffect, type ReactNode } from 'react'
import { MapContainer, TileLayer, useMap } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import { MEXICO_BOUNDS } from '../../lib/location'
import type { LatLngTuple } from '../../types'

const ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>'

/**
 * Re-mide el mapa cuando su contenedor cambia de tamaño (rotar, plegar el panel, resize)
 * y ajusta el zoom mínimo para que no se pueda alejar más allá de México.
 */
function AutoResize() {
  const map = useMap()
  useEffect(() => {
    const el = map.getContainer()
    const fit = () => {
      map.invalidateSize()
      map.setMinZoom(Math.max(4, map.getBoundsZoom(MEXICO_BOUNDS, true)))
    }
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [map])
  return null
}

/** Mapa base con mosaicos de OpenStreetMap (sin llave de API), limitado a México. */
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
      minZoom={5}
      maxBounds={MEXICO_BOUNDS}
      maxBoundsViscosity={1}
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
