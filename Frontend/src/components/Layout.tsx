import { Show, UserButton } from '@clerk/react'
import { ClipboardList, Info, MapPin, ShieldCheck, type LucideIcon } from 'lucide-react'
import { Suspense } from 'react'
import peyCodiLogo from '../assets/pey-codi.svg'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useAppAuth } from '../context/authState'
import { DemoNoticeChip } from './DemoNotice'
import { useDemoNotice } from '../context/demoNoticeState'
import { Logo } from './Logo'
import { SideSwitcher } from './SideSwitcher'

const NAV_ITEMS: { to: string; label: string; short: string; icon: LucideIcon }[] = [
  { to: '/pedir', label: 'Pedir pipa', short: 'Pedir', icon: MapPin },
  { to: '/mis-pedidos', label: 'Mis pedidos', short: 'Pedidos', icon: ClipboardList },
]

function RouteFallback() {
  return (
    <div role="status" className="flex min-h-[40vh] flex-col items-center justify-center gap-3">
      <div className="h-8 w-8 animate-spin rounded-full border-4 border-line border-t-turquesa-600" aria-hidden />
      <p className="text-sm text-ink-muted">Cargando…</p>
    </div>
  )
}

/**
 * Shell del CLIENTE: cabecera compacta, navegación lateral (escritorio) o inferior
 * (móvil). La ventana no scrollea: cada pantalla lo hace dentro de su panel.
 * El pipero tiene su propio shell en src/provider.
 */
export function Layout() {
  const { user } = useAppAuth()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const { openDemoNotice } = useDemoNotice()
  // Pantalla de mapa: ocupa todo el panel, sin márgenes ni scroll propio.
  const fullBleed = pathname === '/pedir'
  // Detalle de pedido: en escritorio ocupa el alto del panel (sin scroll de página).
  const fitScreen = pathname.startsWith('/pedido/')

  if (!user) return null

  return (
    <div className="grid h-dvh grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden bg-surface md:grid-cols-[13rem_minmax(0,1fr)] md:grid-rows-[auto_minmax(0,1fr)]">
      <header className="col-span-full flex items-center justify-between gap-2 border-b border-line bg-surface-raised px-4 py-1.5 md:py-2">
        <Link to="/mis-pedidos" className="flex min-h-11 min-w-0 items-center gap-2" aria-label="Agua en tu Casa, ir a mis pedidos">
          <Logo size={30} decorative />
          <span className="titulo-md truncate text-ink max-[480px]:sr-only">Agua en tu Casa</span>
        </Link>
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <DemoNoticeChip />
          <Show when="signed-in">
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
          </Show>
          <Show when="signed-out">
            <Link
              to="/login"
              className="inline-flex min-h-11 items-center rounded-lg border border-line bg-surface-raised px-2.5 py-1.5 text-xs font-medium text-ink-muted hover:bg-surface"
            >
              Iniciar sesión
            </Link>
            <Link
              to="/login?modo=registro"
              className="inline-flex min-h-11 items-center rounded-lg bg-turquesa-600 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-turquesa-700"
            >
              Crear cuenta
            </Link>
          </Show>
        </div>
      </header>

      <nav
        aria-label="Secciones"
        className="row-start-3 border-t border-line bg-surface-raised pb-[env(safe-area-inset-bottom)] md:row-start-2 md:border-r md:border-t-0 md:pb-0"
      >
        <ul className="grid grid-cols-2 md:grid-cols-1 md:gap-1 md:p-2">
          {NAV_ITEMS.map(({ to, label, short, icon: Icon }) => (
            <li key={to}>
              <NavLink
                to={to}
                end
                className={({ isActive }) =>
                  `flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[11px] font-bold md:min-h-11 md:flex-row md:justify-start md:gap-2.5 md:rounded-xl md:px-3 md:py-2.5 md:text-sm ${
                    isActive
                      ? 'text-turquesa-700 md:bg-turquesa-100'
                      : 'text-ink-muted hover:text-ink md:hover:bg-surface-sunken'
                  }`
                }
              >
                <Icon className="h-5 w-5" aria-hidden />
                <span className="md:hidden">{short}</span>
                <span className="hidden md:inline">{label}</span>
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
        <div className="mx-2 mb-2 mt-1 hidden items-center gap-2 px-3 text-[11px] text-ink-subtle md:flex">
          Pagos con <img src={peyCodiLogo} alt="pey | CoDi" className="h-5 w-auto" />
        </div>
      </nav>

      <main className={fullBleed ? 'min-h-0 min-w-0' : 'min-h-0 min-w-0 overflow-x-hidden overflow-y-auto overscroll-contain'}>
        {fullBleed ? (
          <Suspense fallback={<RouteFallback />}>
            <Outlet />
          </Suspense>
        ) : (
          <div
            className={`mx-auto w-full min-w-0 px-4 py-4 md:px-6 ${
              fitScreen ? 'max-w-[96rem] lg:h-full lg:py-4' : 'max-w-5xl md:py-6'
            }`}
          >
            <Suspense fallback={<RouteFallback />}>
              <Outlet />
            </Suspense>
            {/* Móvil: lo que en escritorio vive en la barra lateral */}
            <footer className="mt-6 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 border-t border-line pt-3 text-[11px] text-ink-subtle md:hidden">
              <Link to="/privacidad" className="inline-flex min-h-11 items-center gap-1.5 font-bold hover:text-ink">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
                Aviso de privacidad
              </Link>
              <span className="inline-flex items-center gap-2">
                Pagos con <img src={peyCodiLogo} alt="pey | CoDi" className="h-5 w-auto" />
              </span>
            </footer>
          </div>
        )}
      </main>
    </div>
  )
}
