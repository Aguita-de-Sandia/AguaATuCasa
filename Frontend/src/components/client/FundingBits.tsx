import { Ban, CalendarClock, Hourglass, RotateCcw } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { ContractStatus, Member, Order } from '../../types'
import { StatusBadge } from '../StatusBadge'
import { deliveryLabel, formatRemaining, secondsToFunding, useNowMs } from '../../lib/funding'

const mxn = (n: number) => `$${n.toLocaleString('es-MX')} MXN`

/** Texto "Quedan 5 h 12 min para juntar el pago" con tono ámbar a menos de 1 h. */
export function FundingCountdown({ order, className = '' }: { order: Order; className?: string }) {
  const now = useNowMs()
  const secs = secondsToFunding(order, now)
  if (secs === null) return null
  const urgent = secs < 3600
  return (
    <span
      className={`inline-flex items-center gap-1.5 font-bold ${urgent ? 'text-pendiente' : 'text-ink-muted'} ${className}`}
    >
      <Hourglass className="h-3.5 w-3.5 shrink-0" aria-hidden />
      {secs === 0
        ? 'El plazo para juntar el pago venció'
        : `${secs < 60 ? 'Queda' : 'Quedan'} ${formatRemaining(secs)} para juntar el pago`}
    </span>
  )
}

/** Chip del estado de la solicitud: esperando respuesta de la pipa, aceptado o rechazado; después, el del contrato. */
export function RequestStateChip({ order, contractStatus }: { order: Order; contractStatus?: ContractStatus | null }) {
  if (order.provider_response === 'rejected') return <StatusBadge tone="rose">Rechazado</StatusBadge>
  if (order.provider_response === 'pending') return <StatusBadge tone="amber">Esperando respuesta</StatusBadge>
  if (order.provider_response === 'accepted' && (contractStatus ?? order.contract_status) === 'pendiente_firma') {
    return <StatusBadge tone="emerald">Aceptado</StatusBadge>
  }
  return <ContractStatusChip status={contractStatus ?? order.contract_status} />
}

/** Chip pequeño del estado del contrato. */
export function ContractStatusChip({ status }: { status?: ContractStatus | null }) {
  if (!status) return null
  const map: Record<ContractStatus, { text: string; tone: 'slate' | 'amber' | 'emerald' | 'rose' }> = {
    pendiente_firma: { text: 'Sin firmar', tone: 'slate' },
    firmado_pendiente_pago: { text: 'Firmado · falta pagar', tone: 'amber' },
    vigente: { text: 'Contrato vigente', tone: 'emerald' },
    cancelado: { text: 'Cancelado', tone: 'rose' },
  }
  const { text, tone } = map[status]
  return <StatusBadge tone={tone}>{text}</StatusBadge>
}

/** Cuándo se entrega, solo lectura: se decidió antes de pedir y la pipa ya lo aceptó con el pedido. */
export function DeliveryLine({ order }: { order: Order }) {
  return (
    <p className="flex items-center gap-2 text-xs text-ink-muted">
      <CalendarClock className="h-4 w-4 shrink-0 text-turquesa-600" aria-hidden />
      <span>
        Entrega: <strong className="text-ink">{deliveryLabel(order)}</strong>
      </span>
    </p>
  )
}

/** Pedido cancelado porque no se juntó el pago a tiempo: sin sanciones y con reembolso. */
export function FundingExpiredCard({ me }: { me?: Member }) {
  const refunded = me?.payment_status === 'refunded' || me?.refund_status === 'hecho'
  const paidMine = me?.payment_status === 'confirmed' || (me?.refund_due ?? 0) > 0
  return (
    <section className="rounded-2xl border border-line bg-surface-raised p-4">
      <div className="flex items-center gap-2">
        <Ban className="h-4 w-4 text-ink-muted" aria-hidden />
        <h2 className="titulo-md text-ink">Pedido cancelado</h2>
      </div>
      <p className="mt-2 text-sm text-ink-muted">
        No se juntó el pago a tiempo. Nadie fue sancionado y se devuelve lo pagado.
      </p>
      {(refunded || paidMine) && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-surface p-2.5 text-xs">
          <span>
            Tu reembolso
            {me?.refund_due ? (
              <>
                : <strong>{mxn(me.refund_due)}</strong>
              </>
            ) : null}
          </span>
          <StatusBadge tone={refunded ? 'emerald' : 'amber'}>{refunded ? 'Reembolsado' : 'Pendiente de devolución'}</StatusBadge>
        </div>
      )}
      {!refunded && !paidMine && <p className="mt-2 text-xs text-ink-subtle">No pagaste nada, así que no hay nada que devolver.</p>}
      <Link
        to="/pedir"
        className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-turquesa-600 px-4 py-3 text-sm font-bold text-white hover:bg-turquesa-700 sm:w-auto"
      >
        <RotateCcw className="h-4 w-4" aria-hidden />
        Pedir de nuevo
      </Link>
    </section>
  )
}
