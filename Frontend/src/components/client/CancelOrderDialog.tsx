import { useEffect, useId, useState } from 'react'
import { useApi } from '../../api'
import type { ContractResponse, Order } from '../../types'
import { Dialog } from '../Dialog'

const mxn = (n: number) => `$${n.toLocaleString('es-MX')} MXN`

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
      const updated = await request<Order>(`/api/orders/${orderId}/cancel`, {
        method: 'POST',
        body: { reason: reason.trim() || undefined },
      })
      onCancelled(updated)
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
              <dl className="grid grid-cols-2 gap-2 text-center">
                <div className={`rounded-xl p-3 ${q.penalty > 0 ? 'bg-error/10' : 'bg-aceptado/10'}`}>
                  <dt className="nota text-ink-subtle">Amonestación</dt>
                  <dd className="cifra-lg text-ink">{q.penalty > 0 ? mxn(q.penalty) : 'Sin costo'}</dd>
                </div>
                <div className="rounded-xl bg-azul-cielo-100 p-3">
                  <dt className="nota text-ink-subtle">Te reembolsan</dt>
                  <dd className="cifra-lg text-ink">{mxn(q.refund)}</dd>
                </div>
              </dl>
              <p className="text-xs text-ink-muted">{q.explanation}</p>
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
                  className="mt-1 w-full rounded-xl border border-line-strong bg-surface-raised px-3 py-2 text-sm"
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
