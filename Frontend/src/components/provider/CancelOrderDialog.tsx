import { TriangleAlert } from 'lucide-react'
import { providerErrorMessage } from '../../provider/errors'
import { useEffect, useId, useState } from 'react'
import { useApi } from '../../api'
import {
  cancelProviderOrder,
  getContract,
  mxn,
  type CancelQuote,
  type ProviderOrderRow,
} from '../../api/provider'
import { ModalDialog } from './ModalDialog'

interface Props {
  order: ProviderOrderRow | null
  onClose: () => void
  onCancelled: (order: ProviderOrderRow, penalty: number) => void
  onError: (message: string) => void
}

/** Cancelación de la pipa con contrato firmado: muestra la amonestación y pide el motivo (mín. 5). */
export function CancelOrderDialog({ order, onClose, onCancelled, onError }: Props) {
  const { request } = useApi()
  const [quote, setQuote] = useState<CancelQuote | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const reasonId = useId()
  const orderId = order?.id

  useEffect(() => {
    if (!orderId) return
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled) return
      setQuote(null)
      setLoadError(null)
      setReason('')
      getContract(request, orderId)
        .then((r) => !cancelled && setQuote(r.cancel_quote.provider))
        .catch((e) => !cancelled && setLoadError(e instanceof Error ? e.message : 'No se pudo calcular la amonestación.'))
    })
    return () => {
      cancelled = true
    }
  }, [orderId, request])

  const valid = reason.trim().length >= 5

  async function confirm() {
    if (!order || !valid || busy || !quote?.allowed) return
    setBusy(true)
    try {
      const r = await cancelProviderOrder(request, order.id, reason.trim())
      onCancelled(order, r.cancellation?.penalty ?? quote.penalty)
      onClose()
    } catch (err) {
      onError(providerErrorMessage(err, 'No se pudo cancelar el pedido.'))
      onClose()
    } finally {
      setBusy(false)
    }
  }

  return (
    <ModalDialog open={order !== null} onClose={onClose} title="Cancelar pedido">
      {order && (
        <div className="space-y-3 text-sm">
          <p className="text-ink-muted">
            {order.zone} · {order.liters.toLocaleString('es-MX')} L · {mxn(order.total_mxn)} MXN
            {order.contract_folio ? ` · ${order.contract_folio}` : ''}
          </p>
          {!quote && !loadError && <p className="text-ink-subtle">Calculando amonestación...</p>}
          {loadError && <p role="alert" className="text-xs font-semibold text-error">{loadError}</p>}
          {quote && (
            <div role="alert" className="space-y-1.5 rounded-xl border-2 border-error/40 bg-error/10 p-3 text-xs text-ink">
              <p className="flex items-center gap-1.5 text-sm font-extrabold text-error">
                <TriangleAlert className="h-4 w-4" aria-hidden />
                {!quote.allowed
                  ? 'Este pedido ya no se puede cancelar'
                  : quote.penalty > 0
                    ? `Amonestación: ${mxn(quote.penalty)}`
                    : 'Sin costo y sin sanción'}
              </p>
              <p>{quote.explanation}</p>
              {quote.allowed && (
                <>
                  {quote.refund > 0 && (
                    <p>
                      Debes reembolsar <strong>{mxn(quote.refund)}</strong> a los hogares que ya pagaron.
                    </p>
                  )}
                  {quote.penalty > 0 ? (
                    <p>
                      La amonestación de <strong>{mxn(quote.penalty)}</strong> se suma a tu liquidación semanal con la
                      plataforma, en la línea &quot;Amonestaciones&quot;. No se la quedan los clientes: financia el
                      soporte y la verificación de reportes. Si tu liquidación vence sin pagarse, quedas suspendida
                      por adeudo y dejas de recibir solicitudes nuevas.
                    </p>
                  ) : (
                    <p>
                      El pedido aún no está pagado por completo: el viaje no estaba confirmado, así que nadie
                      sufre sanción.
                    </p>
                  )}
                  {quote.strike && (
                    <p className="font-bold text-error">
                      Cancelar suma un strike a tu cuenta. Con varios strikes tu pipa entra en observación y deja de
                      aparecer en cotizaciones.
                    </p>
                  )}
                </>
              )}
            </div>
          )}
          <label htmlFor={reasonId} className="block text-xs font-bold text-ink">
            Motivo de la cancelación (mínimo 5 caracteres)
            <textarea
              id={reasonId}
              rows={3}
              required
              minLength={5}
              maxLength={300}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="mt-1 w-full rounded-xl border border-line-strong bg-surface-raised px-3 py-2 text-sm font-normal"
            />
          </label>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              autoFocus
              onClick={onClose}
              className="rounded-xl border border-line px-4 py-2 text-xs font-bold text-ink-muted hover:bg-surface-sunken"
            >
              Conservar pedido
            </button>
            <button
              type="button"
              disabled={!valid || busy || !quote?.allowed}
              onClick={() => void confirm()}
              className="rounded-xl bg-error px-4 py-2 text-xs font-bold text-white hover:bg-error/90 disabled:opacity-50"
            >
              {busy ? 'Cancelando...' : 'Cancelar pedido'}
            </button>
          </div>
        </div>
      )}
    </ModalDialog>
  )
}
