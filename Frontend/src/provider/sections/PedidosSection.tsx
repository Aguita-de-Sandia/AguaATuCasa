import { useState } from 'react'
import { useApi } from '../../api'
import { markRefundDone, mxn, rejectOrder, type ProviderOrderRow } from '../../api/provider'
import { AcceptContractDialog } from '../../components/provider/AcceptContractDialog'
import { CancelOrderDialog } from '../../components/provider/CancelOrderDialog'
import { ModalDialog } from '../../components/provider/ModalDialog'
import { ProviderOrderCard } from '../../components/provider/ProviderOrderCard'
import { useProviderOrders } from '../../hooks/useProviderOrders'
import { providerErrorMessage } from '../errors'
import { Notice, SectionFrame } from '../SectionFrame'

export function PedidosSection() {
  const { request } = useApi()
  const { orders, contracts, loading, error, reload } = useProviderOrders()
  const [message, setMessage] = useState<string | null>(null)
  const [accepting, setAccepting] = useState<ProviderOrderRow | null>(null)
  const [cancelling, setCancelling] = useState<ProviderOrderRow | null>(null)
  const [rejecting, setRejecting] = useState<ProviderOrderRow | null>(null)
  const [rejectReason, setRejectReason] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)

  async function refundDone(order: ProviderOrderRow, memberId: string | number) {
    setBusyId(order.id)
    setMessage(null)
    try {
      await markRefundDone(request, order.id, memberId)
      setMessage('Reembolso marcado como hecho.')
      await reload()
    } catch (err) {
      setMessage(providerErrorMessage(err, 'No se pudo marcar el reembolso.'))
    } finally {
      setBusyId(null)
    }
  }

  async function confirmReject() {
    if (!rejecting) return
    const order = rejecting
    setBusyId(order.id)
    setMessage(null)
    try {
      await rejectOrder(request, order.id, rejectReason.trim() || 'sin motivo')
      setMessage(`Rechazaste el pedido ${order.zone}. No hay costo ni sanción; el cliente podrá buscar otra pipa.`)
      setRejecting(null)
      setRejectReason('')
      await reload()
    } catch (err) {
      setMessage(providerErrorMessage(err, 'No se pudo rechazar el pedido.'))
      setRejecting(null)
    } finally {
      setBusyId(null)
    }
  }

  return (
    <SectionFrame
      title="Pedidos"
      subtitle="Acepta o rechaza los pedidos nuevos. Cuando aceptas, el cliente firma el contrato y paga; la pipa sale con el pago al 100 %."
    >
      {(message || error) && <Notice>{message ?? error}</Notice>}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {loading ? (
          <p className="rounded-2xl border border-line bg-surface-raised p-6 text-center text-sm text-ink-subtle">
            Cargando pedidos...
          </p>
        ) : orders.length === 0 ? (
          <p className="rounded-2xl border border-line bg-surface-raised p-8 text-center text-sm text-ink-muted">
            Aún no tienes pedidos. Cuando un cliente te elija o le ofertes a una solicitud, aparecerá aquí.
          </p>
        ) : (
          <ul className="grid gap-3 @3xl:grid-cols-2">
            {orders.map((o) => (
              <ProviderOrderCard
                key={o.id}
                order={o}
                contract={contracts[o.id]}
                busy={busyId === o.id}
                onAccept={() => setAccepting(o)}
                onReject={() => setRejecting(o)}
                onCancel={() => setCancelling(o)}
                onRefundDone={(m) => void refundDone(o, m)}
              />
            ))}
          </ul>
        )}
      </div>

      <AcceptContractDialog
        order={accepting}
        onClose={() => setAccepting(null)}
        onAccepted={(o) => {
          setMessage(`Pedido ${o.zone} aceptado. Ahora el cliente firma el contrato y paga; te avisamos en esta lista.`)
          void reload()
        }}
        onError={(msg) => {
          setMessage(msg)
          void reload()
        }}
      />
      <ModalDialog open={rejecting !== null} onClose={() => setRejecting(null)} title="Rechazar pedido">
        {rejecting && (
          <div className="space-y-3 text-sm">
            <p className="text-ink-muted">
              {rejecting.zone} · {rejecting.liters.toLocaleString('es-MX')} L · {mxn(rejecting.total_mxn)} MXN
            </p>
            <p className="rounded-xl bg-surface-sunken px-3 py-2 text-xs text-ink-muted">
              Sin costo ni sanción: todavía no hay contrato. El cliente verá que rechazaste y podrá buscar otra pipa.
            </p>
            <label className="block text-xs font-bold text-ink">
              Motivo (opcional)
              <textarea
                rows={2}
                maxLength={300}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                className="mt-1 w-full rounded-xl border border-line-strong bg-surface-raised px-3 py-2 text-sm font-normal"
              />
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejecting(null)}
                className="rounded-xl border border-line px-4 py-2 text-xs font-bold text-ink-muted hover:bg-surface-sunken"
              >
                Volver
              </button>
              <button
                type="button"
                disabled={busyId === rejecting.id}
                onClick={() => void confirmReject()}
                className="rounded-xl bg-error px-4 py-2 text-xs font-bold text-white hover:bg-error/90 disabled:opacity-50"
              >
                Rechazar pedido
              </button>
            </div>
          </div>
        )}
      </ModalDialog>
      <CancelOrderDialog
        order={cancelling}
        onClose={() => setCancelling(null)}
        onCancelled={(o, penalty) => {
          setMessage(`Cancelaste el pedido ${o.zone}. Amonestación: ${mxn(penalty)}. Registra los reembolsos pendientes.`)
          void reload()
        }}
        onError={(msg) => setMessage(msg)}
      />
    </SectionFrame>
  )
}
