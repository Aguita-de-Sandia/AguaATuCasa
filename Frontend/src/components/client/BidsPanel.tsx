import { Bot, Check, Clock, Gavel, Route, Search, TrendingUp, X } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ApiError, chooseBid, openOfferToAll, raiseOffer, rejectBid, useApi } from '../../api'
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
  const navigate = useNavigate()
  const { data, error, reload } = useBids(order.id, true)
  const [choosing, setChoosing] = useState<number | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const allBids = data?.bids ?? []
  // Las contraofertas que descartaste ya no se muestran; los rechazos de las pipas sí.
  const bids = allBids.filter((b) => b.status === 'open' || b.kind === 'reject')
  const openBids = bids.filter((b) => b.status === 'open')
  const pending = data?.pending ?? 0
  const allRejected = Boolean(data?.all_rejected)
  const noCapacity = data?.no_capacity ?? null
  const target = data?.target_provider ?? null
  const [rejecting, setRejecting] = useState<number | null>(null)
  const [opening, setOpening] = useState(false)
  const advice = data?.advice ?? null
  const [newOffer, setNewOffer] = useState('')
  const [raising, setRaising] = useState(false)
  const [raiseMsg, setRaiseMsg] = useState<string | null>(null)

  async function raise(value: number) {
    if (!(value > 0)) return
    setRaising(true)
    setActionError(null)
    setRaiseMsg(null)
    try {
      await raiseOffer(request, order.id, Math.round(value * 100) / 100)
      setNewOffer('')
      setRaiseMsg(`Listo: mandamos tu nueva oferta de $${mxn(value)} a las pipas.`)
      reload()
    } catch (err) {
      if (err instanceof ApiError && err.code === 'offer_too_low') {
        const min = Number(err.details?.min_suggested)
        setActionError(
          Number.isFinite(min) && min > 0
            ? `Esa oferta es muy baja. Ofrece al menos $${mxn(min)}.`
            : err.message,
        )
      } else {
        setActionError(err instanceof Error ? err.message : 'No se pudo cambiar tu oferta.')
      }
    } finally {
      setRaising(false)
    }
  }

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

  async function reject(bidId: number) {
    setRejecting(bidId)
    setActionError(null)
    try {
      await rejectBid(request, order.id, bidId)
      reload()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'No se pudo rechazar la contraoferta.')
    } finally {
      setRejecting(null)
    }
  }

  async function openToAll() {
    setOpening(true)
    setActionError(null)
    try {
      await openOfferToAll(request, order.id)
      reload()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'No se pudo abrir la oferta a más pipas.')
    } finally {
      setOpening(false)
    }
  }

  /** Vuelve a la lista de pipas con la misma dirección y litros (si no hay pipa que cargue, a los litros). */
  async function searchAnother() {
    const mine = order.members.length > 1
    // Pedido solo, aún sin pipa: se cierra para que no quede abierto ni visible a otros piperos.
    if (isOrganizer && !mine && order.status === 'draft') {
      try {
        await request(`/api/orders/${order.id}/cancel`, { method: 'POST', body: { reason: 'Buscó otra pipa' } })
      } catch {
        // Si falla, igual dejamos buscar otra pipa; el borrador vence solo.
      }
    }
    navigate('/pedir', {
      state: {
        retry: {
          lat: order.lat,
          lng: order.lng,
          address: order.address,
          liters: order.liters,
          shared: mine,
          water_type: order.water_type,
          step: noCapacity ? 1 : 3,
        },
      },
    })
  }

  const raiseControls = (suggested: number | null | undefined) =>
    isOrganizer ? (
      <div className="mt-3 space-y-2">
        {suggested ? (
          <button
            type="button"
            disabled={raising}
            onClick={() => void raise(suggested)}
            className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-turquesa-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-turquesa-700 disabled:opacity-50"
          >
            <TrendingUp className="h-4 w-4" aria-hidden />
            {raising ? 'Enviando...' : `Sube tu oferta a $${mxn(suggested)}`}
          </button>
        ) : null}
        <div className="flex gap-2">
          <label htmlFor="nueva-oferta" className="sr-only">
            Otra cantidad
          </label>
          <input
            id="nueva-oferta"
            type="number"
            min={1}
            inputMode="decimal"
            value={newOffer}
            onChange={(e) => setNewOffer(e.target.value)}
            placeholder="Otra cantidad"
            className="min-w-0 flex-1 rounded-xl border border-line-strong bg-surface-raised px-3 py-2 text-sm"
          />
          <button
            type="button"
            disabled={raising || !(Number(newOffer) > 0)}
            onClick={() => void raise(Number(newOffer))}
            className="rounded-xl border border-turquesa-600 px-3 py-2 text-sm font-bold text-turquesa-700 disabled:opacity-50"
          >
            Ofrecer
          </button>
        </div>
      </div>
    ) : null

  return (
    <section className="rounded-2xl border border-turquesa-400/40 bg-surface-raised p-4 shadow-2xs">
      <div className="flex flex-wrap items-center gap-2">
        <Gavel className="h-4 w-4 text-turquesa-600" aria-hidden />
        <h2 className="titulo-md text-ink">Ofertas de pipas</h2>
        <span className="ml-auto text-xs text-ink-subtle">Se actualiza solo cada 3 s</span>
      </div>
      <p className="mt-1 text-xs text-ink-muted">
        Tu oferta: <strong>${mxn(data?.offer_total ?? order.max_budget)}</strong> por{' '}
        {order.liters.toLocaleString('es-MX')} L.{' '}
        {target
          ? `Se la mandaste solo a ${target.name}: acepta tu precio, te propone otro o lo rechaza.`
          : 'Las pipas cercanas aceptan tu precio, te proponen otro o lo rechazan; tú eliges.'}
      </p>

      <div aria-live="polite" className="mt-3">
        {error && <p className="text-xs font-semibold text-error">{error}</p>}
        {!error && bids.length === 0 && !noCapacity && (
          <p className="flex items-center gap-2 rounded-xl bg-surface-sunken px-3 py-3 text-sm text-ink-muted">
            <Clock className="h-4 w-4 animate-pulse" aria-hidden />
            {target ? `Esperando la respuesta de ${target.name}...` : 'Buscando pipas que quieran tu precio...'}
          </p>
        )}
        {bids.length > 0 && pending > 0 && !allRejected && (
          <p className="mb-2 flex items-center gap-2 nota text-ink-subtle">
            <Clock className="h-3.5 w-3.5 animate-pulse" aria-hidden />
            {pending === 1 ? 'Falta 1 pipa por responder...' : `Faltan ${pending} pipas por responder...`}
          </p>
        )}
        {noCapacity && (
          <div className="rounded-2xl border border-amber-300/60 bg-amber-50 p-3 text-sm text-ink">
            <p className="font-extrabold">Ninguna pipa cercana carga {noCapacity.liters.toLocaleString('es-MX')} L</p>
            <p className="mt-1 text-xs text-ink-muted">
              La más grande carga {noCapacity.max_liters.toLocaleString('es-MX')} L. Baja los litros y vuelve a
              ofertar.
            </p>
            {isOrganizer && (
              <button
                type="button"
                onClick={() => void searchAnother()}
                className="mt-2 inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-turquesa-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-turquesa-700"
              >
                <Search className="h-4 w-4" aria-hidden /> Cambiar litros
              </button>
            )}
          </div>
        )}
        {openBids.length > 0 && (
          <p className="sr-only">
            {openBids.length} {openBids.length === 1 ? 'oferta recibida' : 'ofertas recibidas'}
          </p>
        )}
        <ul className="space-y-2">
          {bids.map((b) => (
            <li
              key={b.id}
              className={`rounded-2xl border border-line p-3 ${b.kind === 'reject' ? 'bg-surface-sunken opacity-80' : 'bg-surface'}`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-extrabold text-ink">{b.provider.name}</p>
                  <p className="truncate nota text-ink-subtle">
                    {b.provider.driver} · {b.provider.plate}
                  </p>
                </div>
                <p className="cifra-md text-ink">
                  {b.kind === 'reject' && <span className="block nota text-ink-subtle">Su tarifa</span>}${mxn(b.total)}
                </p>
              </div>
              {b.kind === 'reject' && b.reason && <p className="mt-1 text-xs text-ink-muted">{b.reason}.</p>}
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                <StatusBadge tone={b.kind === 'accept' ? 'emerald' : b.kind === 'reject' ? 'slate' : 'amber'}>
                  {b.kind === 'accept' ? (
                    <>
                      <Check className="h-3 w-3" aria-hidden /> Aceptó tu precio
                    </>
                  ) : b.kind === 'reject' ? (
                    <>
                      <X className="h-3 w-3" aria-hidden /> Rechazó tu precio
                    </>
                  ) : (
                    'Te propone otro precio'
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
              {b.kind === 'reject' ? null : isOrganizer ? (
                <div className="mt-2.5 flex gap-2">
                  <button
                    type="button"
                    disabled={choosing !== null || rejecting !== null}
                    onClick={() => void choose(b.id)}
                    className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-turquesa-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-turquesa-700 active:bg-turquesa-800 disabled:opacity-50"
                  >
                    {choosing === b.id ? 'Eligiendo...' : b.kind === 'counter' ? `Aceptar $${mxn(b.total)}` : 'Elegir'}
                  </button>
                  {b.kind === 'counter' && (
                    <button
                      type="button"
                      disabled={choosing !== null || rejecting !== null}
                      onClick={() => void reject(b.id)}
                      className="min-h-11 rounded-xl border border-line-strong px-4 py-2.5 text-sm font-bold text-ink-muted hover:bg-surface-sunken disabled:opacity-50"
                    >
                      {rejecting === b.id ? 'Rechazando...' : 'Rechazar'}
                    </button>
                  )}
                </div>
              ) : (
                <p className="mt-2 nota text-ink-subtle">Quien organiza el pedido elige la pipa.</p>
              )}
            </li>
          ))}
        </ul>
        {allRejected && (
          <div className="mt-3 rounded-2xl border border-amber-300/60 bg-amber-50 p-3 text-ink">
            <p className="text-sm font-extrabold">
              {target ? `${target.name} no aceptó tu precio` : 'Ninguna pipa aceptó tu precio'}
            </p>
            <p className="mt-1 text-xs text-ink-muted">
              {data?.recommended_offer
                ? `Con $${mxn(data.recommended_offer)} es muy probable que una pipa lo acepte.`
                : 'Sube tu oferta o busca otra pipa.'}
            </p>
            {raiseControls(data?.recommended_offer)}
            {isOrganizer && (
              <div className="mt-2 space-y-2">
                {target && (
                  <button
                    type="button"
                    disabled={opening}
                    onClick={() => void openToAll()}
                    className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-turquesa-600 px-4 py-2.5 text-sm font-bold text-turquesa-700 disabled:opacity-50"
                  >
                    {opening ? 'Enviando...' : 'Proponer a todas las pipas cercanas'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void searchAnother()}
                  className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-line-strong px-4 py-2.5 text-sm font-bold text-ink-muted hover:bg-surface-sunken"
                >
                  <Search className="h-4 w-4" aria-hidden /> Buscar otra pipa
                </button>
              </div>
            )}
          </div>
        )}
        {advice && !advice.ready && !allRejected && (
          <p className="mt-3 nota text-ink-subtle">
            Si en {Math.ceil(advice.wait_s / 60)} min ninguna pipa acepta tu precio, el agente te dirá
            cuánto ofrecer y cómo pagar menos.
          </p>
        )}

        {advice && advice.ready && !allRejected && (
          <div className="mt-3 rounded-2xl border border-amber-300/60 bg-amber-50 p-3 text-ink">
            <p className="flex items-center gap-1.5 text-sm font-extrabold">
              <Bot className="h-4 w-4 text-turquesa-700" aria-hidden />
              Consejo del agente
            </p>
            <p className="mt-1 text-sm">{advice.message}</p>
            {advice.tips.length > 0 && (
              <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-ink-muted">
                {advice.tips.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            )}
            {raiseControls(advice.suggested_offer)}
          </div>
        )}

        {raiseMsg && <p className="mt-2 text-xs font-semibold text-emerald-700">{raiseMsg}</p>}
        {actionError && <p className="mt-2 text-xs font-semibold text-error">{actionError}</p>}
      </div>
    </section>
  )
}
