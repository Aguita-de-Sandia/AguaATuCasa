import { useSignIn } from '@clerk/react'
import { useState, type FormEvent } from 'react'
import { setActiveSide } from '../../context/activeSide'
import { clerkCode, goHome, inputClass, primaryBtn, spanishError } from './authUtils'

type Mode = 'password' | 'trust' | 'reset-code' | 'reset-new'

/**
 * Iniciar sesión dentro de la app: correo + contraseña (sin salir a otra página).
 * Nada de redirecciones: la vuelta de Clerk trae parámetros de más de 2 KB y el
 * firewall de Amplify responde 403. Contraseña olvidada → código al correo.
 */
export function SignInForm() {
  const { signIn, fetchStatus } = useSignIn()
  const [mode, setMode] = useState<Mode>('password')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  const busy = fetchStatus === 'fetching'

  async function finish() {
    // Sesión nueva: sin modo heredado. Con un solo perfil entra directo a ese;
    // con los dos, el onboarding pregunta con cuál entra.
    setActiveSide(null)
    const { error: fin } = await signIn.finalize({ navigate: ({ decorateUrl }) => goHome(decorateUrl) })
    if (fin) setError(spanishError(fin))
  }

  /** Clerk puede pedir un código extra la primera vez en un dispositivo. */
  async function afterFirstFactor() {
    if (signIn.status === 'complete') return finish()
    if (signIn.status === 'needs_second_factor' || signIn.status === 'needs_client_trust') {
      const { error: err } = await signIn.mfa.sendEmailCode()
      if (err) return setError(spanishError(err))
      setCode('')
      setInfo(`Por seguridad te mandamos un código a ${email.trim()}.`)
      setMode('trust')
      return
    }
    setError('No pudimos completar el acceso. Inténtalo de nuevo.')
  }

  async function submitPassword(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setInfo(null)
    const { error: err } = await signIn.password({ identifier: email.trim(), password })
    if (err) {
      if (clerkCode(err) === 'strategy_for_user_invalid')
        return setError('Esta cuenta aún no tiene contraseña. Usa "¿Olvidaste tu contraseña?" para crear una.')
      return setError(spanishError(err))
    }
    await afterFirstFactor()
  }

  async function verifyTrust(e: FormEvent) {
    e.preventDefault()
    setError(null)
    const { error: err } = await signIn.mfa.verifyEmailCode({ code: code.trim() })
    if (err) return setError(spanishError(err))
    if (signIn.status === 'complete') await finish()
    else setError('No pudimos completar el acceso. Inténtalo de nuevo.')
  }

  async function startReset() {
    setError(null)
    setInfo(null)
    if (!email.trim()) return setError('Escribe tu correo para mandarte el código.')
    const { error: createErr } = await signIn.create({ identifier: email.trim() })
    if (createErr) return setError(spanishError(createErr))
    const { error: err } = await signIn.resetPasswordEmailCode.sendCode()
    if (err) return setError(spanishError(err))
    setCode('')
    setInfo(`Te mandamos un código a ${email.trim()}.`)
    setMode('reset-code')
  }

  async function verifyReset(e: FormEvent) {
    e.preventDefault()
    setError(null)
    const { error: err } = await signIn.resetPasswordEmailCode.verifyCode({ code: code.trim() })
    if (err) return setError(spanishError(err))
    setInfo('Código correcto. Ahora elige tu nueva contraseña.')
    setMode('reset-new')
  }

  async function submitNewPassword(e: FormEvent) {
    e.preventDefault()
    setError(null)
    const { error: err } = await signIn.resetPasswordEmailCode.submitPassword({ password: newPassword })
    if (err) return setError(spanishError(err))
    await afterFirstFactor()
  }

  function back() {
    setMode('password')
    setError(null)
    setInfo(null)
    setCode('')
  }

  return (
    <div className="space-y-3">
      {mode === 'password' && (
        <form onSubmit={(e) => void submitPassword(e)} className="space-y-2">
          <label className="block text-xs font-bold" htmlFor="si-email">
            Correo electrónico
          </label>
          <input
            id="si-email"
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={inputClass}
            placeholder="tu@correo.com"
          />
          <label className="block text-xs font-bold" htmlFor="si-password">
            Contraseña
          </label>
          <input
            id="si-password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={inputClass}
          />
          <button type="submit" disabled={busy || !email || !password} className={primaryBtn}>
            {busy ? 'Entrando...' : 'Iniciar sesión'}
          </button>
          <button
            type="button"
            onClick={() => void startReset()}
            disabled={busy}
            className="w-full py-1 text-center text-xs font-bold text-turquesa-700 hover:underline"
          >
            ¿Olvidaste tu contraseña? Te mandamos un código
          </button>
        </form>
      )}

      {(mode === 'trust' || mode === 'reset-code') && (
        <form onSubmit={(e) => void (mode === 'trust' ? verifyTrust(e) : verifyReset(e))} className="space-y-2">
          <label className="block text-xs font-bold" htmlFor="si-code">
            Código que enviamos a {email.trim()}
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
            {busy ? 'Verificando...' : 'Verificar código'}
          </button>
          <button type="button" onClick={back} className="w-full py-1 text-center text-xs font-bold text-ink-muted hover:underline">
            ← Volver
          </button>
        </form>
      )}

      {mode === 'reset-new' && (
        <form onSubmit={(e) => void submitNewPassword(e)} className="space-y-2">
          <label className="block text-xs font-bold" htmlFor="si-new">
            Nueva contraseña
          </label>
          <input
            id="si-new"
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className={inputClass}
            placeholder="Mínimo 8 caracteres"
          />
          <button type="submit" disabled={busy || newPassword.length < 8} className={primaryBtn}>
            {busy ? 'Guardando...' : 'Guardar y entrar'}
          </button>
        </form>
      )}

      {info && !error && <p className="text-xs text-ink-muted">{info}</p>}
      {error && (
        <p role="alert" className="rounded-xl border border-error/30 bg-error/10 px-3 py-2 text-xs font-bold text-error">
          {error}
        </p>
      )}
    </div>
  )
}
