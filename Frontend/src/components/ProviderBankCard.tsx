import { Landmark } from 'lucide-react'
import peyCodiLogo from '../assets/pey-codi.svg'
import { useEffect, useState, type FormEvent } from 'react'
import { DEMO_FALLBACK_MESSAGE, usePaymentsConfig } from '../hooks/usePaymentsConfig'
import { useBankAccount } from '../hooks/useBankAccount'
import { normalizeClabe, validateClabe } from '../lib/clabe'
import type { BankAccount, CodiBankStatus } from '../types'
import { StatusBadge } from './StatusBadge'

const STATUS_INFO: Record<CodiBankStatus, { tone: 'amber' | 'sky' | 'emerald' | 'rose'; label: string; text: string }> = {
  PENDING: {
    tone: 'amber',
    label: 'Pendiente',
    text: 'Recibimos tu cuenta y falta enviarla a CoDi.',
  },
  PROCESSING: {
    tone: 'sky',
    label: 'En proceso',
    text: 'Banxico está activando tu cuenta para CoDi; puede tardar hasta 5 días hábiles.',
  },
  ACTIVE: {
    tone: 'emerald',
    label: 'Activa',
    text: 'Tu cuenta está activa: los pagos de tus clientes con CoDi llegan directo a ella.',
  },
  ERROR: {
    tone: 'rose',
    label: 'Con error',
    text: 'No pudimos activar tu cuenta. Revisa los datos y vuelve a registrarla.',
  },
}

const inputCls =
  'mt-1 w-full rounded-xl border border-line bg-surface-sunken px-3 py-2 text-sm text-ink placeholder:text-ink-subtle focus:border-turquesa-600 focus:outline-none focus:ring-2 focus:ring-turquesa-400/40'

