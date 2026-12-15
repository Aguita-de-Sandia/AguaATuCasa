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
          {byClient && c.penalty > 0 && c.penalty_status !== 'pendiente' && (
            <p>
              Se descontó <strong>{mxn(c.penalty)}</strong> de los reembolsos y la pipa se los quedó por su
              tiempo y traslado. Reembolso total a los hogares: <strong>{mxn(c.refund_total)}</strong>.
            </p>
          )}
          {byClient && !(c.penalty > 0 && c.penalty_status !== 'pendiente') && (
            <p>
              {c.phase === 'retraso'
                ? 'Cancelación gratis por el retraso de la pipa.'
                : 'Sin costo y sin sanción: el pedido aún no estaba pagado por completo, así que el viaje no estaba confirmado.'}{' '}
              {c.refund_total > 0 ? (
                <>
                  Reembolso total: <strong>{mxn(c.refund_total)}</strong>.
                </>
              ) : (
                'No hay nada que reembolsar.'
              )}
            </p>
          )}
          {!byClient && (
            <p>
              Reembolso del 100 % a los hogares que pagaron: <strong>{mxn(c.refund_total)}</strong>. La pipa
              {c.penalty > 0
                ? ` recibe un strike y su amonestación de ${mxn(c.penalty)} se suma a su liquidación semanal con la plataforma; tú no pagas nada.`
                : ' no recibe sanción: el pedido aún no estaba pagado por completo, así que el viaje no estaba confirmado.'}
            </p>
          )}
        </div>
      ) : (
        <p className="mt-2 text-xs text-ink-muted">
          {order.cancel_reason === 'demo_cleanup'
            ? 'Pedido de prueba cerrado por el equipo para dejar limpia la cuenta de demostración. Se canceló sin costo y no se cobró nada.'
            : order.contract_signed
              ? 'Se canceló sin costo: nadie había pagado todavía, así que el viaje no estaba confirmado.'
              : 'Se canceló sin costo: no había contrato firmado.'}
        </p>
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
