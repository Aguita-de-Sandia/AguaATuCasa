import { useClerk, useSignUp } from '@clerk/react'
import { useState, type FormEvent } from 'react'
import { goHome, HOME_URL, inputClass, primaryBtn, spanishError } from './authUtils'
import { GoogleButton, OrDivider } from './GoogleButton'

/** Crear cuenta: Google o correo + contraseña + código de verificación. */
export function SignUpForm() {
  const { signUp, fetchStatus } = useSignUp()
  const clerk = useClerk()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = fetchStatus === 'fetching'

  // Google va por la página de acceso de Clerk: si Clerk vuelve directo aquí desde Google trae
  // parámetros de más de 2 KB y el firewall de Amplify (CloudFront) responde 403.
  async function google() {
    setError(null)
    await clerk.redirectToSignUp({ signInForceRedirectUrl: HOME_URL(), signUpForceRedirectUrl: HOME_URL() })
  }

  async function create(e: FormEvent) {
    e.preventDefault()
    setError(null)
    const { error: err } = await signUp.password({ emailAddress: email.trim(), password })
    if (err) return setError(spanishError(err))
    const { error: sendErr } = await signUp.verifications.sendEmailCode()
    if (sendErr) setError(spanishError(sendErr))
    else setSent(true)
  }

  async function verify(e: FormEvent) {
    e.preventDefault()
    setError(null)
    const { error: err } = await signUp.verifications.verifyEmailCode({ code: code.trim() })
    if (err) return setError(spanishError(err))
    if (signUp.status === 'complete') {
      const { error: fin } = await signUp.finalize({ navigate: ({ decorateUrl }) => goHome(decorateUrl) })
      if (fin) setError(spanishError(fin))
    } else {
      setError('Falta un dato para crear tu cuenta. Usa "Abrir la página de acceso".')
    }
  }

  return (
    <div className="space-y-3">
      <GoogleButton onClick={() => void google()} disabled={busy} />
      <OrDivider />
      {!sent ? (
        <form onSubmit={(e) => void create(e)} className="space-y-2">
          <label className="block text-xs font-bold" htmlFor="su-email">
            Correo electrónico
          </label>
          <input
            id="su-email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={inputClass}
            placeholder="tu@correo.com"
          />
          <label className="block text-xs font-bold" htmlFor="su-pass">
            Contraseña
          </label>
          <input
            id="su-pass"
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={inputClass}
            placeholder="Mínimo 8 caracteres"
          />
          <button type="submit" disabled={busy || !email || password.length < 8} className={primaryBtn}>
            Crear cuenta
          </button>
        </form>
      ) : (
        <form onSubmit={(e) => void verify(e)} className="space-y-2">
          <label className="block text-xs font-bold" htmlFor="su-code">
            Código que enviamos a {email}
          </label>
          <input
            id="su-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            required
            value={code}
            onChange={(e) => setCode(e.target.value)}
            className={inputClass}
            placeholder="123456"
          />
          <button type="submit" disabled={busy || !code} className={primaryBtn}>
            Verificar y entrar
          </button>
          <button
            type="button"
            onClick={() => void signUp.verifications.sendEmailCode()}
            className="w-full text-xs font-bold text-turquesa-700 hover:underline"
          >
            Reenviar código
          </button>
        </form>
      )}
      {/* Protección anti-bots de Clerk para registros */}
      <div id="clerk-captcha" />
      {error && (
        <p role="alert" className="text-xs font-semibold text-error">
          {error}
        </p>
      )}
    </div>
  )
}
