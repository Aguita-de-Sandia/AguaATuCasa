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
  // El pedido guardado lleva su id: si la ruta cambia, nunca se devuelve el de otro id.
  const [stored, setStored] = useState<{ id: string | undefined; order: Order | null }>({ id: orderId, order: null })
  const order = stored.id === orderId ? stored.order : null
  const currentId = useRef(orderId)
  const [loadingState, setLoading] = useState(Boolean(orderId))
  const [errorState, setError] = useState<{ id: string | undefined; msg: string | null }>({ id: orderId, msg: null })
  const [softState, setSoftError] = useState<{ id: string | undefined; msg: string | null }>({ id: orderId, msg: null })
  const error = errorState.id === orderId ? errorState.msg : null
  const softError = softState.id === orderId ? softState.msg : null
  const loading = loadingState && !order && !error
  const hasData = useRef(false)
  const alive = useRef(true)
  // Se incrementa con cada escritura local: una consulta que ya iba en vuelo (y trae el
  // estado viejo) se descarta para que no "regrese" la pantalla al estado anterior.
  const writeSeq = useRef(0)

  const setOrder = useCallback((o: Order | null) => {
    writeSeq.current += 1
    setStored({ id: currentId.current, order: o })
  }, [])

  useEffect(() => {
    currentId.current = orderId
  }, [orderId])

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const fetchOrder = useCallback(async () => {
    if (!orderId) return
    const seq = writeSeq.current
    const stale = () => !alive.current || currentId.current !== orderId
    try {
      const data = await request<Order>(`/api/orders/${orderId}`)
      if (stale() || seq !== writeSeq.current) return
      hasData.current = true
      setStored({ id: orderId, order: data })
      setError({ id: orderId, msg: null })
      setSoftError({ id: orderId, msg: null })
    } catch (err) {
      if (stale()) return
      const msg = err instanceof Error ? err.message : 'No se pudo cargar el pedido.'
      if (hasData.current) setSoftError({ id: orderId, msg })
      else setError({ id: orderId, msg })
    } finally {
      if (!stale()) setLoading(false)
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
