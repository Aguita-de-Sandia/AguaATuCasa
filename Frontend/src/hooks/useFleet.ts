import { useEffect, useState } from 'react'
import { useApi } from '../api'
import type { FleetResponse, FleetTruck, WaterType } from '../types'
import { syncServerClock } from '../fleet/sim'

/** GET /api/fleet al abrir y cada `refreshMs` (20 s); entre llamadas se simula localmente. */
export function useFleet(refreshMs = 20000, waterType?: WaterType): { trucks: FleetTruck[]; error: string | null } {
  const { request } = useApi()
  const [trucks, setTrucks] = useState<FleetTruck[]>([])
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      try {
        const res = await request<FleetResponse>(waterType ? `/api/fleet?water_type=${waterType}` : '/api/fleet')
        if (cancelled) return
        syncServerClock(res.server_time)
        setTrucks(res.trucks ?? [])
        setError(null)
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'No se pudo cargar la flota.')
      }
    }
    void load()
    const id = window.setInterval(() => void load(), refreshMs)
    return () => {
      cancelled = true
      window.clearInterval(id)
    }
  }, [request, refreshMs, waterType])

  return { trucks, error }
}
