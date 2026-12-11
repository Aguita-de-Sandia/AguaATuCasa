import { useEffect, useState } from 'react'
import { useApi } from '../api'
import { getEarnings, type Earnings, type EarningsPeriod } from '../api/provider'

export function useProviderEarnings(period: EarningsPeriod, pollMs = 30000) {
  const { request } = useApi()
  const [data, setData] = useState<Earnings | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    const run = async () => {
      try {
        const r = await getEarnings(request, period)
        if (!cancelled) {
          setData(r)
          setError(null)
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'No se pudieron cargar tus ganancias.')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void run()
    const t = window.setInterval(() => void run(), pollMs)
    return () => {
      cancelled = true
      window.clearInterval(t)
    }
  }, [request, period, pollMs])

  return { data, error, loading }
}
