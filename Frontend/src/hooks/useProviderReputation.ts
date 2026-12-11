import { useEffect, useState } from 'react'
import { useApi } from '../api'
import { getReputation, type Reputation } from '../api/provider'

export function useProviderReputation(pollMs = 30000) {
  const { request } = useApi()
  const [data, setData] = useState<Reputation | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const run = async () => {
      try {
        const r = await getReputation(request)
        if (!cancelled) {
          setData(r)
          setError(null)
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'No se pudo cargar tu reputación.')
      }
    }
    void run()
    const t = window.setInterval(() => void run(), pollMs)
    return () => {
      cancelled = true
      window.clearInterval(t)
    }
  }, [request, pollMs])

  return { data, error }
}
