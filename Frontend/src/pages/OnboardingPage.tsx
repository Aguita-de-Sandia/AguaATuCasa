import { CheckCircle2, Lock, Truck, UserCheck } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Navigate } from 'react-router-dom'
import { Logo } from '../components/Logo'
import { getHomePathForSide, getIntent, peekNext, takeNext, useAppAuth } from '../context/authState'
import type { Side } from '../types'

const ROLES: Array<{ side: Side; title: string; subtitle: string; icon: typeof UserCheck }> = [
  {
    side: 'cliente',
    title: 'Necesito agua (cliente)',
    subtitle: 'Pides una pipa en el mapa, invitas a tus vecinos por WhatsApp y cada quien paga su parte.',
    icon: UserCheck,
  },
  {
    side: 'proveedor',
    title: 'Tengo una pipa (pipero)',
    subtitle: 'El agente define tu tarifa contigo, recibes pedidos ya fondeados y entregas con foto.',
    icon: Truck,
  },
]

export function OnboardingPage() {
  const { isLoaded, isSignedIn, side, chooseSide } = useAppAuth()
  const [selected, setSelected] = useState<Side>(() => getIntent() ?? 'cliente')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const autoJoin = useRef(false)

  // Llegó por un link de invitación: entra directo como cliente (salvo que quiera ser pipero).
  useEffect(() => {
    if (!isLoaded || !isSignedIn || side || autoJoin.current) return
    if (!peekNext()?.startsWith('/unirse') || getIntent() === 'proveedor') return
    autoJoin.current = true
    chooseSide('cliente').catch((err: unknown) => {
      setError(err instanceof Error ? err.message : 'No se pudo guardar tu elección.')
    })
  }, [isLoaded, isSignedIn, side, chooseSide])

  if (!isLoaded) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-surface text-sm text-ink-subtle">
        Cargando sesión...
      </div>
    )
  }
  if (!isSignedIn) return <Navigate to="/login" replace />
  // Ya elegido (cuenta fija): a su pantalla.
  if (side) return <Navigate to={takeNext() ?? getHomePathForSide(side)} replace />

  async function handleSave() {
    setSaving(true)
    setError(null)
    try {
      await chooseSide(selected)
    } catch (err) {
      // 409 role_locked trae su propio mensaje ("Esta cuenta ya está registrada como...").
      setError(err instanceof Error ? err.message : 'No se pudo guardar tu elección.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex min-h-dvh items-center justify-center overflow-y-auto bg-surface px-4 py-6">
      <div className="w-full max-w-3xl space-y-4">
        <div className="text-center">
          <div className="mx-auto flex items-center justify-center gap-2">
            <Logo size={36} />
            <span className="titulo-lg text-ink">Agua en tu Casa</span>
          </div>
          <h1 className="mt-2 titulo-xl text-ink">¿Cómo vas a usar Agua en tu Casa?</h1>
        </div>

        <fieldset>
          <legend className="sr-only">Tipo de cuenta</legend>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {ROLES.map((item) => {
              const Icon = item.icon
              const active = selected === item.side
              return (
                <label
                  key={item.side}
                  className={`cursor-pointer rounded-2xl border p-4 transition has-focus-visible:ring-2 has-focus-visible:ring-turquesa-600 ${
                    active
                      ? 'border-turquesa-600 bg-surface-raised ring-2 ring-turquesa-600/20'
                      : 'border-line bg-surface-raised hover:border-line-strong'
                  }`}
                >
                  <input
                    type="radio"
                    name="side"
                    value={item.side}
                    checked={active}
                    onChange={() => setSelected(item.side)}
                    className="sr-only"
                  />
                  <div className="flex items-center justify-between">
                    <Icon className={`h-5 w-5 ${active ? 'text-turquesa-600' : 'text-ink-subtle'}`} aria-hidden />
                    {active && <CheckCircle2 className="h-5 w-5 text-turquesa-600" aria-hidden />}
                  </div>
                  <span className="mt-2 block titulo-md text-ink">{item.title}</span>
                  <span className="mt-1 block text-xs text-ink-muted">{item.subtitle}</span>
                </label>
              )
            })}
          </div>
        </fieldset>

        <div className="flex items-start gap-2 rounded-xl border border-ambar-500/50 bg-ambar-50 p-3 text-xs text-ink">
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-ambar-500" aria-hidden />
          <p>
            <strong>Esta elección es permanente para esta cuenta.</strong> Si también tienes una pipa
            (o también necesitas agua), crea otra cuenta con otro correo.
          </p>
        </div>

        {error && (
          <p role="alert" className="rounded-xl border border-error/30 bg-error/10 px-3 py-2 text-xs font-bold text-error">
            {error}
          </p>
        )}

        <div className="flex justify-center">
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="rounded-xl bg-turquesa-600 px-8 py-3 text-sm font-bold text-white hover:bg-turquesa-700 active:bg-turquesa-800 disabled:opacity-50"
          >
            {saving ? 'Guardando...' : `Continuar como ${selected === 'proveedor' ? 'pipero' : 'cliente'}`}
          </button>
        </div>
      </div>
    </div>
  )
}
