import {
  AlertTriangle,
  CheckCircle2,
  CircleDashed,
  CloudSun,
  Inbox,
  Star,
  Truck,
  Wallet,
  type LucideIcon,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { mxn } from '../../api/provider'
import { ProviderTierBadge } from '../../components/provider/ProviderTierBadge'
import { SettlementBanner } from '../../components/provider/SettlementBanner'
import { useBankAccount } from '../../hooks/useBankAccount'
import { useProviderEarnings } from '../../hooks/useProviderEarnings'
import { useProviderMe } from '../../hooks/useProviderMe'
import { useProviderOrders } from '../../hooks/useProviderOrders'
import { useProviderReputation } from '../../hooks/useProviderReputation'
import { useProviderRequests } from '../../hooks/useProviderRequests'
import { useProviderWeather } from '../../hooks/useProviderWeather'
import { SectionFrame } from '../SectionFrame'

function Kpi({
  icon: Icon,
  label,
  to,
  children,
  tone = 'text-turquesa-700',
}: {
  icon: LucideIcon
  label: string
  to: string
  children: ReactNode
  tone?: string
}) {
  return (
    <Link
      to={to}
      className="flex flex-col justify-between gap-1 rounded-2xl border border-line bg-surface-raised p-3.5 shadow-2xs hover:border-turquesa-400"
    >
      <span className={`flex items-center gap-1.5 text-xs font-bold ${tone}`}>
        <Icon className="h-4 w-4" aria-hidden />
        {label}
      </span>
      {children}
    </Link>
  )
}

export function InicioSection({ justOnboarded = false }: { justOnboarded?: boolean }) {
  const { me } = useProviderMe()
  const { orders, contracts } = useProviderOrders()
  const { requests } = useProviderRequests()
  const earnings = useProviderEarnings('week')
  const { data: rep } = useProviderReputation()
  const { weather, hasTariff } = useProviderWeather()
  const { bank, loading: bankLoading } = useBankAccount()

  const active = orders.filter((o) => o.status !== 'completed' && o.status !== 'cancelled' && o.status !== 'no_offer')
  const signed = orders.filter((o) => {
    const c = contracts[o.id]
    return c?.signed && (c.phase === 'firmado' || c.phase === 'en_camino')
  })
  const penalty = me?.penalties?.pending_total ?? earnings.data?.penalties ?? 0
  const suspended = me?.penalties?.suspended === true
  const overdue = me?.penalties?.overdue_count ?? 0
  const penaltyCount = me?.penalties?.pending_count ?? 0

  const steps = [
    { done: bank !== null, label: 'Registra tu CLABE para cobrar con CoDi', to: '/proveedor/cuenta', known: !bankLoading },
    { done: hasTariff === true, label: 'Fija tu tarifa', to: '/proveedor/tarifa', known: hasTariff !== null },
  ]
  const pendingSteps = steps.filter((s) => s.known && !s.done)

  return (
    <SectionFrame title="Inicio" subtitle="Resumen de tu pipa hoy">
      <SettlementBanner penalties={me?.penalties} />
      {justOnboarded && (
        <section aria-label="Bienvenida" className="rounded-2xl border border-turquesa-400/50 bg-turquesa-100 p-3.5">
          <h2 className="titulo-md text-ink">¡Bienvenido a Agua en tu Casa!</h2>
          <p className="mt-1 text-sm text-ink-muted">Tu alta está completa y tu pipa ya aparece a los clientes. Para empezar:</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-ink">
            <li>
              Revisa las <Link to="/proveedor/solicitudes" className="font-bold text-turquesa-700 underline">solicitudes abiertas</Link> y haz tu primera oferta.
            </li>
            <li>
              Ajusta tu precio cuando quieras en <Link to="/proveedor/tarifa" className="font-bold text-turquesa-700 underline">Tarifa</Link>; tus primeros 30 días no pagas comisión.
            </li>
            <li>
              Pregúntale al <Link to="/proveedor/agente" className="font-bold text-turquesa-700 underline">agente</Link> por tu precio frente al mercado, el clima o tus impuestos.
            </li>
            <li>Llega a tiempo y entrega los litros completos: así subes de nivel y apareces primero.</li>
          </ul>
        </section>
      )}

      <div className="grid grid-cols-2 gap-3 @3xl:grid-cols-3">
        <Kpi icon={Inbox} label="Solicitudes abiertas" to="/proveedor/solicitudes">
          <p className="cifra-lg text-ink">{requests.length}</p>
          <p className="nota text-ink-subtle">cerca de ti</p>
        </Kpi>
        <Kpi icon={Truck} label="Pedidos activos" to="/proveedor/pedidos">
          <p className="cifra-lg text-ink">{active.length}</p>
          <p className="nota text-ink-subtle">{signed.length} con contrato firmado</p>
        </Kpi>
        <Kpi icon={Wallet} label="Ganancias de la semana" to="/proveedor/cuenta">
          <p className="cifra-lg text-aceptado">
            {earnings.data ? mxn(earnings.data.net_estimate) : earnings.loading ? '...' : '--'}
          </p>
          <p className="nota text-ink-subtle">
            neto estimado{earnings.data ? ` · ${earnings.data.orders} pedido(s)` : ''}
          </p>
        </Kpi>
        <Kpi icon={Star} label="Reputación" to="/proveedor/cuenta">
          <div className="flex items-center gap-2">
            {rep ? <ProviderTierBadge tier={rep.is_new || rep.rating_count === 0 ? 'nuevo' : rep.tier} /> : <span className="nota">...</span>}
            {rep && !rep.is_new && rep.rating_avg !== null && (
              <span className="text-sm font-bold text-ink">{rep.rating_avg.toFixed(1)}</span>
            )}
          </div>
          <p className="nota text-ink-subtle">
            {rep ? (rep.rating_count === 0 ? 'Aún sin calificaciones' : `${rep.rating_count} calificación(es)`) : ' '}
          </p>
        </Kpi>
        <Kpi icon={CloudSun} label="Clima de hoy" to="/proveedor/tarifa" tone="text-en-entrega">
          <p className="text-base font-extrabold text-ink">{weather ? weather.label : '...'}</p>
          <p className="nota text-ink-subtle">
            {weather
              ? weather.pct === 0
                ? 'No mueve tu precio'
                : `Tu agua ${weather.pct > 0 ? '+' : ''}${weather.pct} %`
              : ' '}
          </p>
        </Kpi>
        <Kpi
          icon={AlertTriangle}
          label="Liquidación semanal"
          to="/proveedor/cuenta"
          tone={suspended || penalty > 0 ? 'text-error' : 'text-ink-muted'}
        >
          <p className={`cifra-lg ${suspended || penalty > 0 ? 'text-error' : 'text-ink'}`}>{mxn(penalty)}</p>
          <p className="nota text-ink-subtle">
            {suspended || overdue > 0
              ? 'Vencida: págala para volver a recibir solicitudes'
              : penaltyCount > 0
                ? `${penaltyCount} por pagar (comisión y amonestaciones)`
                : 'Sin pendientes'}
          </p>
        </Kpi>
      </div>

      <section
        aria-label="Siguientes pasos"
        className="min-h-0 flex-1 overflow-y-auto rounded-2xl border border-line bg-surface-raised p-3.5 shadow-2xs"
      >
        <h2 className="titulo-md text-ink">Siguientes pasos</h2>
        {pendingSteps.length === 0 && steps.every((s) => s.known) ? (
          <p className="mt-1 text-sm text-aceptado">Todo listo. Revisa las solicitudes abiertas para ofertar.</p>
        ) : (
          <ul className="mt-2 space-y-1.5">
            {steps.map((s) => (
              <li key={s.label} className="text-sm">
                <Link to={s.to} className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-surface-sunken">
                  {s.done ? (
                    <CheckCircle2 className="h-4 w-4 text-aceptado" aria-hidden />
                  ) : (
                    <CircleDashed className="h-4 w-4 text-pendiente" aria-hidden />
                  )}
                  <span className={s.done ? 'text-ink-subtle line-through' : 'font-semibold text-ink'}>{s.label}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </SectionFrame>
  )
}
