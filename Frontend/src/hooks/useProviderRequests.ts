import { useCallback, useEffect, useRef, useState } from 'react'
import { useApi } from '../api'
import type { ProviderOpenRequest } from '../api/provider'
import { notifyProviderBlock, providerBlock, providerErrorMessage, type ProviderBlock } from '../provider/errors'
import type { OpenRequestsResponse } from '../types'

/**
 * Solicitudes abiertas cerca del pipero (cada 10 s, solo con la pestaña visible).
 * `blocked` distingue "alta pendiente" y "suspendida por adeudo" (409) de una lista vacía; `error` es un fallo de red.
 */
export function useProviderRequests(pollMs = 10000) {
  const { request } = useApi()
  const [requests, setRequests] = useState<ProviderOpenRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [blocked, setBlocked] = useState<ProviderBlock | null>(null)
  const [error, setError] = useState<string | null>(null)
  const alive = useRef(true)
  const inflight = useRef(false)

  const reload = useCallback(async () => {
    if (inflight.current) return
    inflight.current = true
    try {
      const data = await request<OpenRequestsResponse>('/api/provider/requests')
      if (!alive.current) return
      setRequests(data.requests as ProviderOpenRequest[])
      setBlocked(null)
      setError(null)
    } catch (err) {
      if (!alive.current) return
      notifyProviderBlock(err)
      const block = providerBlock(err)
      setBlocked(block)
      // Con un bloqueo no hay solicitudes que mostrar; ante un fallo de red se conserva la última lista.
      if (block) setRequests([])
      setError(block ? null : providerErrorMessage(err, 'No se pudieron cargar las solicitudes.'))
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

  return { requests, loading, blocked, error, reload }
}
