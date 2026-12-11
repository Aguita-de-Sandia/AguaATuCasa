import { useState } from 'react'
import { Marker, Popup } from 'react-leaflet'
import { useApi } from '../../api'
import { mxn, sendBid, type ProviderOpenRequest } from '../../api/provider'
import { BidActions } from '../../components/provider/BidActions'
import { SettlementBanner } from '../../components/provider/SettlementBanner'
import { FleetMarkers } from '../../components/map/FleetMarkers'
import { pinIcon } from '../../components/map/icons'
import { MapBase } from '../../components/map/MapBase'
import { IZTAPALAPA } from '../../fleet/sim'
import { useFleet } from '../../hooks/useFleet'
import { useProviderMe } from '../../hooks/useProviderMe'
import { useProviderRequests } from '../../hooks/useProviderRequests'
import { providerErrorMessage } from '../errors'
import { Notice, SectionFrame } from '../SectionFrame'

export function SolicitudesSection() {
  const { request } = useApi()
  const { me } = useProviderMe()
  const { trucks } = useFleet()
  const { requests, loading, blocked, error, reload } = useProviderRequests()
  const [offering, setOffering] = useState<number | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const myTruck = me?.provider ? trucks.filter((t) => t.id === me.provider!.id) : []
  const center: [number, number] = [myTruck[0]?.lat || IZTAPALAPA[0], myTruck[0]?.lng || IZTAPALAPA[1]]

  async function handleBid(item: ProviderOpenRequest, total?: number) {
    setOffering(item.id)
    setMessage(null)
    try {
      await sendBid(request, item.id, total)
      const t = total ?? item.client_offer ?? item.max_budget ?? 0
      setMessage(`Enviaste tu puja de ${mxn(t)}. El cliente elegirá entre las ofertas que reciba.`)
    } catch (err) {
      setMessage(providerErrorMessage(err, 'No se pudo enviar tu puja.'))
    } finally {
      setOffering(null)
      await reload()
    }
  }

  async function handleOffer(item: ProviderOpenRequest, total?: number) {
    setOffering(item.id)
    setMessage(null)
    try {
      // Se respeta el precio que el pipero vio en el botón (la pipa se mueve y el recálculo podría variar centavos).
      await request(`/api/provider/requests/${item.id}/offer`, {
        method: 'POST',
        body: { total: total ?? item.my_quote },
      })
      setMessage(
        `Ofertaste ${mxn(total ?? item.my_quote)} a ${item.organizer_name ?? 'el cliente'}. ` +
          'En cuanto el grupo pague al 100 % podrás salir a entregar.',
      )
    } catch (err) {
      setMessage(providerErrorMessage(err, 'No se pudo enviar la oferta.'))
    } finally {
      setOffering(null)
      await reload()
    }
  }

  return (
    <SectionFrame
      title="Solicitudes"
      subtitle={blocked || error ? 'No se pudieron cargar las solicitudes' : `${requests.length} buscando pipa cerca de ti`}
    >
      <SettlementBanner penalties={me?.penalties} />
      {message && <Notice>{message}</Notice>}
      <div className="grid min-h-0 flex-1 gap-3 @3xl:grid-cols-[minmax(0,1fr)_minmax(20rem,26rem)]">
        <div className="h-56 overflow-hidden rounded-2xl border border-line shadow-2xs @3xl:h-auto">
          <MapBase center={center} zoom={12} label="Tu pipa y las solicitudes cercanas">
            {myTruck.length > 0 && <FleetMarkers trucks={myTruck} selectedId={myTruck[0].id} />}
            {requests.map((r) => (
              <Marker key={r.id} position={[r.lat, r.lng]} icon={pinIcon}>
                <Popup>
                  <strong>{r.organizer_name ?? 'Cliente'}</strong> busca {r.liters.toLocaleString('es-MX')} L
                  <br />
                  Presupuesto: {r.max_budget !== null ? mxn(r.max_budget) : 'sin tope'} · {r.distance_km} km
                </Popup>
              </Marker>
            ))}
          </MapBase>
        </div>

        <ul aria-label="Solicitudes abiertas" className="min-h-0 space-y-2 overflow-y-auto @3xl:pr-1">
          {loading && <li className="text-sm text-ink-subtle">Cargando solicitudes...</li>}
          {!loading && (blocked || error) && (
            <li role="alert" className="rounded-2xl border border-error/30 bg-error/10 p-4 text-center text-sm font-semibold text-error">
              {blocked === 'onboarding_required'
                ? 'Termina tu alta de pipero para ver solicitudes.'
                : blocked === 'provider_suspended'
                  ? 'Tu pipa está suspendida por adeudo: no recibes solicitudes nuevas. Paga y reporta tu liquidación en Cuenta.'
                  : `${error} Se reintenta solo.`}
            </li>
          )}
          {!loading && !blocked && !error && requests.length === 0 && (
            <li className="rounded-2xl border border-line bg-surface-raised p-6 text-center text-sm text-ink-muted">
              {me?.penalties?.suspended
                ? 'Mientras tu pipa esté suspendida por adeudo no recibes solicitudes nuevas.'
                : 'No hay solicitudes abiertas cerca de ti por ahora. Se actualiza solo.'}
            </li>
          )}
          {requests.map((r) => (
            <li key={r.id} className="rounded-2xl border border-line bg-surface-raised p-3 shadow-2xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-bold text-ink">
                    {r.organizer_name ?? 'Cliente'} · {r.liters.toLocaleString('es-MX')} L
                  </p>
                  <p className="text-xs text-ink-subtle">
                    {r.address ?? r.zone} · {r.distance_km} km · {r.time_window ?? 'sin horario'}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-[11px] text-ink-subtle">Presupuesto</p>
                  <p className="text-sm font-bold text-ink">{r.max_budget !== null ? mxn(r.max_budget) : 'sin tope'}</p>
                </div>
              </div>
              <p className="mt-1 text-xs text-ink-muted">
                Tu tarifa: <strong>{mxn(r.my_quote)}</strong> (agua {mxn(r.breakdown.water)} + distancia{' '}
                {mxn(r.breakdown.distance)} + servicio {mxn(r.breakdown.fixed_fee)})
              </p>
              {!r.fits_capacity ? (
                <p className="mt-2 text-xs font-semibold text-error">Tu pipa no tiene capacidad para estos litros.</p>
              ) : r.mode === 'bid' ? (
                <BidActions req={r} busy={offering === r.id} onBid={(t) => void handleBid(r, t)} />
              ) : (
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={offering === r.id}
                    onClick={() => void handleOffer(r)}
                    className="rounded-xl bg-turquesa-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-turquesa-700 disabled:opacity-50"
                  >
                    Ofertar {mxn(r.my_quote)}
                  </button>
                  {!r.fits_budget && r.max_budget !== null && (
                    <button
                      type="button"
                      disabled={offering === r.id}
                      onClick={() => void handleOffer(r, r.max_budget ?? undefined)}
                      className="rounded-xl border border-turquesa-400/60 bg-surface-raised px-3 py-1.5 text-xs font-bold text-turquesa-700 hover:bg-turquesa-100 disabled:opacity-50"
                    >
                      Aceptar su presupuesto ({mxn(r.max_budget)})
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      </div>
    </SectionFrame>
  )
}
