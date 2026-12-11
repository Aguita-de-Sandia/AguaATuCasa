import { SignIn, SignUp } from '@clerk/react'
import { Logo } from '../components/Logo'
import { ArrowRight, Truck, UserCheck, Users } from 'lucide-react'
import { useState } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { getHomePathForRole, takeNext, useAppAuth } from '../context/authState'
import type { UserRole } from '../types'

// Clerk dentro de nuestra tarjeta: sin segunda tarjeta, sin título ni pie
// (las pestañas ya dicen "Iniciar sesión" / "Crear cuenta").
const EMBEDDED_CLERK = {
  elements: {
    rootBox: { width: '100%' },
    cardBox: { width: '100%', maxWidth: 'none', boxShadow: 'none', border: 0, borderRadius: 0 },
    card: { boxShadow: 'none', border: 0, padding: '0.25rem 0 0', gap: '1rem', background: 'transparent' },
    header: { display: 'none' },
    footer: { display: 'none' },
  },
}

export function LoginPage() {
  const { isLoaded, isSignedIn, isClerkEnabled, user, signInDemo } = useAppAuth()
  const location = useLocation()
  // Clerk manda aquí con ?modo=registro (p. ej. Google sin cuenta o al pedir el usuario)
  const [tab, setTab] = useState<'signin' | 'signup'>(() =>
    new URLSearchParams(location.search).get('modo') === 'registro' ? 'signup' : 'signin',
  )
  const navigate = useNavigate()

  if (isLoaded && isSignedIn) {
    return (
      <Navigate
        to={user ? (takeNext() ?? getHomePathForRole(user.role)) : '/onboarding'}
        replace
      />
    )
  }

  function handleDemo(role?: UserRole) {
    signInDemo(role)
    navigate(role ? getHomePathForRole(role) : '/onboarding')
  }

  return (
    <div className="flex h-dvh items-center justify-center overflow-hidden bg-ink px-4 py-4 text-white">
      <div className="grid w-full max-w-4xl grid-cols-1 items-center gap-4 md:grid-cols-2 md:gap-8">
        <div className="space-y-2 md:space-y-4">
          <div className="inline-flex items-center gap-2 rounded-full bg-turquesa-600/20 px-3 py-1 text-xs font-semibold text-turquesa-100 ring-1 ring-turquesa-400/30">
            <Logo size={24} onDark />
            Agua en tu Casa · Hackathon MVP
          </div>
          <h1 className="titulo-lg md:titulo-xl">
            Vecinos que cooperan, un agente que negocia.
          </h1>
          <p className="hidden text-sm leading-relaxed text-white/70 md:block">
            Organiza una pipa entre vecinos, negocia con nuestro agente sin comprometer tu dinero,
            acepta la misma versión y fondea solo tu parte.
          </p>
        </div>

        <div className="rounded-3xl bg-surface-raised p-4 text-ink shadow-2xl md:p-5">
          {isClerkEnabled ? (
            <div className="space-y-3">
              <div className="flex rounded-xl bg-surface-sunken p-1">
                <button
                  type="button"
                  onClick={() => setTab('signin')}
                  className={`flex-1 rounded-lg py-2 text-xs font-bold ${
                    tab === 'signin' ? 'bg-surface-raised text-ink shadow-2xs' : 'text-ink-muted'
                  }`}
                >
                  Iniciar sesión
                </button>
                <button
                  type="button"
                  onClick={() => setTab('signup')}
                  className={`flex-1 rounded-lg py-2 text-xs font-bold ${
                    tab === 'signup' ? 'bg-surface-raised text-ink shadow-2xs' : 'text-ink-muted'
                  }`}
                >
                  Crear cuenta
                </button>
              </div>
              <div className="flex justify-center">
                {tab === 'signin' ? (
                  <SignIn
                    routing="hash"
                    signUpUrl="/login?modo=registro"
                    forceRedirectUrl="/"
                    signUpForceRedirectUrl="/"
                    appearance={EMBEDDED_CLERK}
                  />
                ) : (
                  <SignUp
                    routing="hash"
                    signInUrl="/login"
                    forceRedirectUrl="/"
                    signInForceRedirectUrl="/"
                    appearance={EMBEDDED_CLERK}
                  />
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div>
                <span className="inline-block rounded-full bg-ambar-50 px-2.5 py-0.5 nota font-bold text-pendiente">
                  Modo Demo (sin VITE_CLERK_PUBLISHABLE_KEY)
                </span>
                <h2 className="mt-2 cifra-lg">Entrar con una persona</h2>
              </div>

              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => handleDemo('solicitante')}
                  className="flex w-full items-center justify-between rounded-xl border border-line p-3 text-left hover:border-turquesa-400 hover:bg-turquesa-100"
                >
                  <div className="flex items-center gap-3">
                    <UserCheck className="h-5 w-5 text-turquesa-600" />
                    <div>
                      <p className="text-sm font-bold">Lupita · Solicitante</p>
                      <p className="text-xs text-ink-subtle">Crea pedido, invita y busca pipa</p>
                    </div>
                  </div>
                  <ArrowRight className="h-4 w-4 text-ink-subtle" />
                </button>

                <button
                  type="button"
                  onClick={() => handleDemo('vecino')}
                  className="flex w-full items-center justify-between rounded-xl border border-line p-3 text-left hover:border-turquesa-400 hover:bg-turquesa-100"
                >
                  <div className="flex items-center gap-3">
                    <Users className="h-5 w-5 text-turquesa-600" />
                    <div>
                      <p className="text-sm font-bold">Ariana · Vecina</p>
                      <p className="text-xs text-ink-subtle">Se une por link, acepta y paga su parte</p>
                    </div>
                  </div>
                  <ArrowRight className="h-4 w-4 text-ink-subtle" />
                </button>

                <button
                  type="button"
                  onClick={() => handleDemo('proveedor')}
                  className="flex w-full items-center justify-between rounded-xl border border-line p-3 text-left hover:border-en-entrega/50 hover:bg-azul-cielo-100"
                >
                  <div className="flex items-center gap-3">
                    <Truck className="h-5 w-5 text-en-entrega" />
                    <div>
                      <p className="text-sm font-bold">Don Beto · Proveedor</p>
                      <p className="text-xs text-ink-subtle">Acepta pedidos y registra entrega con foto</p>
                    </div>
                  </div>
                  <ArrowRight className="h-4 w-4 text-ink-subtle" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => handleDemo(undefined)}
                className="w-full rounded-xl bg-ink py-2.5 text-xs font-bold text-white hover:bg-ink/90"
              >
                Elegir rol en Onboarding
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
