import { UserButton } from '@clerk/react'
import { Bot, House, Inbox, Info, ShieldCheck, Tags, Truck, UserRound, type LucideIcon } from 'lucide-react'
import { lazy, Suspense, useEffect, type ReactNode } from 'react'
import { Link, NavLink, Route, Routes, useNavigate } from 'react-router-dom'
import { DemoNoticeChip } from '../components/DemoNotice'
import { Logo } from '../components/Logo'
import { useDemoNotice } from '../context/demoNoticeState'
import { SideSwitcher } from '../components/SideSwitcher'
import { useProviderOnboarding } from '../hooks/useProviderOnboarding'
import { OnboardingWizard } from './onboarding/OnboardingWizard'

const ProviderDeliveryPage = lazy(() => import('../pages/ProviderDeliveryPage').then((m) => ({ default: m.ProviderDeliveryPage })))
const ProviderInterviewPage = lazy(() => import('../pages/ProviderInterviewPage').then((m) => ({ default: m.ProviderInterviewPage })))
const AgenteSection = lazy(() => import('./sections/AgenteSection').then((m) => ({ default: m.AgenteSection })))
const CuentaSection = lazy(() => import('./sections/CuentaSection').then((m) => ({ default: m.CuentaSection })))
const InicioSection = lazy(() => import('./sections/InicioSection').then((m) => ({ default: m.InicioSection })))
const PedidosSection = lazy(() => import('./sections/PedidosSection').then((m) => ({ default: m.PedidosSection })))
const SolicitudesSection = lazy(() => import('./sections/SolicitudesSection').then((m) => ({ default: m.SolicitudesSection })))
const TarifaSection = lazy(() => import('./sections/TarifaSection').then((m) => ({ default: m.TarifaSection })))

const NAV: { to: string; label: string; icon: LucideIcon; end?: boolean }[] = [
  { to: '/proveedor', label: 'Inicio', icon: House, end: true },
  { to: '/proveedor/solicitudes', label: 'Solicitudes', icon: Inbox },
  { to: '/proveedor/pedidos', label: 'Pedidos', icon: Truck },
  { to: '/proveedor/tarifa', label: 'Tarifa', icon: Tags },
  { to: '/proveedor/agente', label: 'Agente', icon: Bot },
  { to: '/proveedor/cuenta', label: 'Cuenta', icon: UserRound },
]

/** Panel del pipero: cabecera compacta, navegación lateral (escritorio) o inferior (móvil) y secciones. */
export function ProviderApp() {
  const onboarding = useProviderOnboarding()
  const navigate = useNavigate()
  const { openDemoNotice } = useDemoNotice()
  // Al terminar el alta se vuelve a Inicio (donde está la bienvenida), no a la sección donde se quedó.
  useEffect(() => {
    if (onboarding.justFinished) navigate('/proveedor', { replace: true })
  }, [onboarding.justFinished, navigate])
  if (onboarding.loading) {
    return (
      <div role="status" aria-label="Cargando" className="flex h-dvh items-center justify-center bg-surface">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-line border-t-turquesa-600" />
      </div>
    )
  }
  // Alta obligatoria: mientras no esté terminada solo se ve el asistente (sin panel ni solicitudes).
  if (onboarding.state && !onboarding.state.completed) {
    return <OnboardingWizard state={onboarding.state} onChange={onboarding.update} />
  }
  return (
    <div className="grid h-dvh grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden bg-surface md:grid-cols-[13rem_minmax(0,1fr)] md:grid-rows-[auto_minmax(0,1fr)]">
      <header className="col-span-full flex items-center justify-between gap-2 border-b border-line bg-surface-raised px-4 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <Logo size={28} decorative />
          <span className="titulo-md hidden truncate text-ink min-[420px]:inline">Agua en tu Casa · Pipero</span>
          <span className="shrink-0 rounded-full bg-turquesa-100 px-2 py-0.5 text-[11px] font-bold text-turquesa-700 min-[420px]:hidden">
            Pipero
          </span>
        </div>
        <div className="flex items-center gap-2">
          <DemoNoticeChip />
          <SideSwitcher compact />
          <UserButton>
            <UserButton.MenuItems>
              <UserButton.Action label="Aviso de demostración" labelIcon={<Info className="h-4 w-4" />} onClick={openDemoNotice} />
              <UserButton.Action
                label="Aviso de privacidad"
                labelIcon={<ShieldCheck className="h-4 w-4" />}
                onClick={() => navigate('/privacidad')}
              />
            </UserButton.MenuItems>
          </UserButton>
        </div>
      </header>

      <nav
        aria-label="Secciones del panel"
        className="row-start-3 border-t border-line bg-surface-raised md:row-start-2 md:border-r md:border-t-0"
      >
        <ul className="grid grid-cols-6 md:grid-cols-1 md:gap-1 md:p-2">
          {NAV.map(({ to, label, icon: Icon, end }) => (
            <li key={to}>
              <NavLink
                to={to}
                end={end}
                className={({ isActive }) =>
                  `flex flex-col items-center gap-0.5 px-1 py-2 text-[11px] font-bold md:flex-row md:gap-2.5 md:rounded-xl md:px-3 md:py-2.5 md:text-sm ${
                    isActive
                      ? 'text-turquesa-700 md:bg-turquesa-100'
                      : 'text-ink-muted hover:text-ink md:hover:bg-surface-sunken'
                  }`
                }
              >
                <Icon className="h-5 w-5" aria-hidden />
                {label}
              </NavLink>
            </li>
          ))}
        </ul>
        <Link
          to="/privacidad"
          className="mx-2 mt-2 hidden min-h-9 items-center gap-2 rounded-lg px-3 text-xs font-bold text-ink-subtle hover:bg-surface-sunken hover:text-ink md:flex"
        >
          <ShieldCheck className="h-4 w-4" aria-hidden />
          Aviso de privacidad
        </Link>
      </nav>

      <main className="@container min-h-0 overflow-y-auto md:overflow-hidden">
        <Suspense
          fallback={
            <div role="status" aria-label="Cargando" className="flex h-full min-h-[40vh] items-center justify-center">
              <div className="h-8 w-8 animate-spin rounded-full border-4 border-line border-t-turquesa-600" />
            </div>
          }
        >
        <Routes>
          <Route index element={<InicioSection justOnboarded={onboarding.justFinished} />} />
          <Route path="solicitudes" element={<SolicitudesSection />} />
          <Route path="pedidos" element={<PedidosSection />} />
          <Route path="pedido/:id" element={<ScrollPanel><ProviderDeliveryPage /></ScrollPanel>} />
          <Route path="tarifa" element={<TarifaSection />} />
          <Route path="agente" element={<AgenteSection />} />
          <Route path="cuenta" element={<CuentaSection />} />
          <Route path="entrevista" element={<ScrollPanel><ProviderInterviewPage /></ScrollPanel>} />
          <Route path="*" element={<InicioSection />} />
        </Routes>
        </Suspense>
      </main>
    </div>
  )
}

/** Páginas heredadas más largas: scrollean dentro de su propio panel, no la página. */
function ScrollPanel({ children }: { children: ReactNode }) {
  return <div className="h-full overflow-y-auto p-3 md:p-4">{children}</div>
}
