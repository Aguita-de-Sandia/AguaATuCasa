import { AlertTriangle } from 'lucide-react'
import { useAppAuth } from '../../context/authState'
import { blockedUntilDate, formatBlockedDate } from '../../lib/penalties'

/** Aviso de amonestaciones pendientes o bloqueo temporal (GET /api/me → penalties). */
export function PenaltyBanner() {
  const { me } = useAppAuth()
  const p = me?.penalties
  const blocked = blockedUntilDate(p)
  if (!blocked) return null

  return (
    <div
      role="status"
      className="flex items-start gap-2 rounded-xl border border-ambar-500/50 bg-ambar-50 p-3 text-xs text-ink"
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-ambar-500" aria-hidden />
      <div className="space-y-0.5">
        {blocked && (
          <p className="font-bold">
            No puedes crear pedidos hasta el {formatBlockedDate(blocked)}: cancelaste dos pedidos
            con contrato firmado en 30 días.
          </p>
        )}
      </div>
    </div>
  )
}
