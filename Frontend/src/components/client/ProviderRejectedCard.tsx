import { Loader2, Search, XCircle } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { searchAnotherPipa, fundingErrorMessage, useApi } from '../../api'
import { deliveryLabel } from '../../lib/funding'
import { mxn } from '../../lib/format'
import type { Order } from '../../types'

/**
 * La pipa rechazó el pedido (sin costo para nadie). «Buscar otra pipa» clona la solicitud con la misma
 * ubicación, litros, tipo de agua, horario y precio y la abre a las demás pipas: no hay que volver a llenar nada.
 */
export function ProviderRejectedCard({
  order,
  isOrganizer,
  onNewOrder,
}: {
  order: Order
  isOrganizer: boolean
  onNewOrder: (o: Order) => void
}) {
  const { request } = useApi()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const name = order.provider_name ?? order.offer?.provider.name ?? 'La pipa'
  const reason = order.cancellation?.reason && order.cancellation.reason !== 'sin motivo' ? order.cancellation.reason : null
  const price = order.offer?.total_mxn ?? order.max_budget

  async function search() {
    setBusy(true)
    setError(null)
    try {
      onNewOrder(await searchAnotherPipa(request, order.id))
    } catch (err) {
      setError(fundingErrorMessage(err, 'No se pudo buscar otra pipa.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-live="polite" className="rounded-2xl border border-error/30 bg-error/5 p-4">
      <div className="flex items-start gap-2.5">
        <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-error" aria-hidden />
        <div className="min-w-0">
          <h2 className="titulo-lg text-ink">{name} rechazó tu pedido</h2>
          {reason && <p className="mt-1 text-sm text-ink-muted">Motivo: “{reason}”</p>}
        </div>
      </div>
      <p className="mt-2 text-sm text-ink-muted">
        {order.liters.toLocaleString('es-MX')} L · entrega {deliveryLabel(order)} · ${mxn(price)} MXN. No se cobró nada y nadie
        fue sancionado. El pedido queda en tu historial como rechazado.
      </p>
      {isOrganizer && order.can_search_another && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void search()}
          className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-turquesa-600 px-4 py-3 text-sm font-bold text-white shadow-2xs hover:bg-turquesa-700 active:bg-turquesa-800 disabled:opacity-50 sm:w-auto"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Search className="h-4 w-4" aria-hidden />}
          {busy ? 'Buscando…' : 'Buscar otra pipa'}
        </button>
      )}
      {isOrganizer && !order.can_search_another && (
        <p className="mt-3 text-xs text-ink-subtle">
          Ya buscaste otra pipa con este pedido.{' '}
          <Link to="/mis-pedidos" className="font-bold text-turquesa-700 underline">
            Ver mis pedidos
          </Link>
        </p>
      )}
      {isOrganizer && order.can_search_another && (
        <p className="mt-2 text-xs text-ink-subtle">
          Usamos la misma ubicación, litros, tipo de agua, horario y el precio de este pedido; las demás pipas cercanas
          podrán aceptarlo.
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-xs font-semibold text-error">
          {error}
        </p>
      )}
    </section>
  )
}
