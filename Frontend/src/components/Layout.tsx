import { Show, UserButton } from '@clerk/react'
import {
  Droplets,
  MapPin,
  MessageSquare,
  PlusCircle,
  Truck,
  Users,
} from 'lucide-react'
import { Logo } from './Logo'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { getHomePathForRole, useAppAuth } from '../context/authState'
import type { UserRole } from '../types'

interface NavItem {
  to: string
  label: string
  icon: typeof Users
  roles: UserRole[]
}

const NAV_ITEMS: NavItem[] = [
  { to: '/pedir', label: 'Pedir pipa', icon: MapPin, roles: ['solicitante', 'vecino', 'proveedor'] },
  { to: '/pedido/nuevo', label: 'Pedido con el agente', icon: PlusCircle, roles: ['solicitante'] },
  { to: '/mis-pedidos', label: 'Mis pedidos', icon: Users, roles: ['solicitante', 'vecino'] },
  { to: '/proveedor', label: 'Pedidos proveedor', icon: Truck, roles: ['proveedor'] },
  { to: '/proveedor/entrevista', label: 'Mi tarifa', icon: MessageSquare, roles: ['proveedor'] },
]

export function Layout() {
  const { user, selectRole } = useAppAuth()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  // Pantallas de mapa: ocupan toda la ventana, sin scroll ni márgenes.
  const fullBleed = pathname.startsWith('/pedir')

  if (!user) return null

  const visibleNav = NAV_ITEMS.filter((item) => item.roles.includes(user.role))

  const inProviderArea = pathname.startsWith('/proveedor')

  async function handleSwitchRole(role: UserRole) {
    await selectRole(role)
    // "Necesito agua" va a Pedir pipa; "Tengo una pipa" al panel del pipero.
    navigate(role === 'proveedor' ? '/proveedor' : getHomePathForRole(role))
  }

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
            <Logo size={32} />
            <span className="titulo-md text-ink">
              Agua en tu Casa
            </span>
          </div>

          <div className="flex items-center gap-2">
            <div
                role="group"
                aria-label="Cómo usas Agua en tu Casa"
                className="flex items-center gap-1 rounded-xl border border-line bg-surface-sunken p-1"
              >
                {(
                  [
                    ['solicitante', 'Necesito agua', Droplets],
                    ['proveedor', 'Tengo una pipa', Truck],
                  ] as const
                ).map(([r, label, Icon]) => {
                  const active = r === 'proveedor' ? inProviderArea : !inProviderArea
                  // Si el rol guardado no coincide con la vista, el clic lo corrige.
                  const needsSwitch = r === 'proveedor' ? !active : !active || user.role === 'proveedor'
                  return (
                    <button
                      key={r}
                      type="button"
                      aria-pressed={active}
                      title={label}
                      onClick={() => {
                        if (needsSwitch) void handleSwitchRole(r)
                      }}
                      className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold transition ${
                        active
                          ? 'bg-surface-raised text-turquesa-700 shadow-2xs'
                          : 'text-ink-muted hover:text-ink'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" aria-hidden />
                      <span className="hidden sm:inline">{label}</span>
                    </button>
                  )
                })}
            </div>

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
              {visibleNav.map((item) => {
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
