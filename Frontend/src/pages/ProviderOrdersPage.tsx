import { ArrowRight, CheckCircle2, MapPin, Truck } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Marker, Popup } from 'react-leaflet'
import { Link, useNavigate } from 'react-router-dom'
import { ApiError, useApi } from '../api'
import { FleetMarkers } from '../components/map/FleetMarkers'
import { MapBase } from '../components/map/MapBase'
import { ProviderBankCard } from '../components/ProviderBankCard'
import { BidActions } from '../components/provider/BidActions'
import { EarningsCard } from '../components/provider/EarningsCard'
import { ReputationCard } from '../components/provider/ReputationCard'
import { sendBid, type ProviderOpenRequest } from '../api/provider'
import { StatusBadge } from '../components/StatusBadge'
import { IZTAPALAPA } from '../fleet/sim'
import { useFleet } from '../hooks/useFleet'
import { pinIcon } from '../components/map/icons'
import type { MeResponse, OpenRequest, OpenRequestsResponse, ProviderOrderItem } from '../types'

type OpenReq = ProviderOpenRequest

const mxn = (n: number) =>
  `$${n.toLocaleString('es-MX', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`

const INTERVIEW_REDIRECT_KEY = 'aguaflow_interview_redirected'

export function ProviderOrdersPage() {
  const { request } = useApi()
  const navigate = useNavigate()
  const { trucks } = useFleet()
  const [me, setMe] = useState<MeResponse | null>(null)
  const [orders, setOrders] = useState<ProviderOrderItem[]>([])
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [openReqs, setOpenReqs] = useState<OpenReq[]>([])
  const [offering, setOffering] = useState<number | null>(null)

  // Si el piparo aún no hizo la entrevista del agente, se le manda ahí (una vez por sesión).
  useEffect(() => {
    let cancelled = false
    async function loadMe() {
      try {
        const data = await request<MeResponse>('/api/me')
        if (cancelled) return
        setMe(data)
        if (data.provider && data.provider.interview_done === false) {
          if (!sessionStorage.getItem(INTERVIEW_REDIRECT_KEY)) {
            sessionStorage.setItem(INTERVIEW_REDIRECT_KEY, '1')
            navigate('/proveedor/entrevista', { replace: true })
          }
        }
      } catch {
        // sin /api/me no hay redirección
      }
    }
    void loadMe()
    return () => {
      cancelled = true
    }
  }, [request, navigate])

  const myTruck = me?.provider ? trucks.filter((t) => t.id === me.provider!.id) : []

  const loadOrders = useCallback(async () => {
    try {
      const list = await request<ProviderOrderItem[]>('/api/provider/orders')
      setOrders(list)
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Error al cargar pedidos.')
    } finally {
      setLoading(false)
    }
  }, [request])

  useEffect(() => {
    let cancelled = false
    const poll = async () => {
      try {
        const list = await request<ProviderOrderItem[]>('/api/provider/orders')
        if (!cancelled) {
          setOrders(list)
          setLoading(false)
        }
      } catch (err) {
        if (!cancelled) {
          setMessage(err instanceof Error ? err.message : 'Error al cargar pedidos.')
          setLoading(false)
        }
      }
    }
    void poll()
    const timer = window.setInterval(() => {
      void poll()
    }, 3000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [request])

  const loadRequests = useCallback(async () => {
    try {
      const data = await request<OpenRequestsResponse>('/api/provider/requests')
      setOpenReqs(data.requests as OpenReq[])
    } catch {
      setOpenReqs([])
    }
  }, [request])

  useEffect(() => {
    let cancelled = false
    const poll = async () => {
      try {
        const data = await request<OpenRequestsResponse>('/api/provider/requests')
        if (!cancelled) setOpenReqs(data.requests as OpenReq[])
      } catch {
        if (!cancelled) setOpenReqs([])
      }
    }
    void poll()
    const timer = window.setInterval(() => void poll(), 10000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [request])

  async function handleBid(item: OpenReq, total?: number) {
    setOffering(item.id)
    setMessage(null)
    try {
      await sendBid(request, item.id, total)
      const t = total ?? item.client_offer ?? item.max_budget ?? 0
      setMessage(`Enviaste tu puja de ${mxn(t)}. El cliente elegirá entre las ofertas que reciba.`)
      await loadRequests()
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'No se pudo enviar tu puja.')
      await loadRequests()
    } finally {
      setOffering(null)
    }
  }

  async function handleOffer(item: OpenRequest, total?: number) {
    setOffering(item.id)
    setMessage(null)
    try {
      await request(`/api/provider/requests/${item.id}/offer`, {
        method: 'POST',
        // Se respeta el precio que el piparo vio en el botón (la pipa se mueve y el
        // recálculo en el servidor podría variar unos centavos).
        body: { total: total ?? item.my_quote },
      })
      setMessage(
        `Ofertaste ${mxn(total ?? item.my_quote)} a ${item.organizer_name ?? 'el cliente'}. ` +
          'En cuanto el grupo pague al 100 % podrás salir a entregar.',
      )
      await Promise.all([loadRequests(), loadOrders()])
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'No se pudo enviar la oferta.')
      await loadRequests()
    } finally {
      setOffering(null)
    }
  }

  async function handleAccept(item: ProviderOrderItem) {
    setBusyId(item.id)
    setMessage(null)
    try {
      await request(`/api/provider/orders/${item.id}/accept`, {
        method: 'POST',
        body: { version: item.version },
      })
      setMessage(`Pedido ${item.zone} (v${item.version}) aceptado.`)
      await loadOrders()
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setMessage('La oferta cambió. Recargando lista...')
        await loadOrders()
      } else {
        setMessage(err instanceof Error ? err.message : 'No se pudo aceptar el pedido.')
      }
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="titulo-xl text-ink">
          Pedidos para tu pipa
        </h1>
        <p className="mt-1 text-sm text-ink-muted">
          Acepta la misma versión que los compradores y verifica que el fondeo esté al 100% antes de
          salir a entregar.
        </p>
      </div>

      {me?.provider && me.provider.interview_done === false && (
        <Link
          to="/proveedor/entrevista"
          className="block rounded-xl border border-ambar-500/50 bg-ambar-50 px-4 py-3 text-xs font-bold text-ink hover:bg-ambar-50/70"
        >
          Completa la entrevista con el agente para fijar tu tarifa y aparecer en el mapa.
        </Link>
      )}

      <div className="grid gap-3 lg:grid-cols-2">
        <ReputationCard />
        <EarningsCard />
      </div>

      <ProviderBankCard />

      {(myTruck.length > 0 || openReqs.length > 0) && (
        <div className="h-52 overflow-hidden rounded-2xl border border-line shadow-2xs">
          <MapBase
            center={[myTruck[0]?.lat || IZTAPALAPA[0], myTruck[0]?.lng || IZTAPALAPA[1]]}
            zoom={12}
            label="Tu pipa y las solicitudes cercanas"
          >
            {myTruck.length > 0 && <FleetMarkers trucks={myTruck} selectedId={myTruck[0].id} />}
            {openReqs.map((r) => (
              <Marker key={r.id} position={[r.lat, r.lng]} icon={pinIcon}>
                <Popup>
                  <strong>{r.organizer_name ?? 'Cliente'}</strong> busca{' '}
                  {r.liters.toLocaleString('es-MX')} L
                  <br />
                  Presupuesto: {r.max_budget !== null ? mxn(r.max_budget) : 'sin tope'} ·{' '}
                  {r.distance_km} km
                </Popup>
              </Marker>
            ))}
          </MapBase>
        </div>
      )}

      {openReqs.length > 0 && (
        <section aria-label="Solicitudes abiertas cerca de ti" className="space-y-2">
          <h2 className="text-base font-bold text-ink">
            Buscando pipa cerca de ti <span className="text-ink-subtle">({openReqs.length})</span>
          </h2>
          <ul className="grid gap-2 md:grid-cols-2">
            {openReqs.map((r) => (
              <li
                key={r.id}
                className="rounded-2xl border border-line bg-surface-raised p-3 shadow-2xs"
              >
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
                    <p className="text-sm font-bold text-ink">
                      {r.max_budget !== null ? mxn(r.max_budget) : 'sin tope'}
                    </p>
                  </div>
                </div>
                <p className="mt-1 text-xs text-ink-muted">
                  Tu tarifa: <strong>{mxn(r.my_quote)}</strong> (agua {mxn(r.breakdown.water)} +
                  distancia {mxn(r.breakdown.distance)} + servicio {mxn(r.breakdown.fixed_fee)})
                </p>
                {!r.fits_capacity ? (
                  <p className="mt-2 text-xs font-semibold text-red-700">
                    Tu pipa no tiene capacidad para estos litros.
                  </p>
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
        </section>
      )}

      {message && (
        <div className="rounded-xl border border-turquesa-400/40 bg-turquesa-100 px-4 py-3 text-xs font-bold text-ink">
          {message}
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl border border-line bg-surface-raised p-6 text-center text-sm text-ink-subtle">
          Cargando pedidos...
        </div>
      ) : orders.length === 0 ? (
        <div className="rounded-2xl border border-line bg-surface-raised p-8 text-center text-sm text-ink-muted">
          Aún no tienes pedidos. Cuando un cliente te elija en el mapa o le ofertes a una solicitud
          cercana, aparecerá aquí.
        </div>
      ) : (
        <div className="space-y-3">
          {orders.map((item) => {
            const pct =
              item.funding.total > 0
                ? Math.min(100, Math.round((item.funding.confirmed / item.funding.total) * 100))
                : 0
            return (
              <div
                key={item.id}
                className="rounded-2xl border border-line bg-surface-raised p-4 shadow-2xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-base font-extrabold text-ink">{item.zone}</h2>
                      <StatusBadge tone="sky">v{item.version}</StatusBadge>
                      <StatusBadge tone={pct >= 100 ? 'emerald' : 'amber'}>
                        {pct >= 100 ? 'Fondeado 100%' : `Fondeo ${pct}%`}
                      </StatusBadge>
                    </div>
                    <p className="mt-1 flex items-center gap-1.5 text-xs text-ink-muted">
                      <MapPin className="h-3.5 w-3.5 text-ink-subtle" />
                      {item.liters.toLocaleString('es-MX')} L · {item.members_count} casa(s) ·{' '}
                      {item.schedule} · Organiza: {item.organizer_name}
                    </p>
                  </div>

                  <div className="text-right">
                    <p className="cifra-lg text-ink">
                      ${item.total_mxn.toLocaleString('es-MX')} MXN
                    </p>
                    <p className="nota text-ink-subtle">
                      Confirmado: ${item.funding.confirmed.toLocaleString('es-MX')}
                    </p>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
                  <button
                    type="button"
                    disabled={item.provider_accepted || busyId === item.id}
                    onClick={() => void handleAccept(item)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-aceptado px-4 py-2 text-xs font-bold text-white hover:bg-aceptado/90 disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    {item.provider_accepted
                      ? `Aceptado v${item.version}`
                      : busyId === item.id
                        ? 'Aceptando...'
                        : 'Aceptar pedido'}
                  </button>

                  <Link
                    to={`/proveedor/pedido/${item.id}`}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-turquesa-600 px-4 py-2 text-xs font-bold text-white hover:bg-turquesa-700 active:bg-turquesa-800"
                  >
                    <Truck className="h-4 w-4" />
                    Ir a entregas por casa
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
