import { useClerk, useSignIn } from '@clerk/react'
import { useState, type FormEvent } from 'react'
import { goHome, HOME_URL, inputClass, primaryBtn, spanishError } from './authUtils'
import { GoogleButton, OrDivider } from './GoogleButton'

/** Iniciar sesión: Google o correo + código (sin elegir tipo de cuenta). */
export function SignInForm() {
  const { signIn, fetchStatus } = useSignIn()
  const clerk = useClerk()
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = fetchStatus === 'fetching'

  // Google va por la página de acceso de Clerk: si Clerk vuelve directo aquí desde Google trae
  // parámetros de más de 2 KB y el firewall de Amplify (CloudFront) responde 403.
  async function google() {
    setError(null)
    await clerk.redirectToSignIn({ signInForceRedirectUrl: HOME_URL(), signUpForceRedirectUrl: HOME_URL() })
  }

  async function sendCode(e: FormEvent) {
    e.preventDefault()
    setError(null)
    const { error: err } = await signIn.emailCode.sendCode({ emailAddress: email.trim() })
    if (err) setError(spanishError(err))
    else setSent(true)
  }

  async function verify(e: FormEvent) {
    e.preventDefault()
    setError(null)
    const { error: err } = await signIn.emailCode.verifyCode({ code: code.trim() })
    if (err) return setError(spanishError(err))
    if (signIn.status === 'complete') {
      const { error: fin } = await signIn.finalize({ navigate: ({ decorateUrl }) => goHome(decorateUrl) })
      if (fin) setError(spanishError(fin))
    } else {
      setError('Se necesita un paso más para entrar. Usa "Abrir la página de acceso".')
    }
  }

  return (
    <div className="space-y-3">
      <GoogleButton onClick={() => void google()} disabled={busy} />
      <OrDivider />
      {!sent ? (
        <form onSubmit={(e) => void sendCode(e)} className="space-y-2">
          <label className="block text-xs font-bold" htmlFor="si-email">
            Correo electrónico
          </label>
          <input
            id="si-email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={inputClass}
            placeholder="tu@correo.com"
          />
          <button type="submit" disabled={busy || !email} className={primaryBtn}>
            Enviarme un código
          </button>
        </form>
      ) : (
        <form onSubmit={(e) => void verify(e)} className="space-y-2">
          <label className="block text-xs font-bold" htmlFor="si-code">
            Código que enviamos a {email}
          </label>
          <input
            id="si-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            required
            value={code}
            onChange={(e) => setCode(e.target.value)}
            className={inputClass}
            placeholder="123456"
          />
          <button type="submit" disabled={busy || !code} className={primaryBtn}>
            Entrar
          </button>
          <button
            type="button"
            onClick={() => {
              setSent(false)
              setCode('')
              setError(null)
            }}
            className="w-full text-xs font-bold text-turquesa-700 hover:underline"
          >
            Usar otro correo o pedir un código nuevo
          </button>
        </form>
      )}
      {error && (
        <p role="alert" className="text-xs font-semibold text-error">
          {error}
        </p>
      )}
    </div>
  )
}
