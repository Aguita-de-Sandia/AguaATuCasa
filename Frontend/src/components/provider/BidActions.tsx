import { useState } from 'react'
import { mxn, type ProviderOpenRequest } from '../../api/provider'

const STATUS: Record<string, { text: string; cls: string }> = {
  open: { text: 'Esperando al cliente', cls: 'bg-ambar-50 text-pendiente' },
  chosen: { text: 'Elegida', cls: 'bg-aceptado/10 text-aceptado' },
  rejected: { text: 'No elegida', cls: 'bg-surface-sunken text-ink-muted' },
}

interface Props {
  req: ProviderOpenRequest
  busy: boolean
  onBid: (total?: number) => void
}

/** Acciones de una solicitud con oferta propia del cliente (mode == 'bid'). */
export function BidActions({ req, busy, onBid }: Props) {
  const [countering, setCountering] = useState(false)
  const [value, setValue] = useState('')
  const offer = req.client_offer ?? req.max_budget ?? 0
  const bid = req.my_bid
  const n = Number(value)
  const valid = Number.isFinite(n) && n > 0

  return (
    <div className="mt-2 space-y-2">
      <p className="text-sm font-bold text-ink">El cliente ofrece {mxn(offer)}</p>
      {bid && (
        <p className="text-xs text-ink-muted">
          Tu puja: <strong>{mxn(bid.total)}</strong>{' '}
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${STATUS[bid.status]?.cls ?? ''}`}>
            {STATUS[bid.status]?.text ?? bid.status}
          </span>
        </p>
      )}
      {(!bid || bid.status === 'open') && (
        <>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => onBid()}
              className="rounded-xl bg-turquesa-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-turquesa-700 disabled:opacity-50"
            >
              Aceptar {mxn(offer)}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setCountering((c) => !c)}
              className="rounded-xl border border-turquesa-400/60 bg-surface-raised px-3 py-1.5 text-xs font-bold text-turquesa-700 hover:bg-turquesa-100 disabled:opacity-50"
            >
              Contraofertar
            </button>
          </div>
          {countering && (
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                if (valid) {
                  onBid(n)
                  setCountering(false)
                  setValue('')
                }
              }}
            >
              <input
                type="number"
                inputMode="decimal"
                min={1}
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder={`Tu total (tu tarifa: ${mxn(req.my_quote)})`}
                aria-label="Total de tu contraoferta en pesos"
                className="min-w-0 flex-1 rounded-xl border border-line-strong bg-surface-raised px-3 py-1.5 text-sm"
              />
              <button
                type="submit"
                disabled={busy || !valid}
                className="rounded-xl bg-turquesa-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-turquesa-700 disabled:opacity-50"
              >
                Enviar
              </button>
            </form>
          )}
        </>
      )}
    </div>
  )
}
