import { AuthenticateWithRedirectCallback } from '@clerk/react'
import { HOME_URL } from './authUtils'

/** Vuelta de Google (/#/sso-callback): Clerk termina el acceso o el registro. */
export function SsoCallback() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-surface px-4 text-center text-sm text-ink-subtle">
      <p>Entrando a tu cuenta...</p>
      <AuthenticateWithRedirectCallback
        signInForceRedirectUrl={HOME_URL()}
        signUpForceRedirectUrl={HOME_URL()}
        signInUrl={`${window.location.origin}/#/login`}
        signUpUrl={`${window.location.origin}/#/login?modo=registro`}
      />
    </div>
  )
}
