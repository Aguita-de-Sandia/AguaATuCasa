import { useEffect, useState } from 'react'
import { getPaymentsConfig, useApi } from '../api'
import type { PaymentsConfig } from '../types'

/** Mismo texto que el backend (core/config.py demo_message) por si la configuración aún no carga. */
export const DEMO_FALLBACK_MESSAGE =
  'En producción, cada pipa tiene su propia cuenta de pey y el pago de cada hogar llega directo a ella. Por ahora, solo con fines demostrativos, los cobros llegan a una única cuenta demo de pey (titular: Ramón).'

let cached: PaymentsConfig | null = null

/** Configuración de pagos (modo demo, tope de cobro, a quién llega). Se pide una vez por sesión. */
export function usePaymentsConfig(): PaymentsConfig | null {
  const { request } = useApi()
  const [config, setConfig] = useState<PaymentsConfig | null>(cached)

  useEffect(() => {
    if (cached) return
    let cancelled = false
    getPaymentsConfig(request)
      .then((c) => {
        cached = c
        if (!cancelled) setConfig(c)
      })
      .catch(() => {
        // sin configuración: el aviso se arma con lo que traiga el cobro
      })
    return () => {
      cancelled = true
    }
  }, [request])

  return config
}
