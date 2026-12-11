import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, createCodiCharge, createCodiPush, getCodiCharge, useApi } from '../api'
import type { CodiCharge, CodiChargeResponse, Order } from '../types'

const POLL_MS = 4000

export type CodiPhase = 'idle' | 'creating' | 'pending' | 'paid' | 'expired'

export function codiErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 503) return 'CoDi no está disponible por un momento. Intenta de nuevo en unos segundos.'
    if (err.status === 502) return 'No se pudo generar el cobro CoDi. Intenta de nuevo en un momento.'
    if (err.status === 400) {
      const fields = err.details?.fields as Record<string, string> | undefined
      return fields?.phone || err.detail || 'Revisa el número de celular (10 dígitos).'
    }
    if (err.status === 409) return err.detail || 'El pedido cambió. Recarga para ver la versión vigente.'
    return err.detail || 'No se pudo procesar el cobro CoDi.'
  }
  return err instanceof Error ? err.message : 'No se pudo procesar el cobro CoDi.'
}

/**
 * Cobro CoDi de mi parte: crea/reutiliza el QR (POST) y lo consulta cada 4 s
 * mientras esté pendiente y la pestaña visible. Se detiene al desmontar, al
 * ocultar la pestaña, al pagarse o al expirar.
 */
export function useCodiCharge(orderId: string, onPaid: (order: Order) => void) {
  const { request } = useApi()
  const [charge, setCharge] = useState<CodiCharge | null>(null)
  const [lastPhone4, setLastPhone4] = useState<string | null>(null)
  const [phase, setPhase] = useState<CodiPhase>('idle')
  const [error, setError] = useState<string | null>(null)
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible')
  const onPaidRef = useRef(onPaid)
  const paidNotified = useRef(false)

  useEffect(() => {
    onPaidRef.current = onPaid
  }, [onPaid])

  const apply = useCallback((res: CodiChargeResponse) => {
    if (res.last_push_phone_last4) setLastPhone4(res.last_push_phone_last4)
    if (res.charge?.kind === 'push' && res.charge.phone_last4) setLastPhone4(res.charge.phone_last4)
    setCharge(res.charge)
    if (!res.charge) {
      setPhase('idle')
      return
    }
    setPhase(res.charge.status === 'paid' ? 'paid' : res.charge.status === 'expired' ? 'expired' : 'pending')
    if (res.charge.status === 'paid' && !paidNotified.current) {
      paidNotified.current = true
      onPaidRef.current(res.order)
    }
  }, [])

  // Recupera un QR vigente si el usuario recarga la página.
  useEffect(() => {
    let cancelled = false
    getCodiCharge(request, orderId)
      .then((res) => {
        if (cancelled) return
        if (res.last_push_phone_last4) setLastPhone4(res.last_push_phone_last4)
        if (res.charge && res.charge.status === 'pending') apply(res)
      })
      .catch(() => {
        // sin cobro previo o sin conexión: se muestra el botón normal
      })
    return () => {
      cancelled = true
    }
  }, [orderId, request, apply])

  useEffect(() => {
    const onVis = () => setVisible(document.visibilityState === 'visible')
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [])

  const poll = useCallback(async () => {
    try {
      apply(await getCodiCharge(request, orderId))
    } catch {
      // errores transitorios de red: se reintenta en el siguiente ciclo
    }
  }, [apply, orderId, request])

  useEffect(() => {
    if (phase !== 'pending' || !visible) return
    const t = window.setInterval(() => void poll(), POLL_MS)
    return () => window.clearInterval(t)
  }, [phase, visible, poll])

  const start = useCallback(async () => {
    setError(null)
    setPhase('creating')
    try {
      paidNotified.current = false
      apply(await createCodiCharge(request, orderId))
    } catch (err) {
      setPhase(charge && charge.status === 'expired' ? 'expired' : 'idle')
      setError(codiErrorMessage(err))
    }
  }, [apply, charge, orderId, request])

  /** Cobro por notificación CoDi al celular (10 dígitos). */
  const startPush = useCallback(
    async (phone: string) => {
      setError(null)
      setPhase('creating')
      try {
        paidNotified.current = false
        apply(await createCodiPush(request, orderId, phone))
      } catch (err) {
        setPhase(charge && charge.status === 'expired' ? 'expired' : 'idle')
        setError(codiErrorMessage(err))
      }
    },
    [apply, charge, orderId, request],
  )

  /** Se llama cuando el contador llega a 0: confirma una última vez con el servidor. */
  const markExpired = useCallback(async () => {
    await poll()
    setPhase((p) => (p === 'pending' ? 'expired' : p))
  }, [poll])

  return { charge, phase, error, start, startPush, markExpired, lastPhone4 }
}
