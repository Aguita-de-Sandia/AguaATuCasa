import { ApiError } from '../api'
import type { Penalties } from '../types'

export function blockedUntilDate(p: Penalties | null | undefined): Date | null {
  if (!p?.blocked_until) return null
  const d = new Date(p.blocked_until)
  return Number.isFinite(d.getTime()) && d.getTime() > Date.now() ? d : null
}

export function formatBlockedDate(iso: string | Date): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso
  return d.toLocaleDateString('es-MX', { day: 'numeric', month: 'long' })
}

/** Mensaje claro para 403 client_blocked (incluye la fecha de desbloqueo). */
export function clientBlockedMessage(err: unknown): string | null {
  if (!(err instanceof ApiError) || err.code !== 'client_blocked') return null
  const until = err.details?.blocked_until
  return typeof until === 'string' && Number.isFinite(Date.parse(until))
    ? `No puedes crear pedidos hasta el ${formatBlockedDate(until)} por cancelar dos pedidos con contrato firmado en 30 días.`
    : err.message
}
