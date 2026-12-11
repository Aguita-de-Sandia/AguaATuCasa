import { CheckCircle2, Truck, UserCheck } from 'lucide-react'
import { Logo } from '../components/Logo'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { getHomePathForRole, peekNext, takeNext, useAppAuth } from '../context/authState'
import type { UserRole } from '../types'

const ROLES: Array<{
  role: UserRole
  title: string
  subtitle: string
  icon: typeof UserCheck
}> = [
  {
    role: 'solicitante',
    title: 'Necesito agua',
    subtitle: 'Pides una pipa en el mapa, invitas a tus vecinos por WhatsApp y cada quien paga su parte.',
    icon: UserCheck,
  },
  {
    role: 'proveedor',
    title: 'Tengo una pipa',
    subtitle: 'El agente define tu tarifa contigo, recibes pedidos ya fondeados y entregas con foto.',
    icon: Truck,
  },
]

export function OnboardingPage() {
  const { user, selectRole } = useAppAuth()
  // Los vecinos solo existen por invitación: no es un rol que se elija aquí.
  const [selected, setSelected] = useState<UserRole>(
    user?.role === 'proveedor' ? 'proveedor' : 'solicitante',
  )
  const [saving, setSaving] = useState(false)
  const navigate = useNavigate()
  const autoJoin = useRef(false)

  // Llegó por un link de invitación: entra directo como cliente y regresa al link.
  useEffect(() => {
    if (autoJoin.current || !peekNext()?.startsWith('/unirse')) return
    autoJoin.current = true
    void selectRole('solicitante').then(() => navigate(takeNext() ?? '/', { replace: true }))
  }, [navigate, selectRole])

  async function handleSave() {
    setSaving(true)
    try {
      await selectRole(selected)
      navigate(takeNext() ?? getHomePathForRole(selected))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-surface px-4 py-10">
      <div className="w-full max-w-3xl space-y-6">
        <div className="text-center">
          <div className="mx-auto flex items-center justify-center gap-2">
            <Logo size={44} />
            <span className="titulo-lg text-ink">Agua en tu Casa</span>
          </div>
          <h1 className="mt-3 titulo-xl text-ink">
            ¿Cómo vas a usar Agua en tu Casa?
          </h1>
          <p className="mt-1 text-sm text-ink-muted">
            Cada hogar acepta, paga y confirma únicamente su propia parte.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {ROLES.map((item) => {
            const Icon = item.icon
            const active = selected === item.role
            return (
              <button
                key={item.role}
                type="button"
                onClick={() => setSelected(item.role)}
                className={`rounded-2xl border p-4 text-left transition ${
                  active
                    ? 'border-turquesa-600 bg-surface-raised ring-2 ring-turquesa-600/20'
                    : 'border-line bg-surface-raised hover:border-line-strong'
                }`}
              >
                <div className="flex items-center justify-between">
                  <Icon className={`h-5 w-5 ${active ? 'text-turquesa-600' : 'text-ink-subtle'}`} />
                  {active && <CheckCircle2 className="h-5 w-5 text-turquesa-600" />}
                </div>
                <h2 className="mt-3 titulo-md text-ink">{item.title}</h2>
                <p className="mt-1 text-xs text-ink-muted">{item.subtitle}</p>
              </button>
            )
          })}
        </div>

        <div className="flex justify-center">
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="rounded-xl bg-turquesa-600 px-8 py-3 text-sm font-bold text-white hover:bg-turquesa-700 active:bg-turquesa-800 disabled:opacity-50"
          >
            {saving ? 'Guardando...' : 'Continuar'}
          </button>
        </div>
      </div>
    </div>
  )
}
