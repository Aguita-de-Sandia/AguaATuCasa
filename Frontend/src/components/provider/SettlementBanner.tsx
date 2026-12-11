import { AlertTriangle, Clock } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { fechaCorta, mxn } from '../../api/provider'
import type { Penalties } from '../../types'

const TWO_DAYS = 2 * 86400000

/** Aviso del pipero: suspendida por adeudo, o liquidación que vence en 2 días o menos (GET /api/me → penalties). */
export function SettlementBanner({ penalties }: { penalties: Penalties | null | undefined }) {
  const [now] = useState(() => Date.now())
  if (!penalties) return null
  const due = penalties.next_due_at ? Date.parse(penalties.next_due_at) : NaN
  const soon = Number.isFinite(due) && due - now <= TWO_DAYS && due > now

  if (penalties.suspended) {
    return (
      <Link
        to="/proveedor/cuenta"
        role="alert"
        className="flex items-start gap-2 rounded-xl border-2 border-error/50 bg-error/10 px-4 py-3 text-xs text-ink hover:bg-error/15"
      >
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-error" aria-hidden />
        <span>
          <strong className="block text-sm text-error">Tu pipa está suspendida por adeudo</strong>
          Debes {mxn(penalties.overdue_total ?? 0)} de tu liquidación semanal. No recibes solicitudes nuevas hasta que la
          pagues y la reportes en Cuenta, en &quot;Liquidaciones&quot;. Tus pedidos ya aceptados siguen su curso.
        </span>
      </Link>
    )
  }
  if (soon) {
    return (
      <Link
        to="/proveedor/cuenta"
        role="status"
        className="flex items-start gap-2 rounded-xl border border-ambar-500/50 bg-ambar-50 px-4 py-3 text-xs text-ink hover:bg-ambar-50/70"
      >
        <Clock className="mt-0.5 h-4 w-4 shrink-0 text-ambar-500" aria-hidden />
        <span>
          <strong className="block text-sm">Tu liquidación semanal vence el {fechaCorta(penalties.next_due_at)}</strong>
          Págala y repórtala en Cuenta para no quedar suspendida por adeudo.
        </span>
      </Link>
    )
  }
  return null
}
