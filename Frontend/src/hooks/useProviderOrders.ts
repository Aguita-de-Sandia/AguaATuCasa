import { useCallback, useEffect, useRef, useState } from 'react'
import { useApi } from '../api'
import { getContract, type ContractInfo, type ProviderOrderRow } from '../api/provider'

/** Pedidos del pipero (cada 4 s) con el contrato de cada uno (GET /api/orders/<id>/contract). */
export function useProviderOrders(pollMs = 4000) {
  const { request } = useApi()
  const [orders, setOrders] = useState<ProviderOrderRow[]>([])
  const [contracts, setContracts] = useState<Record<string, ContractInfo>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const alive = useRef(true)

  const reload = useCallback(async () => {
    try {
      const list = await request<ProviderOrderRow[]>('/api/provider/orders')
      const pairs = await Promise.all(
        list.map(async (o) => {
          try {
            return [o.id, await getContract(request, o.id)] as const
          } catch {
            return null
          }
        }),
      )
      if (!alive.current) return
      setOrders(list)
      setContracts(Object.fromEntries(pairs.filter((p): p is readonly [string, ContractInfo] => p !== null)))
      setError(null)
    } catch (err) {
      if (alive.current) setError(err instanceof Error ? err.message : 'Error al cargar pedidos.')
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

  return { orders, contracts, loading, error, reload }
}
