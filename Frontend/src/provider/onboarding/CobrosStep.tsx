import { useState } from 'react'
import { useApi } from '../../api'
import { saveOnboardingStep, type OnboardingState } from '../../api/onboarding'
import { ProviderBankCard } from '../../components/ProviderBankCard'
import type { BankAccount } from '../../types'
import { FormError, StepFooter } from './ui'
import { ghostBtn, primaryBtn } from './styles'

export function CobrosStep({
  state,
  onSaved,
  onBack,
  headingRef,
}: {
  state: OnboardingState
  onSaved: (s: OnboardingState) => void
  onBack: () => void
  headingRef: React.RefObject<HTMLHeadingElement | null>
}) {
  const { request } = useApi()
  const [bank, setBank] = useState<BankAccount | null>(state.answers.cobros.bank_account)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ready = bank !== null && bank.codi_status !== 'ERROR'

  async function next() {
    setSaving(true)
    setError(null)
    try {
      onSaved(await saveOnboardingStep(request, 'cobros', {}))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo continuar.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h2 id="paso-titulo" ref={headingRef} tabIndex={-1} className="titulo-lg text-ink outline-none">
          Cobros
        </h2>
        <p className="mt-1 text-sm text-ink-muted">
          Tus clientes pagan por CoDi directo a tu cuenta CLABE: nosotros no tocamos tu dinero. Es obligatoria para terminar tu alta.
        </p>
      </div>
      <ProviderBankCard onBankChange={setBank} />
      <p className="text-xs text-ink-subtle">Después de guardarla solo verás los últimos 4 dígitos de tu CLABE.</p>
      <FormError message={error} />
      <StepFooter>
        <button type="button" onClick={onBack} className={ghostBtn}>
          Atrás
        </button>
        <button type="button" disabled={!ready || saving} onClick={() => void next()} className={primaryBtn}>
          {saving ? 'Guardando…' : ready ? 'Continuar' : 'Registra tu cuenta para continuar'}
        </button>
      </StepFooter>
    </div>
  )
}
