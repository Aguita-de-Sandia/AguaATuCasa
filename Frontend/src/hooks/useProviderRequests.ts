import { useCallback, useEffect, useRef, useState } from 'react'
import { useApi } from '../api'
import type { ProviderOpenRequest } from '../api/provider'
import type { OpenRequestsResponse } from '../types'

/** Solicitudes abiertas cerca del pipero (cada 10 s). */
export function useProviderRequests(pollMs = 10000) {
  const { request } = useApi()
  const [requests, setRequests] = useState<ProviderOpenRequest[]>([])
  const [loading, setLoading] = useState(true)
  const alive = useRef(true)

  const reload = useCallback(async () => {
    try {
      const data = await request<OpenRequestsResponse>('/api/provider/requests')
      if (alive.current) setRequests(data.requests as ProviderOpenRequest[])
    } catch {
      if (alive.current) setRequests([])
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

  return { requests, loading, reload }
}
