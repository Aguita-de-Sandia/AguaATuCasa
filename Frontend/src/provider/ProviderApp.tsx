import { UserButton } from '@clerk/react'
import { Bot, House, Inbox, Tags, Truck, UserRound, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { NavLink, Route, Routes } from 'react-router-dom'
import { Logo } from '../components/Logo'
import { SideSwitcher } from '../components/SideSwitcher'
import { ProviderDeliveryPage } from '../pages/ProviderDeliveryPage'
import { ProviderInterviewPage } from '../pages/ProviderInterviewPage'
import { AgenteSection } from './sections/AgenteSection'
import { CuentaSection } from './sections/CuentaSection'
import { InicioSection } from './sections/InicioSection'
import { PedidosSection } from './sections/PedidosSection'
import { SolicitudesSection } from './sections/SolicitudesSection'
import { TarifaSection } from './sections/TarifaSection'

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
  return (
    <div className="grid h-dvh grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden bg-surface md:grid-cols-[13rem_minmax(0,1fr)] md:grid-rows-[auto_minmax(0,1fr)]">
      <header className="col-span-full flex items-center justify-between gap-2 border-b border-line bg-surface-raised px-4 py-2">
        <div className="flex items-center gap-2">
          <Logo size={28} decorative />
          <span className="titulo-md text-ink">Agua en tu Casa · Pipero</span>
        </div>
        <div className="flex items-center gap-2">
          <SideSwitcher compact />
          <UserButton />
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
      </nav>

      <main className="@container min-h-0 overflow-y-auto md:overflow-hidden">
        <Routes>
          <Route index element={<InicioSection />} />
          <Route path="solicitudes" element={<SolicitudesSection />} />
          <Route path="pedidos" element={<PedidosSection />} />
          <Route path="pedido/:id" element={<ScrollPanel><ProviderDeliveryPage /></ScrollPanel>} />
          <Route path="tarifa" element={<TarifaSection />} />
          <Route path="agente" element={<AgenteSection />} />
          <Route path="cuenta" element={<CuentaSection />} />
          <Route path="entrevista" element={<ScrollPanel><ProviderInterviewPage /></ScrollPanel>} />
          <Route path="*" element={<InicioSection />} />
        </Routes>
      </main>
    </div>
  )
}

/** Páginas heredadas más largas: scrollean dentro de su propio panel, no la página. */
function ScrollPanel({ children }: { children: ReactNode }) {
  return <div className="h-full overflow-y-auto p-3 md:p-4">{children}</div>
}