export function ProviderBankCard({ onBankChange }: { onBankChange?: (bank: BankAccount | null) => void } = {}) {
  const { bank, loading, saving, error, save } = useBankAccount()
  const demo = usePaymentsConfig()
  useEffect(() => {
    if (!loading) onBankChange?.(bank)
  }, [bank, loading, onBankChange])
  const [editing, setEditing] = useState(false)
  const [alias, setAlias] = useState('')
  const [name, setName] = useState('')
  const [clabe, setClabe] = useState('')
  const [entity, setEntity] = useState<'BUSINESS' | 'PERSON'>('PERSON')
  const [taxId, setTaxId] = useState('')
  const [touched, setTouched] = useState(false)

  const clabeError = clabe ? validateClabe(clabe) : null
  const showForm = !bank || editing

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setTouched(true)
    if (validateClabe(clabe) || !alias.trim() || !name.trim()) return
    const ok = await save({
      alias: alias.trim(),
      name: name.trim(),
      clabe: normalizeClabe(clabe),
      entity,
      ...(taxId.trim() ? { taxId: taxId.trim().toUpperCase() } : {}),
    })
    if (ok) {
      setClabe('') // la CLABE completa no se conserva ni se vuelve a mostrar
      setEditing(false)
      setTouched(false)
    }
  }

  const info = bank?.codi_status ? STATUS_INFO[bank.codi_status] : null

  return (
    <section className="rounded-2xl border border-line bg-surface-raised p-4 shadow-2xs" aria-labelledby="bank-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="bank-title" className="titulo-md flex items-center gap-2 text-ink">
          <Landmark className="h-5 w-5 text-turquesa-600" aria-hidden />
          Cuenta para cobrar con CoDi
        </h2>
        <div className="flex items-center gap-2">
          <img src={peyCodiLogo} alt="pey | CoDi" className="h-6 w-auto" />
          {info && <StatusBadge tone={info.tone}>{info.label}</StatusBadge>}
        </div>
      </div>
      {!demo?.demo && (
        <p className="mt-1 text-xs text-ink-muted">
          Cada pipa tiene su propia cuenta de pey (la CLABE que registras aquí) y el pago de cada hogar llega directo a ella.
        </p>
      )}
      {demo?.demo && (
        <p role="note" className="mt-2 rounded-xl border border-ambar-500/50 bg-ambar-50 p-2.5 text-xs text-ink">
          <strong>En esta demo:</strong> {demo.message ?? DEMO_FALLBACK_MESSAGE} Tu cuenta
          no recibe los cobros de demostración.
        </p>
      )}

      {loading && <p className="mt-3 text-xs text-ink-subtle">Cargando…</p>}

      {!loading && bank && (
        <div className="mt-3 rounded-xl bg-surface-sunken p-3 text-sm">
          <p className="font-semibold text-ink">
            {bank.alias} · <span className="tabular-nums">••••{bank.clabe_last4}</span>
          </p>
          <p className="text-xs text-ink-muted">{bank.name}</p>
          <p role="status" className="mt-2 text-xs text-ink-muted">
            {info?.text ?? 'Estado de la cuenta no disponible por ahora.'}
            {bank.codi_status === 'ERROR' && bank.error_message ? ` Detalle: ${bank.error_message}` : ''}
          </p>
          {!editing && (
            <button
              type="button"
              onClick={() => setEditing(true)}
              className="mt-2 text-xs font-bold text-turquesa-700 underline"
            >
              Registrar otra cuenta
            </button>
          )}
        </div>
      )}

      {!loading && showForm && (
        <form onSubmit={(e) => void onSubmit(e)} className="mt-3 grid gap-3 sm:grid-cols-2" noValidate>
          <label className="text-xs font-semibold text-ink">
            Alias de la cuenta
            <input className={inputCls} value={alias} onChange={(e) => setAlias(e.target.value)} maxLength={40} required />
            {touched && !alias.trim() && <span className="mt-1 block font-normal text-error">Escribe un alias.</span>}
          </label>
          <label className="text-xs font-semibold text-ink">
            Nombre del titular
            <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required />
            {touched && !name.trim() && <span className="mt-1 block font-normal text-error">Escribe el nombre del titular.</span>}
          </label>
          <label className="text-xs font-semibold text-ink sm:col-span-2">
            CLABE (18 dígitos)
            <input
              className={`${inputCls} tabular-nums`}
              value={clabe}
              onChange={(e) => setClabe(e.target.value)}
              inputMode="numeric"
              autoComplete="off"
              maxLength={22}
              aria-invalid={Boolean(clabeError) || (touched && !clabe)}
              aria-describedby="clabe-help"
              required
            />
            <span id="clabe-help" className={`mt-1 block font-normal ${clabeError || (touched && !clabe) ? 'text-error' : 'text-ink-subtle'}`}>
              {clabeError ?? (touched && !clabe ? 'Escribe tu CLABE.' : 'Solo la guardamos para cobrar; después solo verás los últimos 4 dígitos.')}
            </span>
          </label>
          <label className="text-xs font-semibold text-ink">
            Tipo de titular
            <select className={inputCls} value={entity} onChange={(e) => setEntity(e.target.value as 'BUSINESS' | 'PERSON')}>
              <option value="PERSON">Persona física</option>
              <option value="BUSINESS">Empresa</option>
            </select>
          </label>
          <label className="text-xs font-semibold text-ink">
            RFC (opcional)
            <input className={inputCls} value={taxId} onChange={(e) => setTaxId(e.target.value)} maxLength={13} autoCapitalize="characters" />
          </label>

          {error && (
            <p role="alert" className="text-xs font-semibold text-error sm:col-span-2">
              {error}
            </p>
          )}

          <div className="flex gap-2 sm:col-span-2">
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-turquesa-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-turquesa-700 disabled:opacity-60"
            >
              {saving ? 'Registrando…' : 'Registrar cuenta'}
            </button>
            {editing && (
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="rounded-xl border border-line px-4 py-2.5 text-xs font-bold text-ink-muted hover:bg-surface-sunken"
              >
                Cancelar
              </button>
            )}
          </div>
          <p className="text-xs text-ink-subtle sm:col-span-2">
            La activación en Banxico puede tardar hasta 5 días hábiles.
          </p>
        </form>
      )}
    </section>
  )
}
