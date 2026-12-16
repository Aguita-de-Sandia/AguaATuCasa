import { ArrowRight, Ban, CheckCircle2, MapPin, Truck } from 'lucide-react'
import { Link } from 'react-router-dom'
import { mxn, refundsOf, type ContractInfo, type ProviderOrderRow } from '../../api/provider'
import type { OrderStatus } from '../../types'
import { StatusBadge } from '../StatusBadge'

type Tone = 'slate' | 'sky' | 'emerald' | 'amber' | 'rose' | 'indigo'

const ORDER_STATUS: Record<OrderStatus, { label: string; tone: Tone }> = {
  draft: { label: 'Borrador', tone: 'slate' },
  confirmed: { label: 'Por ofertar', tone: 'slate' },
  negotiating: { label: 'Negociando', tone: 'amber' },
  no_offer: { label: 'Sin oferta', tone: 'slate' },
  offer_ready: { label: 'Por aceptar', tone: 'sky' },
  funding: { label: 'Fondeando', tone: 'amber' },
  funded: { label: 'Fondeado', tone: 'emerald' },
  delivering: { label: 'En entrega', tone: 'sky' },
  completed: { label: 'Completado', tone: 'emerald' },
  disputed: { label: 'En disputa', tone: 'indigo' },
  cancelled: { label: 'Cancelado', tone: 'rose' },
}

const PHASE: Record<string, string> = {
  firmado: 'Contrato firmado',
  en_camino: 'En camino',
  entregado: 'Entregado',
  cancelado: 'Cancelado',
}

interface Props {
  order: ProviderOrderRow
  contract?: ContractInfo
  busy: boolean
  onAccept: () => void
  onReject: () => void
  onCancel: () => void
  onRefundDone: (memberId: string | number) => void
}

export function ProviderOrderCard({ order, contract, busy, onAccept, onReject, onCancel, onRefundDone }: Props) {
  const pct =
    order.funding.total > 0
      ? Math.min(100, Math.round((order.funding.confirmed / order.funding.total) * 100))
      : 0
  const st = ORDER_STATUS[order.status] ?? ORDER_STATUS.draft
  const folio = contract?.contract?.folio ?? order.contract_folio ?? null
  const signed = contract?.signed ?? order.contract_signed ?? false
  const canCancel = signed && (contract?.phase === 'firmado' || contract?.phase === 'en_camino') && order.status !== 'cancelled'
  const canReject = order.status === 'offer_ready' && !signed
  const refunds = refundsOf(order)
  const pending = refunds.filter((r) => r.refund_status === 'pendiente')

  return (
    <li className="space-y-3 rounded-2xl border border-line bg-surface-raised p-3.5 shadow-2xs">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="truncate text-base font-extrabold text-ink">{order.zone || 'Pedido'}</h3>
            {folio && signed && <StatusBadge tone="emerald">{folio}</StatusBadge>}
            <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
            <StatusBadge tone={pct >= 100 ? 'emerald' : 'amber'}>
              {pct >= 100 ? 'Fondeado 100%' : `Fondeo ${pct}%`}
            </StatusBadge>
          </div>
          <p className="mt-1 flex items-center gap-1.5 text-xs text-ink-muted">
            <MapPin className="h-3.5 w-3.5 shrink-0 text-ink-subtle" aria-hidden />
            <span className="truncate">
              {order.liters.toLocaleString('es-MX')} L · {order.members_count} casa(s) · {order.schedule}
            </span>
          </p>
          {signed && contract && (
            <p className="nota mt-0.5 text-ink-subtle">
              {PHASE[contract.phase] ?? contract.phase} · precio fijo v{order.version}
            </p>
          )}
        </div>
        <div className="shrink-0 text-right">
          <p className="cifra-md text-ink">{mxn(order.total_mxn)}</p>
          <p className="nota text-ink-subtle">Cobrado {mxn(order.funding.confirmed)}</p>
        </div>
      </div>

      {order.cancellation && (
        <p className="rounded-lg bg-error/10 px-3 py-1.5 text-xs font-semibold text-error">
          {order.cancellation.by === 'provider' && order.cancellation.phase === 'sin_contrato' ? 'Rechazado por ti' : `Cancelado por ${order.cancellation.by === 'provider' ? 'ti' : 'el cliente'}`}
          {order.cancellation.penalty > 0 ? ` · amonestación ${mxn(order.cancellation.penalty)}` : ''}
        </p>
      )}

      {refunds.length > 0 && (
        <div className="rounded-xl border border-ambar-500/40 bg-ambar-50 p-2.5">
          <p className="text-xs font-bold text-pendiente">
            Reembolsos a hogares ({pending.length} pendiente{pending.length === 1 ? '' : 's'})
          </p>
          <ul className="mt-1 space-y-1">
            {refunds.map((r) => (
              <li key={r.member_id} className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink">
                <span>
                  {r.name ?? `Hogar ${r.member_id}`}: <strong>{mxn(r.refund_due)}</strong>
                </span>
                {r.refund_status === 'hecho' ? (
                  <StatusBadge tone="emerald">Hecho</StatusBadge>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onRefundDone(r.member_id)}
                    className="rounded-lg bg-turquesa-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-turquesa-700 disabled:opacity-50"
                  >
                    Marcar reembolso hecho
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2.5">
        {canReject && (
          <button
            type="button"
            disabled={busy}
            onClick={onReject}
            className="inline-flex items-center gap-1.5 rounded-xl border border-error/40 bg-surface-raised px-3.5 py-2 text-xs font-bold text-error hover:bg-error/10 disabled:opacity-50"
          >
            <Ban className="h-4 w-4" aria-hidden />
            Rechazar
          </button>
        )}
        {order.status !== 'cancelled' && (
          <button
            type="button"
            disabled={order.provider_accepted || busy}
            onClick={onAccept}
            className="inline-flex items-center gap-1.5 rounded-xl bg-aceptado px-3.5 py-2 text-xs font-bold text-white hover:bg-aceptado/90 disabled:opacity-50"
          >
            <CheckCircle2 className="h-4 w-4" aria-hidden />
            {order.provider_accepted ? 'Aceptado: esperando la firma del cliente' : 'Aceptar pedido'}
          </button>
        )}
        {order.status !== 'cancelled' && (
          <Link
            to={`/proveedor/pedido/${order.id}`}
            className="inline-flex items-center gap-1.5 rounded-xl bg-turquesa-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-turquesa-700"
          >
            <Truck className="h-4 w-4" aria-hidden />
            Entregas por casa
            <ArrowRight className="h-3.5 w-3.5" aria-hidden />
          </Link>
        )}
        {canCancel && (
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="inline-flex items-center gap-1.5 rounded-xl border border-error/40 bg-surface-raised px-3.5 py-2 text-xs font-bold text-error hover:bg-error/10 disabled:opacity-50"
          >
            <Ban className="h-4 w-4" aria-hidden />
            Cancelar pedido
          </button>
        )}
      </div>
    </li>
  )
}
