import { ArrowRight, MapPin, PlusCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useApi } from '../api'
import { StatusBadge } from '../components/StatusBadge'
import { useAppAuth } from '../context/authState'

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
}

const LABEL: Record<string, { text: string; tone: 'slate' | 'sky' | 'emerald' | 'amber' | 'rose' | 'indigo' }> = {
  draft: { text: 'Esperando búsqueda', tone: 'slate' },
  offered: { text: 'Oferta lista', tone: 'amber' },
  no_offer: { text: 'Sin oferta válida', tone: 'rose' },
  accepted: { text: 'Fondeando', tone: 'sky' },
  funded: { text: 'Fondeado', tone: 'emerald' },
  delivered: { text: 'Entregado', tone: 'emerald' },
  settled: { text: 'Liquidado', tone: 'emerald' },
  cancelled: { text: 'Cancelado', tone: 'slate' },
}

/** Lista de pedidos donde participa mi hogar (GET /api/orders/mine). */
export function MyOrdersPage() {
  const { request } = useApi()
  const { user } = useAppAuth()
  const [orders, setOrders] = useState<MyOrderItem[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    request<MyOrderItem[]>('/api/orders/mine')
      .then((list) => {
        if (!cancelled) setOrders(list)
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'No se pudieron cargar tus pedidos.')
      })
    return () => {
      cancelled = true
    }
  }, [request])

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="titulo-xl text-ink">Mis pedidos</h1>
          <p className="mt-1 text-sm text-ink-muted">
            Pedidos donde tu hogar participa. Para unirte a uno nuevo abre el link que te compartió tu
            vecina.
          </p>
        </div>
        {user?.role === 'solicitante' && (
          <Link
            to="/pedido/nuevo"
            className="inline-flex items-center gap-1.5 rounded-xl bg-turquesa-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-turquesa-700 active:bg-turquesa-800"
          >
            <PlusCircle className="h-4 w-4" />
            Nuevo pedido
          </Link>
        )}
      </div>

      {error && (
        <div className="rounded-xl border border-error/30 bg-error/10 px-4 py-3 text-xs font-bold text-error">
          {error}
        </div>
      )}

      {orders === null && !error && (
        <div className="rounded-2xl border border-line bg-surface-raised p-6 text-center text-sm text-ink-subtle">
          Cargando pedidos...
        </div>
      )}

      {orders && orders.length === 0 && (
        <div className="rounded-2xl border border-line bg-surface-raised p-8 text-center text-sm text-ink-muted">
          Todavía no participas en ningún pedido.
        </div>
      )}

      {orders && orders.length > 0 && (
        <div className="space-y-3">
          {orders.map((o) => {
            const label = LABEL[o.status] ?? { text: o.status, tone: 'slate' as const }
            return (
              <Link
                key={o.id}
                to={`/pedido/${o.id}`}
                className="block rounded-2xl border border-line bg-surface-raised p-4 shadow-2xs hover:border-turquesa-400"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="titulo-md text-ink">{o.zone ?? 'Sin zona'}</h2>
                      <StatusBadge tone={label.tone}>{label.text}</StatusBadge>
                    </div>
                    <p className="mt-1 flex items-center gap-1.5 text-xs text-ink-muted">
                      <MapPin className="h-3.5 w-3.5 text-ink-subtle" />
                      {o.liters_total.toLocaleString('es-MX')} L en total · mis litros:{' '}
                      {o.my_liters.toLocaleString('es-MX')} L {o.is_organizer ? '· Organizo' : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 text-right">
                    <div>
                      <p className="cifra-md text-ink">
                        {o.my_share !== null ? `$${o.my_share.toLocaleString('es-MX')} MXN` : '—'}
                      </p>
                      <p className="nota text-ink-subtle">mi aporte</p>
                    </div>
                    <ArrowRight className="h-4 w-4 text-turquesa-600" />
                  </div>
                </div>
              </Link>
            )
          })}
        </div>
      )}
    </div>
  )
}
