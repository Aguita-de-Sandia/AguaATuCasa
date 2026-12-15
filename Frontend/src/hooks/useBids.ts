import { useCallback, useEffect, useState } from 'react'
import { getBids, useApi } from '../api'
import type { BidsResponse } from '../types'

/** Pujas del pedido: GET inmediato y cada 3 s mientras `enabled`. */
export function useBids(orderId: string | undefined, enabled: boolean) {
  const { request } = useApi()
  const [data, setData] = useState<BidsResponse | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [tick, setTick] = useState(0)
  /** Vuelve a pedir las pujas ya (tras una acción del cliente), sin esperar los 3 s. */
  const reload = useCallback(() => setTick((n) => n + 1), [])

  useEffect(() => {
    if (!orderId || !enabled) return
    let cancelled = false
    const poll = async () => {
      try {
        const res = await getBids(request, orderId)
        if (!cancelled) {
          setData(res)
          setError(null)
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'No se pudieron cargar las ofertas.')
      }
    }
    void poll()
    const t = window.setInterval(() => void poll(), 3000)
    return () => {
      cancelled = true
      window.clearInterval(t)
    }
  }, [orderId, enabled, request, tick])

  return { data, error, reload }
}
