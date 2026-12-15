import { lazy, Suspense, type ReactNode } from 'react'
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { DemoNoticeProvider } from './components/DemoNotice'
import { Layout } from './components/Layout'
import { AppAuthProvider } from './context/AuthContext'
import { getHomePathForSide, rememberNext, takeNext, useAppAuth } from './context/authState'
import type { Side } from './types'

// Cada pantalla se baja solo cuando se visita (los exports son nombrados, de ahí el .then).
const LoginPage = lazy(() => import('./pages/LoginPage').then((m) => ({ default: m.LoginPage })))
const PrivacyPage = lazy(() => import('./pages/PrivacyPage').then((m) => ({ default: m.PrivacyPage })))
const OnboardingPage = lazy(() => import('./pages/OnboardingPage').then((m) => ({ default: m.OnboardingPage })))
const PedirPipaPage = lazy(() => import('./pages/PedirPipaPage').then((m) => ({ default: m.PedirPipaPage })))
const MyOrdersPage = lazy(() => import('./pages/MyOrdersPage').then((m) => ({ default: m.MyOrdersPage })))
const OrderDetailPage = lazy(() => import('./pages/OrderDetailPage').then((m) => ({ default: m.OrderDetailPage })))
const JoinOrderPage = lazy(() => import('./pages/JoinOrderPage').then((m) => ({ default: m.JoinOrderPage })))
const ProviderApp = lazy(() => import('./provider/ProviderApp').then((m) => ({ default: m.ProviderApp })))

/** Esqueleto ligero mientras se baja el código de una pantalla. */
function PageSkeleton() {
  return (
    <div role="status" className="flex h-full min-h-[40vh] w-full flex-col items-center justify-center gap-3 bg-surface">
      <div className="h-10 w-10 animate-spin rounded-full border-4 border-line border-t-turquesa-600" aria-hidden />
      <p className="text-sm text-ink-muted">Cargando…</p>
    </div>
  )
}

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
        <DemoNoticeProvider>
        <Suspense fallback={<PageSkeleton />}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/privacidad" element={<PrivacyPage />} />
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
            <Route path="/pedido/nuevo" element={<Navigate to="/pedir" replace />} />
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
        </Suspense>
        </DemoNoticeProvider>
      </HashRouter>
    </AppAuthProvider>
  )
}
