import { useClerk } from '@clerk/react'
import { Droplets, Truck } from 'lucide-react'
import { useState } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { getHomePathForSide, getIntent, setIntent, takeNext, useAppAuth } from '../context/authState'
import { SignInForm } from '../components/auth/SignInForm'
import { SignUpForm } from '../components/auth/SignUpForm'
import type { Side } from '../types'

const CHOICES: Array<{ side: Side; title: string; subtitle: string; icon: typeof Droplets }> = [
  { side: 'cliente', title: 'Necesito agua (cliente)', subtitle: 'Pido una pipa y la comparto con mis vecinos.', icon: Droplets },
  { side: 'proveedor', title: 'Tengo una pipa (pipero)', subtitle: 'Recibo pedidos y entrego agua.', icon: Truck },
]

export function LoginPage() {
  const { isLoaded, isSignedIn, side } = useAppAuth()
  const location = useLocation()
  const clerk = useClerk()
  const [intent, setIntentState] = useState<Side | null>(() => getIntent())
  // Clerk manda aquí con ?modo=registro (p. ej. Google sin cuenta o al pedir el usuario)
  const [tab, setTab] = useState<'signin' | 'signup'>(() =>
    new URLSearchParams(location.search).get('modo') === 'registro' ? 'signup' : 'signin',
  )
  // En "Crear cuenta" primero se elige el tipo; después aparece el formulario.
  const [roleConfirmed, setRoleConfirmed] = useState(false)

  if (isLoaded && isSignedIn) {
    return <Navigate to={side ? (takeNext() ?? getHomePathForSide(side)) : '/onboarding'} replace />
  }

  const back = `${window.location.origin}/#/`

  function choose(s: Side) {
    setIntent(s)
    setIntentState(s)
  }

  function openHosted() {
    if (tab === 'signup' && intent) setIntent(intent)
    if (tab === 'signin') {
      void clerk.redirectToSignIn({ signInForceRedirectUrl: back, signUpForceRedirectUrl: back })
    } else {
      void clerk.redirectToSignUp({ signUpForceRedirectUrl: back, signInForceRedirectUrl: back })
    }
  }

  const showRoleChooser = tab === 'signup' && !roleConfirmed

  return (
    <div className="flex h-dvh items-center justify-center overflow-y-auto bg-ink px-4 py-4 text-white">
      <div className="grid w-full max-w-4xl grid-cols-1 items-center gap-4 md:grid-cols-2 md:gap-8">
        <div className="space-y-2 md:space-y-4">
          <img
            src="/logo-full.svg"
            alt="Agua en tu Casa"
            width={260}
            height={320}
            className="h-24 w-auto rounded-2xl bg-white p-2 md:h-36"
          />
          <h1 className="titulo-lg md:titulo-xl">Vecinos que cooperan, un agente que negocia.</h1>
          <p className="hidden text-sm leading-relaxed text-white/70 md:block">
            Organiza una pipa entre vecinos, negocia con nuestro agente sin comprometer tu dinero,
            acepta el contrato y fondea solo tu parte.
          </p>
        </div>

        <div className="space-y-3 rounded-3xl bg-surface-raised p-4 text-ink shadow-2xl md:p-5">
          <div className="flex rounded-xl bg-surface-sunken p-1" role="group" aria-label="Tipo de acceso">
            {(['signin', 'signup'] as const).map((t) => (
              <button
                key={t}
                type="button"
                aria-pressed={tab === t}
                onClick={() => {
                  setTab(t)
                  setRoleConfirmed(false)
                }}
                className={`flex-1 rounded-lg py-2 text-xs font-bold ${
                  tab === t ? 'bg-surface-raised text-ink shadow-2xs' : 'text-ink-muted'
                }`}
              >
                {t === 'signin' ? 'Iniciar sesión' : 'Crear cuenta'}
              </button>
            ))}
          </div>

          {tab === 'signin' && (
            <SignInForm />
          )}

          {showRoleChooser && (
            <fieldset className="space-y-2">
              <legend className="titulo-md text-ink">¿Cómo vas a usar Agua en tu Casa?</legend>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {CHOICES.map(({ side: s, title, subtitle, icon: Icon }) => {
                  const active = intent === s
                  return (
                    <label
                      key={s}
                      className={`flex cursor-pointer flex-col gap-1 rounded-2xl border p-3 transition has-focus-visible:ring-2 has-focus-visible:ring-turquesa-600 ${
                        active
                          ? 'border-turquesa-600 bg-turquesa-100/60 ring-2 ring-turquesa-600/20'
                          : 'border-line hover:border-line-strong'
                      }`}
                    >
                      <input
                        type="radio"
                        name="intent"
                        value={s}
                        checked={active}
                        onChange={() => choose(s)}
                        className="sr-only"
                      />
                      <Icon className={`h-5 w-5 ${active ? 'text-turquesa-600' : 'text-ink-subtle'}`} aria-hidden />
                      <span className="text-sm font-extrabold">{title}</span>
                      <span className="text-xs text-ink-muted">{subtitle}</span>
                    </label>
                  )
                })}
              </div>
              <p className="text-xs text-ink-muted">
                El tipo de cuenta se elige una vez; si luego necesitas el otro, lo agregas con el mismo correo.
              </p>
              <button
                type="button"
                disabled={!intent}
                onClick={() => {
                  if (intent) setIntent(intent)
                  setRoleConfirmed(true)
                }}
                className="w-full rounded-xl bg-turquesa-600 py-3 text-sm font-bold text-white hover:bg-turquesa-700 disabled:opacity-60"
              >
                {intent ? 'Continuar' : 'Elige una opción para continuar'}
              </button>
            </fieldset>
          )}

          {tab === 'signup' && roleConfirmed && (
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => setRoleConfirmed(false)}
                className="text-xs font-bold text-turquesa-700 hover:underline"
              >
                ← Cambiar tipo de cuenta (
                {intent === 'proveedor' ? 'pipero' : 'cliente'})
              </button>
              <SignUpForm />
            </div>
          )}

          <p className="text-center text-xs text-ink-muted">
            ¿Problemas?{' '}
            <button type="button" onClick={openHosted} className="font-bold text-turquesa-700 hover:underline">
              Abrir la página de acceso
            </button>
          </p>
        </div>
      </div>
    </div>
  )
}
