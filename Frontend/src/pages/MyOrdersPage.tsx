import { ArrowRight, Droplets, MapPin, PlusCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useApi } from '../api'
import { StatusBadge } from '../components/StatusBadge'
import { formatRemaining, useNowMs } from '../lib/funding'

interface MyOrderItem {
  id: number
  status: string
  liters_total: number
  zone: string | null
  total_price: number | null
  my_share: number | null
  my_liters: number
  invite_code: string
  is_organizer: boolean
  created_at: string | null
  funding_deadline?: string | null
  seconds_to_deadline?: number | null
  cancel_reason?: string | null
  provider_response?: 'pending' | 'accepted' | 'rejected' | null
}

type Tone = 'slate' | 'sky' | 'emerald' | 'amber' | 'rose' | 'indigo'

/** Estado + lo que le toca hacer a mi hogar en cada uno. */
const LABEL: Record<string, { text: string; tone: Tone; next: string }> = {
  draft: { text: 'Esperando búsqueda', tone: 'slate', next: 'Falta encontrar pipa' },
  offered: { text: 'Oferta lista', tone: 'amber', next: 'Revisa tu pedido' },
  no_offer: { text: 'Sin oferta válida', tone: 'rose', next: 'Sube tu máximo o busca otra pipa' },
  accepted: { text: 'Por pagar', tone: 'sky', next: 'Paga tu parte para que el contrato quede vigente' },
  funded: { text: 'Pagado', tone: 'emerald', next: 'Sigue la pipa y confirma al recibir' },
  delivered: { text: 'Entregado', tone: 'emerald', next: 'Califica tu pedido' },
  settled: { text: 'Liquidado', tone: 'emerald', next: 'Listo' },
  cancelled: { text: 'Cancelado', tone: 'slate', next: 'Pedido cancelado' },
}

const CLOSED = ['delivered', 'settled', 'cancelled']

