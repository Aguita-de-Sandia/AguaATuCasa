import { useEffect, useState } from 'react'
import { useApi } from '../api'
import type { MeResponse, Penalties } from '../types'

export interface ProviderMe extends MeResponse {
  penalties?: Penalties
}

/** /api/me del pipero (entrevista hecha, amonestaciones pendientes); se refresca cada minuto con la pestaña visible. */
export function useProviderMe(pollMs = 60000) {
  const { request } = useApi()
  const [me, setMe] = useState<ProviderMe | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    const run = () =>
      request<ProviderMe>('/api/me')
        .then((d) => {
          if (!cancelled) setMe(d)
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setLoading(false)
        })
    void run()
    const t = window.setInterval(() => {
      if (document.visibilityState === 'visible') void run()
    }, pollMs)
    return () => {
      cancelled = true
      window.clearInterval(t)
    }
  }, [request, pollMs])

  return { me, loading }
}
