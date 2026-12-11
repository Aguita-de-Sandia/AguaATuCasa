import type { ReactNode } from 'react'
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { SsoCallback } from './components/auth/SsoCallback'
import { Layout } from './components/Layout'
import { AppAuthProvider } from './context/AuthContext'
import { getHomePathForSide, rememberNext, takeNext, useAppAuth } from './context/authState'
import { JoinOrderPage } from './pages/JoinOrderPage'
import { MyOrdersPage } from './pages/MyOrdersPage'
import { LoginPage } from './pages/LoginPage'
import { NewOrderPage } from './pages/NewOrderPage'
import { OnboardingPage } from './pages/OnboardingPage'
import { PedirPipaPage } from './pages/PedirPipaPage'
import { OrderDetailPage } from './pages/OrderDetailPage'
import { ProviderApp } from './provider/ProviderApp'
import type { Side } from './types'

function FullScreenMessage({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-surface px-4 text-center text-sm text-ink-subtle">
      <div className="space-y-3">{children}</div>
    </div>
  )
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { isLoaded, isSignedIn, hasCompletedOnboarding, meError, refreshMe } = useAppAuth()
  const location = useLocation()

  if (!isLoaded) return <FullScreenMessage>Cargando sesión...</FullScreenMessage>

  if (!isSignedIn) {
    rememberNext(location.pathname + location.search)
    return <Navigate to="/login" replace />
  }

  // Sin /api/me no sabemos el lado de la cuenta: no se manda a nadie al onboarding por error.
  if (meError && !hasCompletedOnboarding) {
    return (
      <FullScreenMessage>
        <p role="alert" className="font-semibold text-error">
          {meError}
        </p>
        <button
          type="button"
          onClick={() => void refreshMe()}
          className="rounded-xl bg-turquesa-600 px-4 py-2 text-xs font-bold text-white hover:bg-turquesa-700"
        >
          Reintentar
        </button>
      </FullScreenMessage>
    )
  }

  if (!hasCompletedOnboarding) {
    rememberNext(location.pathname + location.search)
    return <Navigate to="/onboarding" replace />
  }

  return <>{children}</>
}

/** Una cuenta es cliente o pipero para siempre: cada lado solo ve sus rutas. */
function RequireRole({ side, children }: { side: Side; children: ReactNode }) {
  const { side: mySide } = useAppAuth()
  return (
    <RequireAuth>
      {mySide && mySide !== side ? <Navigate to={getHomePathForSide(mySide)} replace /> : children}
    </RequireAuth>
  )
}

function RoleHomeRedirect() {
  const { side } = useAppAuth()
  if (!side) return <Navigate to="/login" replace />
  return <Navigate to={takeNext() ?? getHomePathForSide(side)} replace />
}

export default function App() {
  return (
    <AppAuthProvider>
      <HashRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/sso-callback" element={<SsoCallback />} />
          <Route path="/onboarding" element={<OnboardingPage />} />
          <Route
            path="/"
            element={
              <RequireAuth>
                <RoleHomeRedirect />
              </RequireAuth>
            }
          />

          {/* Cliente */}
          <Route
            element={
              <RequireRole side="cliente">
                <Layout />
              </RequireRole>
            }
          >
            <Route path="/pedir" element={<PedirPipaPage />} />
            <Route path="/pedido/nuevo" element={<NewOrderPage />} />
            <Route path="/mis-pedidos" element={<MyOrdersPage />} />
            <Route path="/pedido/:id" element={<OrderDetailPage />} />
            <Route path="/unirse/:code" element={<JoinOrderPage />} />
          </Route>

          {/* Pipero: ProviderApp trae su propio encabezado y rutas internas */}
          <Route
            path="/proveedor/*"
            element={
              <RequireRole side="proveedor">
                <ProviderApp />
              </RequireRole>
            }
          />

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </HashRouter>
    </AppAuthProvider>
  )
}
