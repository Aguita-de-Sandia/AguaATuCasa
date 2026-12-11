import { AlertTriangle } from 'lucide-react'
import { useAppAuth } from '../../context/authState'
import { blockedUntilDate, formatBlockedDate } from '../../lib/penalties'

/** Aviso de amonestaciones pendientes o bloqueo temporal (GET /api/me → penalties). */
export function PenaltyBanner() {
  const { me } = useAppAuth()
  const p = me?.penalties
  const blocked = blockedUntilDate(p)
  const pending = (p?.pending_count ?? 0) > 0
  if (!blocked && !pending) return null

  return (
    <div
      role="status"
      className="flex items-start gap-2 rounded-xl border border-ambar-500/50 bg-ambar-50 p-3 text-xs text-ink"
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-ambar-500" aria-hidden />
      <div className="space-y-0.5">
        {blocked && (
          <p className="font-bold">
            No puedes crear pedidos hasta el {formatBlockedDate(blocked)}: acumulaste cancelaciones
            con amonestación.
          </p>
        )}
        {pending && p && (
          <p>
            Tienes {p.pending_count} {p.pending_count === 1 ? 'amonestación pendiente' : 'amonestaciones pendientes'}{' '}
            por <strong>${p.pending_total.toLocaleString('es-MX')} MXN</strong>. No se cobra desde
            la plataforma; se descuenta de tu próximo reembolso.
          </p>
        )}
      </div>
    </div>
  )
}
