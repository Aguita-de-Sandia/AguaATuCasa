import { useEffect, useState } from 'react'
import { useApi } from '../api'
import type { Tracking } from '../types'
import { pointAtFraction, syncServerClock, useServerNow } from '../fleet/sim'

export interface LiveTracking {
  tracking: Tracking | null
  /** Posición interpolada de la pipa (o null si aún no sale). */
  truck: { lat: number; lng: number } | null
  /** Avance 0–1 interpolado localmente entre consultas. */
  progress: number
  /** Segundos que faltan para llegar (solo en camino). */
  remainingS: number | null
}

/**
 * Consulta /api/orders/:id/tracking cada `pollMs` (3 s por defecto) y, entre respuestas, interpola la
 * posición sobre `tracking.route` con el reloj local.
 */
export function useTracking(orderId: string | undefined, enabled = true, pollMs = 3000): LiveTracking {
  const { request } = useApi()
  const [snap, setSnap] = useState<{ data: Tracking; at: number } | null>(null)
  const now = useServerNow(5)

  useEffect(() => {
    if (!orderId || !enabled) return
    let cancelled = false
    const load = async () => {
      try {
        const data = await request<Tracking>(`/api/orders/${orderId}/tracking`)
        if (cancelled) return
        syncServerClock(data.server_time)
        setSnap({ data, at: data.server_time || Date.now() / 1000 })
      } catch {
        // el rastreo aún no existe (pedido sin fondeo) o falló: se reintenta
      }
    }
    void load()
    const id = window.setInterval(() => void load(), pollMs)
    return () => {
      cancelled = true
      window.clearInterval(id)
    }
  }, [orderId, enabled, pollMs, request])

  if (!snap) return { tracking: null, truck: null, progress: 0, remainingS: null }
  const t = snap.data
  let progress = t.progress ?? 0
  if (t.phase === 'en_camino' && t.trip_s > 0) {
    progress = Math.min(1, progress + Math.max(0, now - snap.at) / t.trip_s)
  } else if (t.phase === 'llego' || t.phase === 'entregada') {
    progress = 1
  }
  let truck: { lat: number; lng: number } | null = t.truck
  if (t.route.length >= 2 && (t.phase === 'en_camino' || t.phase === 'llego')) {
    const p = pointAtFraction(t.route, progress, false)
    truck = { lat: p.lat, lng: p.lng }
  }
  const remainingS = t.phase === 'en_camino' ? Math.max(0, (1 - progress) * t.trip_s) : null
  return { tracking: t, truck, progress, remainingS }
}
