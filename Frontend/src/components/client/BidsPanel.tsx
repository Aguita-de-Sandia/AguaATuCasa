import { Check, Clock, Gavel, Route } from 'lucide-react'
import { useState } from 'react'
import { chooseBid, useApi } from '../../api'
import { useBids } from '../../hooks/useBids'
import { mxn } from '../../lib/format'
import type { Order } from '../../types'
import { ProviderReputation } from '../TierBadge'
import { StatusBadge } from '../StatusBadge'

/** Pujas en vivo de las pipas para un pedido con oferta propia. */
export function BidsPanel({
  order,
  isOrganizer,
  onChosen,
}: {
  order: Order
  isOrganizer: boolean
  onChosen: (o: Order) => void
}) {
  const { request } = useApi()
  const { data, error } = useBids(order.id, true)
  const [choosing, setChoosing] = useState<number | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const bids = (data?.bids ?? []).filter((b) => b.status === 'open')

  async function choose(bidId: number) {
    setChoosing(bidId)
    setActionError(null)
    try {
      onChosen(await chooseBid(request, order.id, bidId))
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'No se pudo elegir la pipa.')
    } finally {
      setChoosing(null)
    }
  }

  return (
    <section className="rounded-2xl border border-turquesa-400/40 bg-surface-raised p-4 shadow-2xs">
      <div className="flex flex-wrap items-center gap-2">
        <Gavel className="h-4 w-4 text-turquesa-600" aria-hidden />
        <h2 className="titulo-md text-ink">Ofertas de pipas</h2>
        <span className="ml-auto text-xs text-ink-subtle">Se actualiza solo cada 3 s</span>
      </div>
      <p className="mt-1 text-xs text-ink-muted">
        Tu oferta: <strong>${mxn(data?.offer_total ?? order.max_budget)}</strong> por{' '}
        {order.liters.toLocaleString('es-MX')} L. Las pipas cercanas aceptan tu precio o te proponen otro;
        tú eliges.
      </p>

      <div aria-live="polite" className="mt-3">
        {error && <p className="text-xs font-semibold text-error">{error}</p>}
        {!error && bids.length === 0 && (
          <p className="flex items-center gap-2 rounded-xl bg-surface-sunken px-3 py-3 text-sm text-ink-muted">
            <Clock className="h-4 w-4 animate-pulse" aria-hidden />
            Buscando pipas que quieran tu precio...
          </p>
        )}
        {bids.length > 0 && (
          <p className="sr-only">
            {bids.length} {bids.length === 1 ? 'oferta recibida' : 'ofertas recibidas'}
          </p>
        )}
        <ul className="space-y-2">
          {bids.map((b) => (
            <li key={b.id} className="rounded-2xl border border-line bg-surface p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-extrabold text-ink">{b.provider.name}</p>
                  <p className="truncate nota text-ink-subtle">
                    {b.provider.driver} · {b.provider.plate}
                  </p>
                </div>
                <p className="cifra-md text-ink">${mxn(b.total)}</p>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                <StatusBadge tone={b.kind === 'accept' ? 'emerald' : 'amber'}>
                  {b.kind === 'accept' ? (
                    <>
                      <Check className="h-3 w-3" aria-hidden /> Aceptó tu precio
                    </>
                  ) : (
                    'Contraoferta'
                  )}
                </StatusBadge>
                <ProviderReputation
                  rating={b.provider.rating}
                  count={b.provider.rating_count}
                  tier={b.provider.tier}
                  isNew={b.provider.is_new}
                  penalized={b.provider.penalized}
                />
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-ink-muted">
                  <Clock className="h-3.5 w-3.5" aria-hidden />
                  {b.eta_min} min
                </span>
                <span className="inline-flex items-center gap-1 text-xs text-ink-muted">
                  <Route className="h-3.5 w-3.5" aria-hidden />
                  {b.distance_km.toLocaleString('es-MX', { maximumFractionDigits: 1 })} km
                </span>
              </div>
              {isOrganizer ? (
                <button
                  type="button"
                  disabled={choosing !== null}
                  onClick={() => void choose(b.id)}
                  className="mt-2.5 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-turquesa-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-turquesa-700 active:bg-turquesa-800 disabled:opacity-50"
                >
                  {choosing === b.id ? 'Eligiendo...' : 'Elegir'}
                </button>
              ) : (
                <p className="mt-2 nota text-ink-subtle">Quien organiza el pedido elige la pipa.</p>
              )}
            </li>
          ))}
        </ul>
        {actionError && <p className="mt-2 text-xs font-semibold text-error">{actionError}</p>}
      </div>
    </section>
  )
}