function OrderRow({ o, nowMs, loadedAt }: { o: MyOrderItem; nowMs: number; loadedAt: number }) {
  const base = LABEL[o.status] ?? { text: o.status, tone: 'slate' as const, next: '' }
  const expired = o.status === 'cancelled' && o.cancel_reason === 'funding_expired'
  const rejected = o.status === 'cancelled' && (o.cancel_reason ?? '').startsWith('provider_rejected')
  const waitingPipa = o.status === 'offered' && o.provider_response === 'pending'
  const acceptedPipa = o.status === 'offered' && o.provider_response === 'accepted'
  const label = expired
    ? { ...base, text: 'No se juntó el pago', tone: 'amber' as const, next: '' }
    : rejected
      ? { text: 'Rechazado', tone: 'rose' as const, next: 'La pipa rechazó el pedido: entra para buscar otra pipa' }
      : waitingPipa
        ? { text: 'Esperando respuesta', tone: 'amber' as const, next: 'Esperando a que la pipa acepte tu pedido' }
        : acceptedPipa
          ? { text: 'Aceptado', tone: 'emerald' as const, next: 'La pipa aceptó: firma el contrato y paga tu parte' }
          : base
  // Plazo para juntar el pago (solo mientras el pedido espera pagos).
  const deadlineMs =
    typeof o.seconds_to_deadline === 'number'
      ? loadedAt + o.seconds_to_deadline * 1000
      : o.funding_deadline
        ? Date.parse(o.funding_deadline)
        : null
  const secsLeft =
    deadlineMs !== null && !CLOSED.includes(o.status) && ['offered', 'accepted'].includes(o.status)
      ? Math.max(0, Math.floor((deadlineMs - nowMs) / 1000))
      : null
  return (
    <li>
      <Link
        to={`/pedido/${o.id}`}
        className="block rounded-2xl border border-line bg-surface-raised p-4 shadow-2xs transition hover:border-turquesa-400 focus-visible:outline-2 focus-visible:outline-turquesa-600"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="titulo-md truncate text-ink">{o.zone ?? `Pedido ${o.id}`}</h3>
              <StatusBadge tone={label.tone}>{label.text}</StatusBadge>
            </div>
            <p className="mt-1 flex items-start gap-1.5 break-words text-xs text-ink-muted">
              <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-subtle" aria-hidden />
              {o.liters_total.toLocaleString('es-MX')} L en total · mis litros: {o.my_liters.toLocaleString('es-MX')} L
              {o.is_organizer ? ' · Organizo' : ''}
            </p>
            {label.next && !CLOSED.includes(o.status) && (
              <p className="mt-2 text-sm font-bold text-turquesa-700">{label.next}</p>
            )}
            {secsLeft !== null && (
              <p className={`mt-1 text-xs font-bold ${secsLeft < 3600 ? 'text-pendiente' : 'text-ink-muted'}`}>
                {secsLeft === 0
                  ? 'El plazo para juntar el pago venció'
                  : `${secsLeft < 60 ? 'Queda' : 'Quedan'} ${formatRemaining(secsLeft)} para juntar el pago`}
              </p>
            )}
            {expired && (
              <p className="mt-2 text-xs text-ink-muted">
                No se juntó el pago a tiempo. Nadie fue sancionado y se devuelve lo pagado.
              </p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2 text-right">
            <div>
              <p className="cifra-md text-ink">{o.my_share !== null ? `$${o.my_share.toLocaleString('es-MX')}` : '—'}</p>
              <p className="nota text-ink-subtle">mi aporte</p>
            </div>
            <ArrowRight className="h-4 w-4 text-turquesa-600" aria-hidden />
          </div>
        </div>
      </Link>
    </li>
  )
}

/** Lista de pedidos donde participa mi hogar (GET /api/orders/mine). */
export function MyOrdersPage() {
  const { request } = useApi()
  const [orders, setOrders] = useState<MyOrderItem[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loadedAt, setLoadedAt] = useState(() => Date.now())
  const nowMs = useNowMs(30000)

  useEffect(() => {
    let cancelled = false
    request<MyOrderItem[]>('/api/orders/mine')
      .then((list) => {
        if (!cancelled) {
          setLoadedAt(Date.now())
          setOrders(list)
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'No se pudieron cargar tus pedidos.')
      })
    return () => {
      cancelled = true
    }
  }, [request])

  const active = (orders ?? []).filter((o) => !CLOSED.includes(o.status))
  const past = (orders ?? []).filter((o) => CLOSED.includes(o.status))

  return (
    <div className="mx-auto w-full min-w-0 max-w-2xl space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="titulo-xl text-ink">Mis pedidos</h1>
          <p className="mt-1 text-sm text-ink-muted">
            Donde tu hogar participa. Para unirte a uno nuevo abre el link que te compartió tu vecina.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            to="/pedir"
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-turquesa-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-turquesa-700 active:bg-turquesa-800"
          >
            <PlusCircle className="h-4 w-4" aria-hidden />
            Pedir pipa
          </Link>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-error/30 bg-error/10 px-4 py-3 text-xs font-bold text-error">
          {error}
        </div>
      )}

      {orders === null && !error && (
        <div className="rounded-2xl border border-line bg-surface-raised p-6 text-center text-sm text-ink-subtle">
          Cargando pedidos...
        </div>
      )}

      {orders && orders.length === 0 && (
        <div className="rounded-2xl border border-dashed border-line-strong bg-surface-raised p-8 text-center">
          <Droplets className="mx-auto h-8 w-8 text-azul-cielo-400" aria-hidden />
          <p className="mt-2 text-sm font-bold text-ink">Todavía no participas en ningún pedido.</p>
          <p className="mt-1 text-sm text-ink-muted">Pide una pipa a tu casa en cuatro pasos.</p>
          <Link
            to="/pedir"
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-turquesa-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-turquesa-700"
          >
            Pedir mi primera pipa
          </Link>
        </div>
      )}

      {active.length > 0 && (
        <section aria-labelledby="mis-activos" className="space-y-2">
          <h2 id="mis-activos" className="etiqueta text-ink-muted">
            En curso ({active.length})
          </h2>
          <ul className="space-y-3">
            {active.map((o) => (
              <OrderRow key={o.id} o={o} nowMs={nowMs} loadedAt={loadedAt} />
            ))}
          </ul>
        </section>
      )}

      {past.length > 0 && (
        <section aria-labelledby="mis-pasados" className="space-y-2">
          <h2 id="mis-pasados" className="etiqueta text-ink-muted">
            Terminados ({past.length})
          </h2>
          <ul className="space-y-3">
            {past.map((o) => (
              <OrderRow key={o.id} o={o} nowMs={nowMs} loadedAt={loadedAt} />
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
