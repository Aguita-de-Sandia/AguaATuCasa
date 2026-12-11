import { SignIn, SignUp } from '@clerk/react'
import { Logo } from '../components/Logo'
import { useState } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { getHomePathForRole, takeNext, useAppAuth } from '../context/authState'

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
  const { isLoaded, isSignedIn, user } = useAppAuth()
  const location = useLocation()
  // Clerk manda aquí con ?modo=registro (p. ej. Google sin cuenta o al pedir el usuario)
  const [tab, setTab] = useState<'signin' | 'signup'>(() =>
    new URLSearchParams(location.search).get('modo') === 'registro' ? 'signup' : 'signin',
  )

  if (isLoaded && isSignedIn) {
    return (
      <Navigate
        to={user ? (takeNext() ?? getHomePathForRole(user.role)) : '/onboarding'}
        replace
      />
    )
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
        </div>
      </div>
    </div>
  )
}
