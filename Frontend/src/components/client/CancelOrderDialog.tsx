import { useEffect, useId, useState } from 'react'
import { useApi } from '../../api'
import type { CancelQuote, ContractResponse, Order } from '../../types'
import { Dialog } from '../Dialog'

const mxn = (n: number) => `$${n.toLocaleString('es-MX')} MXN`

/** Cifras exactas de la fase actual: qué te devuelven, qué se queda la pipa y si cuenta como cancelación. */
function QuoteSummary({ q }: { q: CancelQuote }) {
  const count = q.cancel_count ?? 1
  const limit = q.block_limit ?? 2
  const paid = q.paid_total ?? 0
  let headline: string
  let detail: string
  if (q.penalty > 0) {
    headline = `Te devolvemos ${mxn(q.refund)}; la pipa se queda ${mxn(q.penalty)} ${
      q.phase === 'en_camino' ? 'por el traslado' : 'por su tiempo'
    }.`
    detail =
      'Esa cantidad se descuenta de tu reembolso (con varios hogares, en proporción a lo que pagó cada uno): ' +
      'no te cobramos nada aparte ni queda como deuda.'
  } else if (q.late) {
    headline = `Cancelas gratis: te devolvemos ${mxn(q.refund)}.`
    detail = 'La pipa lleva más de 60 minutos de retraso; la amonestación se carga a la pipa.'
  } else if (q.phase !== 'sin_contrato' && !q.funded) {
    headline =
      paid > 0
        ? `Sin costo y sin sanción. Quien ya pagó recibe el 100 % (${mxn(q.refund)}).`
        : 'Sin costo y sin sanción: aún no habían pagado.'
    detail = 'El viaje se confirma hasta que el pedido está pagado completo; por eso no cuenta como cancelación.'
  } else {
    headline = 'Sin costo: todavía no hay contrato firmado.'
    detail = ''
  }
  return (
    <div className="space-y-2">
      <p className={`rounded-xl p-3 text-sm font-bold text-ink ${q.penalty > 0 ? 'bg-error/10' : 'bg-aceptado/10'}`}>
        {headline}
      </p>
      {detail && <p className="text-xs text-ink-muted">{detail}</p>}
      {q.counts_toward_block && (
        <p
          className={`rounded-xl p-2.5 text-xs ${
            count >= limit ? 'bg-ambar-50 font-bold text-pendiente' : 'bg-surface text-ink-muted'
          }`}
        >
          Cuenta como cancelación {Math.min(count, limit)} de {limit} en 30 días.
          {count >= limit
            ? ' Con esta no podrás crear pedidos por 7 días.'
            : ` Con ${limit} no podrás crear pedidos por 7 días.`}
        </p>
      )}
      {q.penalty > 0 && q.refund > 0 && (
        <p className="text-xs text-ink-muted">El reembolso lo hace la pipa a cada hogar; lo verás como pendiente hasta que lo marque.</p>
      )}
    </div>
  )
}

function CancelBody({
  orderId,
  onCancelled,
  onClose,
}: {
  orderId: string
  onCancelled: (o: Order) => void
  onClose: () => void
}) {
  const { request } = useApi()
  const [data, setData] = useState<ContractResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const reasonId = useId()

  useEffect(() => {
    let cancelled = false
    request<ContractResponse>(`/api/orders/${orderId}/contract`)
      .then((r) => {
        if (!cancelled) setData(r)
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'No se pudo calcular el costo.')
      })
    return () => {
      cancelled = true
    }
  }, [orderId, request])

  const q = data?.cancel_quote.client

  async function confirm() {
    setBusy(true)
    setError(null)
    try {
      // El backend responde { order, cancellation }; se acepta también un Order solo.
      const res = await request<{ order?: Order } & Order>(`/api/orders/${orderId}/cancel`, {
        method: 'POST',
        body: { reason: reason.trim() || undefined },
      })
      onCancelled(res.order ?? res)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cancelar el pedido.')
      setBusy(false)
    }
  }

  return (
    <>
      {!data && !error && <p className="text-sm text-ink-subtle">Calculando el costo de cancelar...</p>}

      {q && (
        <div className="space-y-2">
          {!q.allowed ? (
            <p className="rounded-xl bg-surface p-3 text-sm text-ink">{q.explanation}</p>
          ) : (
            <>
              <QuoteSummary q={q} />
              <div>
                <label htmlFor={reasonId} className="etiqueta text-ink-muted">
                  Motivo (opcional)
                </label>
                <input
                  id={reasonId}
                  type="text"
                  maxLength={200}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="min-h-11 mt-1 w-full rounded-xl border border-line-strong bg-surface-raised px-3 py-2.5 text-sm"
                />
              </div>
            </>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="text-xs font-bold text-error">
          {error}
        </p>
      )}

      <div className="flex flex-wrap justify-end gap-2 pt-1">
        <button
          type="button"
          onClick={onClose}
          className="rounded-xl border border-line px-4 py-2 text-xs font-bold text-ink-muted hover:bg-surface"
        >
          Mantener pedido
        </button>
        {q?.allowed && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void confirm()}
            className="rounded-xl bg-error px-4 py-2 text-xs font-bold text-white hover:bg-error/90 disabled:opacity-50"
          >
            {busy ? 'Cancelando...' : 'Sí, cancelar pedido'}
          </button>
        )}
      </div>
    </>
  )
}

/** Confirmación de cancelación con la amonestación que aplicaría ahora (cancel_quote.client). */
export function CancelOrderDialog({
  open,
  orderId,
  onCancelled,
  onClose,
}: {
  open: boolean
  orderId: string
  onCancelled: (o: Order) => void
  onClose: () => void
}) {
  return (
    <Dialog open={open} onClose={onClose} title="¿Cancelar este pedido?">
      <CancelBody orderId={orderId} onCancelled={onCancelled} onClose={onClose} />
    </Dialog>
  )
}
