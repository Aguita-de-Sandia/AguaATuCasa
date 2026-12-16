import { useEffect, useState } from 'react'
import type { Order } from '../types'

/** Reloj local que se actualiza cada `everyMs` (para cuentas regresivas). */
export function useNowMs(everyMs = 15000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), everyMs)
    return () => window.clearInterval(t)
  }, [everyMs])
  return now
}

/** Segundos que faltan para juntar el pago (null si el pedido no tiene plazo). */
export function secondsToFunding(order: Order, nowMs: number): number | null {
  if (order.funding_deadline_ms == null || Number.isNaN(order.funding_deadline_ms)) return null
  return Math.max(0, Math.floor((order.funding_deadline_ms - nowMs) / 1000))
}

/** "5 h 12 min", "42 min", "menos de 1 min". */
export function formatRemaining(seconds: number): string {
  const totalMin = Math.floor(seconds / 60)
  if (totalMin < 1) return 'menos de 1 min'
  const h = Math.floor(totalMin / 60)
  const m = totalMin % 60
  if (h === 0) return `${m} min`
  if (h >= 24) {
    const d = Math.floor(h / 24)
    return `${d} d ${h % 24} h`
  }
  return `${h} h ${String(m).padStart(2, '0')} min`
}

/** Frase del plazo para pagar, ya automático: 30 min si es lo antes posible; la mitad del tiempo que falta si es con cita. */
export function fundingWindowText(scheduledAtIso: string | null, nowMs: number): string {
  if (!scheduledAtIso) return 'tienes 30 min para pagar'
  const leftS = (new Date(scheduledAtIso).getTime() - nowMs) / 1000
  if (!Number.isFinite(leftS)) return 'tienes la mitad del tiempo que falta para la entrega para pagar'
  const secs = Math.min(Math.max(leftS, 0), Math.max(30 * 60, leftS / 2))
  return `tienes la mitad del tiempo que falta para la entrega para pagar (hoy serían unas ${formatRemaining(secs)})`
}

/** ¿El pedido sigue esperando que se junte el pago? */
export function isPendingFunding(order: Order): boolean {
  return (
    order.funding_deadline_ms != null &&
    order.status !== 'cancelled' &&
    ['offer_ready', 'funding'].includes(order.status)
  )
}

const pad = (n: number) => String(n).padStart(2, '0')

/** Valor para <input type="datetime-local"> (hora local). */
export function toLocalInput(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function fmtWhen(iso: string | null | undefined): string {
  if (!iso) return ''
  return new Date(iso).toLocaleString('es-MX', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** Cuándo se entrega, ya decidido al pedir ("lo antes posible" o "jue, 17 dic, 09:00"). */
export function deliveryLabel(order: Order): string {
  return order.delivery_mode === 'scheduled' && order.scheduled_at ? fmtWhen(order.scheduled_at) : 'lo antes posible'
}
