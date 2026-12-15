import { useCallback, useEffect, useRef, useState } from 'react'
import { useApi } from '../api'
import type { Order } from '../types'

const POLL_INTERVAL_MS = 3000

/**
 * Hace GET /api/orders/:id inmediatamente, cada 3 s (polling) y al volver a la
 * pestaña/ventana (focus / visibilitychange).
 * - `error`: solo si todavía no hay datos (primera carga fallida).
 * - `softError`/`stale`: ya había datos y una consulta falló; se conservan los
 *   últimos datos buenos, se sigue consultando y la página muestra un aviso chico.
 */
export function useOrder(orderId: string | undefined) {
  const { request } = useApi()
  const [order, setOrderState] = useState<Order | null>(null)
  const [loading, setLoading] = useState(Boolean(orderId))
  const [error, setError] = useState<string | null>(null)
  const [softError, setSoftError] = useState<string | null>(null)
  const hasData = useRef(false)
  const alive = useRef(true)
  // Se incrementa con cada escritura local: una consulta que ya iba en vuelo (y trae el
  // estado viejo) se descarta para que no "regrese" la pantalla al estado anterior.
  const writeSeq = useRef(0)

  const setOrder = useCallback((o: Order | null) => {
    writeSeq.current += 1
    setOrderState(o)
  }, [])

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const fetchOrder = useCallback(async () => {
    if (!orderId) return
    const seq = writeSeq.current
    try {
      const data = await request<Order>(`/api/orders/${orderId}`)
      if (!alive.current || seq !== writeSeq.current) return
      hasData.current = true
      setOrderState(data)
      setError(null)
      setSoftError(null)
    } catch (err) {
      if (!alive.current) return
      const msg = err instanceof Error ? err.message : 'No se pudo cargar el pedido.'
      if (hasData.current) setSoftError(msg)
      else setError(msg)
    } finally {
      if (alive.current) setLoading(false)
    }
  }, [orderId, request])

  useEffect(() => {
    if (!orderId) return
    hasData.current = false
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial; el estado se fija tras el await
    void fetchOrder()
    const timer = window.setInterval(() => void fetchOrder(), POLL_INTERVAL_MS)
    const onWake = () => {
      if (document.visibilityState === 'visible') void fetchOrder()
    }
    document.addEventListener('visibilitychange', onWake)
    window.addEventListener('focus', onWake)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onWake)
      window.removeEventListener('focus', onWake)
    }
  }, [orderId, fetchOrder])

  return { order, setOrder, loading, error, softError, stale: softError !== null, refresh: fetchOrder }
}
