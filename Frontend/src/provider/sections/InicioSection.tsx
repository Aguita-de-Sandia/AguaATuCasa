import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronRight,
  CircleDashed,
  CloudSun,
  Inbox,
  PackageCheck,
  Star,
  Tags,
  Truck,
  UserRound,
  Wallet,
  X,
  type LucideIcon,
} from 'lucide-react'
import { useState, type ReactNode } from 'react'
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

const card = 'rounded-2xl border border-line bg-surface-raised p-3.5 shadow-2xs'

/** Fila de "Requiere tu atención": cifra grande, texto y enlace; se resalta cuando hay algo por hacer. */
function ActionRow({
  icon: Icon,
  label,
  detail,
  value,
  to,
  urgent,
}: {
  icon: LucideIcon
  label: string
  detail: string
  value: ReactNode
  to: string
  urgent: boolean
}) {
  return (
    <li>
      <Link
        to={to}
        className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 hover:border-turquesa-400 ${
          urgent ? 'border-turquesa-400/60 bg-turquesa-100/60' : 'border-line bg-surface'
        }`}
      >
        <Icon className={`h-5 w-5 shrink-0 ${urgent ? 'text-turquesa-700' : 'text-ink-subtle'}`} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-bold text-ink">{label}</span>
          <span className="block truncate text-xs text-ink-muted">{detail}</span>
        </span>
        <span className={`cifra-md tabular-nums ${urgent ? 'text-ink' : 'text-ink-subtle'}`}>{value}</span>
        <ChevronRight className="h-4 w-4 shrink-0 text-ink-subtle" aria-hidden />
      </Link>
    </li>
  )
}

function Stat({ icon: Icon, label, value, note, tone }: { icon: LucideIcon; label: string; value: ReactNode; note: string; tone?: string }) {
  return (
    <div className="min-w-0 rounded-xl bg-surface px-3 py-2.5">
      <p className="flex items-center gap-1.5 text-xs font-bold text-ink-muted">
        <Icon className="h-4 w-4 text-turquesa-700" aria-hidden />
        {label}
      </p>
      <p className={`cifra-lg mt-0.5 ${tone ?? 'text-ink'}`}>{value}</p>
      <p className="nota text-ink-subtle">{note}</p>
    </div>
  )
}

function QuickLink({ to, icon: Icon, title, note }: { to: string; icon: LucideIcon; title: string; note: string }) {
  return (
    <li>
      <Link to={to} className="flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-surface-sunken">
        <Icon className="h-5 w-5 shrink-0 text-turquesa-700" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-bold text-ink">{title}</span>
          <span className="block truncate text-xs text-ink-muted">{note}</span>
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-ink-subtle" aria-hidden />
      </Link>
    </li>
  )
}

export function InicioSection({ justOnboarded = false }: { justOnboarded?: boolean }) {
  const { me } = useProviderMe()
  const { orders } = useProviderOrders()
  const { requests, blocked, error: requestsError } = useProviderRequests()
  const earnings = useProviderEarnings('week')
  const { data: rep } = useProviderReputation()
  const { weather, hasTariff } = useProviderWeather()
  const { bank, loading: bankLoading } = useBankAccount()
  const [welcomeOpen, setWelcomeOpen] = useState(true)

  const open = orders.filter((o) => o.status !== 'completed' && o.status !== 'cancelled' && o.status !== 'no_offer')
  const toAccept = open.filter((o) => !o.provider_accepted).length
  const toDeliver = open.filter((o) => o.status === 'funded' || o.status === 'delivering').length
  const penalty = me?.penalties?.pending_total ?? earnings.data?.penalties ?? 0
  const suspended = me?.penalties?.suspended === true
  const overdue = (me?.penalties?.overdue_count ?? 0) > 0
  const penaltyCount = me?.penalties?.pending_count ?? 0

  const pendingSetup = [
    { done: !bankLoading && bank !== null, show: !bankLoading && bank === null, label: 'Registra tu CLABE para cobrar con CoDi', to: '/proveedor/cuenta' },
    { done: hasTariff === true, show: hasTariff === false, label: 'Fija tu tarifa para poder ofertar', to: '/proveedor/tarifa' },
  ].filter((s) => s.show)

  const nothingToDo = requests.length === 0 && toAccept === 0 && toDeliver === 0 && penalty === 0 && !suspended
  const weatherNote = weather
    ? weather.pct === 0
      ? `${weather.label} · no mueve tu precio`
      : `${weather.label} · tu agua ${weather.pct > 0 ? '+' : ''}${weather.pct} %`
    : 'Precio por 1,000 L, kilómetro y clima'

  return (
    <SectionFrame title="Inicio" subtitle="Lo importante de tu pipa, de un vistazo">
      <SettlementBanner penalties={me?.penalties} />
      {justOnboarded && welcomeOpen && (
        <section aria-label="Bienvenida" className="relative rounded-2xl border border-turquesa-400/50 bg-turquesa-100 p-3.5 pr-10">
          <button
            type="button"
            onClick={() => setWelcomeOpen(false)}
            aria-label="Cerrar bienvenida"
            className="absolute right-2 top-2 rounded-lg p-1.5 text-ink-muted hover:bg-turquesa-400/20"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
          <h2 className="titulo-md text-ink">¡Bienvenido a Agua en tu Casa!</h2>
          <p className="mt-1 text-sm text-ink-muted">
            Tu alta está completa y tu pipa ya aparece a los clientes. Revisa las{' '}
            <Link to="/proveedor/solicitudes" className="font-bold text-turquesa-700 underline">solicitudes abiertas</Link> y haz tu
            primera oferta; la plataforma no cobra comisión por ahora.
          </p>
        </section>
      )}

      <div className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto @3xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="min-w-0 space-y-3">
          <section aria-label="Requiere tu atención" className={card}>
            <h2 className="titulo-md text-ink">Requiere tu atención</h2>
            <ul className="mt-2 space-y-2">
              <ActionRow
                icon={Inbox}
                label="Solicitudes nuevas"
                detail={
                  blocked === 'onboarding_required'
                    ? 'Termina tu alta para ver solicitudes'
                    : blocked === 'provider_suspended' || suspended
                      ? 'Suspendida por adeudo: no recibes solicitudes'
                      : requestsError
                        ? 'No se pudieron cargar. Se reintenta solo'
                        : requests.length > 0
                          ? 'Clientes buscando pipa cerca de ti'
                          : 'Ninguna por ahora; se actualiza solo'
                }
                value={blocked || requestsError ? '--' : requests.length}
                to="/proveedor/solicitudes"
                urgent={requests.length > 0}
              />
              <ActionRow
                icon={CheckCircle2}
                label="Pedidos por aceptar"
                detail={toAccept > 0 ? 'Acepta o rechaza; al aceptar, el cliente firma y paga' : 'Nada pendiente de aceptar'}
                value={toAccept}
                to="/proveedor/pedidos"
                urgent={toAccept > 0}
              />
              <ActionRow
                icon={Truck}
                label="Pedidos por entregar"
                detail={toDeliver > 0 ? 'Pagados al 100 %: ya puedes salir' : 'Ninguno listo para salir'}
                value={toDeliver}
                to="/proveedor/pedidos"
                urgent={toDeliver > 0}
              />
              <ActionRow
                icon={AlertTriangle}
                label="Liquidación pendiente"
                detail={
                  suspended || overdue
                    ? 'Vencida: págala para volver a recibir solicitudes'
                    : penaltyCount > 0
                      ? `${penaltyCount} por pagar (amonestaciones)`
                      : 'Sin pendientes'
                }
                value={mxn(penalty)}
                to="/proveedor/cuenta"
                urgent={penalty > 0 || suspended}
              />
            </ul>
            {nothingToDo && <p className="mt-2 text-xs font-semibold text-aceptado">Todo al día. Aquí aparecerá lo que necesite tu atención.</p>}
          </section>

          <section aria-label="Tus números de la semana" className={card}>
            <h2 className="titulo-md text-ink">Esta semana</h2>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Stat
                icon={Wallet}
                label="Ganancias netas"
                tone="text-aceptado"
                value={earnings.data ? mxn(earnings.data.net_estimate) : earnings.loading ? '...' : '--'}
                note={earnings.error && !earnings.data ? 'No se pudo cargar' : 'estimado, ya con impuestos (sin comisión por ahora)'}
              />
              <Stat
                icon={PackageCheck}
                label="Entregas"
                value={earnings.data ? earnings.data.orders : earnings.loading ? '...' : '--'}
                note={earnings.data ? `${mxn(earnings.data.gross)} cobrados` : ' '}
              />
            </div>
          </section>
        </div>

        <div className="min-w-0 space-y-3">
          <section aria-label="Tu reputación" className={card}>
            <h2 className="titulo-md flex items-center gap-2 text-ink">
              <Star className="h-5 w-5 text-ambar-500" aria-hidden /> Reputación
            </h2>
            {rep ? (
              <div className="mt-2 space-y-1.5">
                <div className="flex items-center gap-2">
                  <ProviderTierBadge tier={rep.is_new || rep.rating_count === 0 ? 'nuevo' : rep.tier} />
                  {!rep.is_new && rep.rating_avg !== null && (
                    <span className="text-sm font-bold text-ink">{rep.rating_avg.toFixed(1)} de 5</span>
                  )}
                </div>
                <p className="nota text-ink-subtle">
                  {rep.rating_count === 0
                    ? 'Aún sin calificaciones. Llega a tiempo y entrega completo para subir de nivel.'
                    : `${rep.rating_count} calificación${rep.rating_count === 1 ? '' : 'es'}`}
                </p>
                {rep.penalized && (
                  <p role="alert" className="rounded-lg bg-error/10 px-2.5 py-1.5 text-xs font-semibold text-error">
                    Tu pipa está en observación. Revisa el detalle en Cuenta.
                  </p>
                )}
              </div>
            ) : (
              <p className="mt-2 text-sm text-ink-subtle">Cargando...</p>
            )}
          </section>

          {pendingSetup.length > 0 && (
            <section aria-label="Pendientes de configuración" className={card}>
              <h2 className="titulo-md text-ink">Por configurar</h2>
              <ul className="mt-1.5">
                {pendingSetup.map((s) => (
                  <li key={s.label}>
                    <Link to={s.to} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm font-semibold text-ink hover:bg-surface-sunken">
                      <CircleDashed className="h-4 w-4 shrink-0 text-pendiente" aria-hidden />
                      {s.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section aria-label="Accesos rápidos" className={card}>
            <h2 className="titulo-md text-ink">Accesos rápidos</h2>
            <ul className="mt-1">
              <QuickLink to="/proveedor/tarifa" icon={weather ? CloudSun : Tags} title="Mi tarifa" note={weatherNote} />
              <QuickLink to="/proveedor/agente" icon={Bot} title="Preguntar al agente" note="Tu precio frente al mercado, clima e impuestos" />
              <QuickLink to="/proveedor/cuenta" icon={UserRound} title="Mi cuenta" note="Datos, pipa, cobros y liquidaciones" />
            </ul>
          </section>
        </div>
      </div>
    </SectionFrame>
  )
}
