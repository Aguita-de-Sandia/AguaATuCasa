import { Show, UserButton } from '@clerk/react'
import { MapPin, PlusCircle, Users } from 'lucide-react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { useAppAuth } from '../context/authState'
import { Logo } from './Logo'
import { SideSwitcher } from './SideSwitcher'

const NAV_ITEMS = [
  { to: '/pedir', label: 'Pedir pipa', icon: MapPin },
  { to: '/pedido/nuevo', label: 'Pedido con el agente', icon: PlusCircle },
  { to: '/mis-pedidos', label: 'Mis pedidos', icon: Users },
]

/** Layout del CLIENTE. El pipero tiene su propio shell en src/provider. */
export function Layout() {
  const { user } = useAppAuth()
  const { pathname } = useLocation()
  // Pantallas de mapa: ocupan toda la ventana, sin scroll ni márgenes.
  const fullBleed = pathname.startsWith('/pedir')

  if (!user) return null

  return (
    <div
      className={
        fullBleed
          ? 'flex h-dvh min-h-0 flex-col overflow-hidden bg-surface'
          : 'min-h-screen bg-surface pb-16 md:pb-8 lg:flex lg:h-dvh lg:min-h-0 lg:flex-col lg:overflow-hidden lg:pb-0'
      }
    >
      <header className="sticky top-0 z-30 border-b border-line bg-surface-raised/95 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-4 py-3">
          <div className="flex items-center gap-2">
            <Logo size={32} decorative />
            <span className="titulo-md text-ink">
              Agua en tu Casa
            </span>
          </div>

          <div className="flex items-center gap-2">
            <Show when="signed-in">
              <UserButton />
            </Show>
            <Show when="signed-out">
              <Link
                to="/login"
                className="rounded-lg border border-line bg-surface-raised px-2.5 py-1.5 text-xs font-medium text-ink-muted hover:bg-surface"
              >
                Iniciar sesión
              </Link>
              <Link
                to="/login?modo=registro"
                className="rounded-lg bg-turquesa-600 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-turquesa-700"
              >
                Crear cuenta
              </Link>
            </Show>
          </div>
        </div>

        {/* Navegación principal */}
        <div className="border-t border-line bg-surface/80 px-4 py-2">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2">
            <nav className="flex flex-wrap items-center gap-1.5">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    className={({ isActive }) =>
                      `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                        isActive
                          ? 'bg-turquesa-600 text-white'
                          : 'bg-surface-raised text-ink-muted ring-1 ring-line hover:bg-surface-sunken'
                      }`
                    }
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {item.label}
                  </NavLink>
                )
              })}
            </nav>

            <SideSwitcher />
          </div>
        </div>
      </header>

      <main
        className={
          fullBleed
            ? 'min-h-0 w-full flex-1'
            : 'mx-auto w-full max-w-6xl px-4 pt-4 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:pb-4'
        }
      >
        <Outlet />
      </main>

    </div>
  )
}
