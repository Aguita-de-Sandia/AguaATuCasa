import { useState } from 'react'
import { useApi } from '../../api'
import { markRefundDone, mxn, type ProviderOrderRow } from '../../api/provider'
import { AcceptContractDialog } from '../../components/provider/AcceptContractDialog'
import { CancelOrderDialog } from '../../components/provider/CancelOrderDialog'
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

  return (
    <SectionFrame
      title="Pedidos"
      subtitle="Acepta la misma versión que los compradores y verifica el fondeo al 100 % antes de salir."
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
          setMessage(`Pedido ${o.zone} (v${o.version}) aceptado. Si todos aceptaron, el contrato queda firmado.`)
          void reload()
        }}
        onError={(msg) => {
          setMessage(msg)
          void reload()
        }}
      />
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
