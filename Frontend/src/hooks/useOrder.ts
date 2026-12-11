import { useCallback, useEffect, useState } from 'react'
import { useApi } from '../api'
import type { Order } from '../types'

const POLL_INTERVAL_MS = 3000

/**
 * Hace GET /api/orders/:id inmediatamente y cada 3 s (polling)
 * para reflejar cambios de vecinos y proveedor sin websockets.
 */
export function useOrder(orderId: string | undefined) {
  const { request } = useApi()
  const [order, setOrder] = useState<Order | null>(null)
  const [loading, setLoading] = useState(Boolean(orderId))
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    if (!orderId) return
    try {
      const data = await request<Order>(`/api/orders/${orderId}`)
      setOrder(data)
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cargar el pedido.')
    } finally {
      setLoading(false)
    }
  }, [orderId, request])

  useEffect(() => {
    if (!orderId) return
    let cancelled = false

    const pollOnce = async () => {
      try {
        const data = await request<Order>(`/api/orders/${orderId}`)
        if (!cancelled) {
          setOrder(data)
          setError(null)
          setLoading(false)
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'No se pudo cargar el pedido.')
          setLoading(false)
        }
      }
    }

    void pollOnce()
    const timer = window.setInterval(() => {
      void pollOnce()
    }, POLL_INTERVAL_MS)

    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [orderId, request])

  return { order, setOrder, loading, error, refresh }
}
