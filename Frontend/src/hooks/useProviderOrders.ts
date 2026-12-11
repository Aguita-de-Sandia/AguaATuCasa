import { useCallback, useEffect, useRef, useState } from 'react'
import { useApi } from '../api'
import { getContract, type ContractInfo, type ProviderOrderRow } from '../api/provider'
import { providerErrorMessage } from '../provider/errors'

const TERMINAL = new Set(['completed', 'cancelled', 'no_offer'])

/**
 * Pedidos del pipero (cada 4 s con la pestaña visible) con el contrato de cada uno
 * (GET /api/orders/<id>/contract). Los pedidos terminados no vuelven a pedir su contrato.
 */
export function useProviderOrders(pollMs = 4000) {
  const { request } = useApi()
  const [orders, setOrders] = useState<ProviderOrderRow[]>([])
  const [contracts, setContracts] = useState<Record<string, ContractInfo>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const alive = useRef(true)
  const inflight = useRef(false)
  const cache = useRef<Record<string, ContractInfo>>({})

  const reload = useCallback(async () => {
    if (inflight.current) return
    inflight.current = true
    try {
      const list = await request<ProviderOrderRow[]>('/api/provider/orders')
      const pairs = await Promise.all(
        list.map(async (o) => {
          const cached = cache.current[o.id]
          if (cached && TERMINAL.has(o.status)) return [o.id, cached] as const
          try {
            return [o.id, await getContract(request, o.id)] as const
          } catch {
            return cached ? ([o.id, cached] as const) : null
          }
        }),
      )
      if (!alive.current) return
      const next = Object.fromEntries(pairs.filter((p): p is readonly [string, ContractInfo] => p !== null))
      cache.current = next
      setOrders(list)
      setContracts(next)
      setError(null)
    } catch (err) {
      if (alive.current) setError(providerErrorMessage(err, 'No se pudieron cargar tus pedidos.'))
    } finally {
      inflight.current = false
      if (alive.current) setLoading(false)
    }
  }, [request])

  useEffect(() => {
    alive.current = true
    queueMicrotask(() => void reload())
    const t = window.setInterval(() => {
      if (document.visibilityState === 'visible') void reload()
    }, pollMs)
    const onVisible = () => {
      if (document.visibilityState === 'visible') void reload()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      alive.current = false
      window.clearInterval(t)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [reload, pollMs])

  return { orders, contracts, loading, error, reload }
}
