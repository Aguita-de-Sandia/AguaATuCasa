/**
 * Simulación de pipas (misma fórmula que el backend, ver Backend/API_PIPAS.md).
 *
 *   f = ((t / period_s) + phase) mod 1
 *   posición = punto a la fracción f de la polilínea CERRADA
 *
 * Solo depende del reloj, así que todos los clientes ven la pipa en el mismo
 * lugar. `server_time` corrige el desfase del reloj local.
 */
import { useEffect, useState } from 'react'
import type { FleetTruck, LatLngTuple } from '../types'

// ------------------------------------------------------------------ reloj

let clockOffsetS = 0

/** Registra el `server_time` (segundos epoch) recibido en una respuesta. */
export function syncServerClock(serverTime: number | undefined | null): void {
  if (typeof serverTime === 'number' && Number.isFinite(serverTime) && serverTime > 0) {
    clockOffsetS = serverTime - Date.now() / 1000
  }
}

/** Segundos epoch según el servidor. */
export function serverNowS(): number {
  return Date.now() / 1000 + clockOffsetS
}

// ------------------------------------------------------------------ geometría

export function haversineKm(a: LatLngTuple, b: LatLngTuple): number {
  const R = 6371.0088
  const rad = Math.PI / 180
  const dLat = (b[0] - a[0]) * rad
  const dLng = (b[1] - a[1]) * rad
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)))
}

export interface PolylinePoint {
  lat: number
  lng: number
  /** Rumbo en grados (0 = norte, horario). */
  heading: number
}

function bearing(a: LatLngTuple, b: LatLngTuple): number {
  const rad = Math.PI / 180
  const y = Math.sin((b[1] - a[1]) * rad) * Math.cos(b[0] * rad)
  const x =
    Math.cos(a[0] * rad) * Math.sin(b[0] * rad) -
    Math.sin(a[0] * rad) * Math.cos(b[0] * rad) * Math.cos((b[1] - a[1]) * rad)
  return ((Math.atan2(y, x) / rad) + 360) % 360
}

/**
 * Punto a la fracción `f` (0–1) de la polilínea. Con `closed` se cierra
 * uniendo el último punto con el primero.
 */
export function pointAtFraction(route: LatLngTuple[], f: number, closed: boolean): PolylinePoint {
  if (route.length === 0) return { lat: 0, lng: 0, heading: 0 }
  if (route.length === 1) return { lat: route[0][0], lng: route[0][1], heading: 0 }
  const pts = closed ? [...route, route[0]] : route
  const lens: number[] = []
  let total = 0
  for (let i = 0; i < pts.length - 1; i++) {
    const d = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1])
    lens.push(d)
    total += d
  }
  if (total === 0) return { lat: pts[0][0], lng: pts[0][1], heading: 0 }
  const clamped = closed ? ((f % 1) + 1) % 1 : Math.min(1, Math.max(0, f))
  let target = clamped * total
  for (let i = 0; i < lens.length; i++) {
    if (target <= lens[i] || i === lens.length - 1) {
      const k = lens[i] === 0 ? 0 : Math.min(1, target / lens[i])
      return {
        lat: pts[i][0] + (pts[i + 1][0] - pts[i][0]) * k,
        lng: pts[i][1] + (pts[i + 1][1] - pts[i][1]) * k,
        heading: bearing(pts[i], pts[i + 1]),
      }
    }
    target -= lens[i]
  }
  const last = pts[pts.length - 1]
  return { lat: last[0], lng: last[1], heading: 0 }
}

/** Posición simulada de una pipa en el instante `tS` (segundos epoch). */
export function truckPositionAt(
  truck: Pick<FleetTruck, 'route' | 'period_s' | 'phase' | 'lat' | 'lng' | 'status'>,
  tS: number,
): PolylinePoint {
  // En servicio o fuera de horario: el backend manda la posición fija (viaje o
  // estacionada); no hay vuelta. Al abrir, el siguiente refresco la pone a circular.
  if (truck.status === 'en_servicio' || truck.status === 'fuera_de_horario' || truck.route.length < 2 || !truck.period_s) {
    return { lat: truck.lat, lng: truck.lng, heading: 0 }
  }
  const f = (((tS / truck.period_s + truck.phase) % 1) + 1) % 1
  return pointAtFraction(truck.route, f, true)
}

// ------------------------------------------------------------------ hooks

/** Segundos epoch (reloj del servidor) refrescados `fps` veces por segundo. */
export function useServerNow(fps = 8): number {
  const [now, setNow] = useState(() => serverNowS())
  useEffect(() => {
    const id = window.setInterval(() => setNow(serverNowS()), Math.round(1000 / fps))
    return () => window.clearInterval(id)
  }, [fps])
  return now
}

export function formatEta(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined) return '—'
  if (minutes < 1) return 'Llegando'
  return `${Math.round(minutes)} min`
}

export const IZTAPALAPA: LatLngTuple = [19.3574, -99.0927]
