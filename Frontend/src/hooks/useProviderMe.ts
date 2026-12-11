import { useEffect, useState } from 'react'
import { useApi } from '../api'
import type { MeResponse } from '../types'

export interface ProviderMe extends MeResponse {
  penalties?: { pending_count: number; pending_total: number; blocked_until: string | null; overdue_count?: number; overdue_total?: number }
}

/** /api/me del pipero (entrevista hecha, amonestaciones pendientes). */
export function useProviderMe() {
  const { request } = useApi()
  const [me, setMe] = useState<ProviderMe | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    request<ProviderMe>('/api/me')
      .then((d) => {
        if (!cancelled) setMe(d)
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [request])

  return { me, loading }
}
