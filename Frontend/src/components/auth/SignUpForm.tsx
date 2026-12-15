import { useSignUp } from '@clerk/react'
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { goHome, inputClass, primaryBtn, spanishError } from './authUtils'

/** Crear cuenta: correo + contraseña + código de verificación (todo dentro de la app). */
export function SignUpForm() {
  const { signUp, fetchStatus } = useSignUp()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [accepted, setAccepted] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = fetchStatus === 'fetching'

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
      setError('Falta un dato para crear tu cuenta. Inténtalo de nuevo.')
    }
  }

  return (
    <div className="space-y-3">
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
          <div className="flex items-start gap-2 pt-1">
            <input
              id="su-privacy"
              type="checkbox"
              required
              checked={accepted}
              onChange={(e) => setAccepted(e.target.checked)}
              className="mt-0.5 h-5 w-5 shrink-0 accent-turquesa-600"
            />
            <label htmlFor="su-privacy" className="text-xs text-ink">
              Leí y acepto el Aviso de privacidad
            </label>
          </div>
          <p className="text-xs text-ink-muted">
            Al crear tu cuenta aceptas el{' '}
            <Link to="/privacidad" className="font-bold text-turquesa-700 underline">
              Aviso de privacidad
            </Link>
            .
          </p>
          <button type="submit" disabled={busy || !email || password.length < 8 || !accepted} className={primaryBtn}>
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
