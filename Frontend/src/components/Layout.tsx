import { Show, UserButton } from '@clerk/react'
import {
  Droplets,
  LogOut,
  MapPin,
  MessageSquare,
  PlusCircle,
  RotateCcw,
  Truck,
  Users,
} from 'lucide-react'
import { Logo } from './Logo'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { resetMockDb, USE_MOCKS } from '../api'
import { getHomePathForRole, useAppAuth } from '../context/authState'
import type { UserRole } from '../types'
import { StatusBadge } from './StatusBadge'

interface NavItem {
  to: string
  label: string
  icon: typeof Users
  roles: UserRole[]
}

const NAV_ITEMS: NavItem[] = [
  { to: '/pedir', label: 'Pedir pipa', icon: MapPin, roles: ['solicitante', 'vecino'] },
  { to: '/pedido/nuevo', label: 'Pedido con el agente', icon: PlusCircle, roles: ['solicitante'] },
  {
    to: USE_MOCKS ? '/pedido/ord-demo-1' : '/mis-pedidos',
    label: USE_MOCKS ? 'Pedido activo' : 'Mis pedidos',
    icon: Users,
    roles: ['solicitante', 'vecino'],
  },
  ...(USE_MOCKS
    ? [
        {
          to: '/unirse/SAUCES5000',
          label: 'Unirme (link)',
          icon: Droplets,
          roles: ['vecino'] as UserRole[],
        },
      ]
    : []),
  { to: '/proveedor', label: 'Pedidos proveedor', icon: Truck, roles: ['proveedor'] },
  { to: '/proveedor/entrevista', label: 'Mi tarifa', icon: MessageSquare, roles: ['proveedor'] },
]

export function Layout() {
  const { user, isClerkEnabled, selectRole, signOut } = useAppAuth()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  // Pantallas de mapa: ocupan toda la ventana, sin scroll ni márgenes.
  const fullBleed = pathname.startsWith('/pedir')

  if (!user) return null

  const visibleNav = NAV_ITEMS.filter((item) => item.roles.includes(user.role))

  async function handleSwitchRole(role: UserRole) {
    await selectRole(role)
    navigate(getHomePathForRole(role))
  }

  async function handleSignOut() {
    await signOut()
    navigate('/login')
  }

  function handleResetDemo() {
    resetMockDb()
    window.location.reload()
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
            {!isClerkEnabled && (
              <StatusBadge tone={USE_MOCKS ? 'amber' : 'emerald'}>
                {USE_MOCKS ? 'Mocks locales' : 'Modo demo'}
              </StatusBadge>
            )}
          </div>

          <div className="flex items-center gap-2">
            {!isClerkEnabled && (
            <div className="hidden items-center gap-1 rounded-xl border border-line bg-surface-sunken p-1 md:flex">
              {(['solicitante', 'vecino', 'proveedor'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => void handleSwitchRole(r)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                    user.role === r
                      ? 'bg-surface-raised text-turquesa-700 shadow-2xs'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  {r === 'solicitante'
                    ? 'Lupita'
                    : r === 'vecino'
                      ? 'Ariana'
                      : 'Proveedor'}
                </button>
              ))}
            </div>
            )}

            {USE_MOCKS && (
              <button
                type="button"
                onClick={handleResetDemo}
                title="Reiniciar datos mock"
                className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface-raised px-2.5 py-1.5 text-xs font-medium text-ink-muted hover:bg-surface"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Reiniciar</span>
              </button>
            )}

            {isClerkEnabled && (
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
                  const active = r === 'proveedor' ? user.role === 'proveedor' : user.role !== 'proveedor'
                  return (
                    <button
                      key={r}
                      type="button"
                      aria-pressed={active}
                      title={label}
                      onClick={() => {
                        if (!active) void handleSwitchRole(r)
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
            )}

            {isClerkEnabled ? (
              <>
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
              </>
            ) : (
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface-raised px-2.5 py-1.5 text-xs font-medium text-ink-muted hover:bg-surface"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Salir</span>
              </button>
            )}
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

            {!isClerkEnabled && (
            <div className="flex items-center gap-1 md:hidden">
              {(['solicitante', 'vecino', 'proveedor'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => void handleSwitchRole(r)}
                  className={`rounded-md px-2 py-1 text-[11px] font-semibold ${
                    user.role === r
                      ? 'bg-turquesa-600 text-white'
                      : 'bg-surface-raised text-ink-muted ring-1 ring-line'
                  }`}
                >
                  {r === 'solicitante' ? 'Lupita' : r === 'vecino' ? 'Ariana' : 'Prov.'}
                </button>
              ))}
            </div>
            )}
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
