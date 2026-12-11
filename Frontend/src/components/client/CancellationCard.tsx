import { Ban } from 'lucide-react'
import type { Member, Order } from '../../types'
import { StatusBadge } from '../StatusBadge'

const mxn = (n: number) => `$${n.toLocaleString('es-MX')} MXN`

/** Pedido cancelado: quién, cuándo, amonestación y estado de mi reembolso. */
export function CancellationCard({ order, me }: { order: Order; me?: Member }) {
  const c = order.cancellation
  const byClient = c?.by === 'client'
  return (
    <section className="rounded-2xl border border-error/30 bg-error/5 p-4">
      <div className="flex items-center gap-2">
        <Ban className="h-4 w-4 text-error" aria-hidden />
        <h2 className="titulo-md text-ink">Pedido cancelado</h2>
      </div>
      {c ? (
        <div className="mt-2 space-y-1 text-xs text-ink">
          <p>
            Lo canceló {byClient ? 'el organizador del pedido' : 'la pipa'}
            {c.reason ? ` · Motivo: “${c.reason}”` : ''}.
          </p>
          <p>
            Amonestación: <strong>{c.penalty > 0 ? mxn(c.penalty) : 'sin costo'}</strong> · Reembolso
            total: <strong>{mxn(c.refund_total)}</strong>
          </p>
        </div>
      ) : (
        <p className="mt-2 text-xs text-ink-muted">Se canceló sin costo: no había contrato firmado.</p>
      )}
      {me && me.refund_due != null && me.refund_due > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-surface-raised p-2.5 text-xs">
          <span>
            Tu reembolso: <strong>{mxn(me.refund_due)}</strong>
          </span>
          <StatusBadge tone={me.refund_status === 'hecho' ? 'emerald' : 'amber'}>
            {me.refund_status === 'hecho' ? 'Reembolsado' : 'Pendiente: lo hace la pipa'}
          </StatusBadge>
        </div>
      )}
    </section>
  )
}
