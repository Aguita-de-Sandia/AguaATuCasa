import { useCallback, useEffect, useRef, useState } from 'react'
import { useApi } from '../api'
import { getSettlements, reportSettlement, type SettlementsResponse } from '../api/provider'

/** Liquidaciones semanales del pipero (se refresca cada minuto). */
export function useProviderSettlements(pollMs = 60000) {
  const { request } = useApi()
  const [data, setData] = useState<SettlementsResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const alive = useRef(true)

  const reload = useCallback(async () => {
    try {
      const r = await getSettlements(request)
      if (alive.current) {
        setData(r)
        setError(null)
      }
    } catch (err) {
      if (alive.current) setError(err instanceof Error ? err.message : 'No se pudieron cargar tus liquidaciones.')
    } finally {
      if (alive.current) setLoading(false)
    }
  }, [request])

  useEffect(() => {
    alive.current = true
    queueMicrotask(() => void reload())
    const t = window.setInterval(() => void reload(), pollMs)
    return () => {
      alive.current = false
      window.clearInterval(t)
    }
  }, [reload, pollMs])

  /** "Ya pagué": manda el folio o la clave de rastreo y recarga la lista. */
  const report = useCallback(
    async (id: number, reference: string) => {
      await reportSettlement(request, id, reference)
      await reload()
    },
    [request, reload],
  )

  return { data, error, loading, reload, report }
}
