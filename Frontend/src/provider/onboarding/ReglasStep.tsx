import { useState } from 'react'
import { useApi } from '../../api'
import { finishOnboarding, saveOnboardingStep, type OnboardingState } from '../../api/onboarding'
import { Choice, FormError, StepFooter } from './ui'
import { RULES } from './validation'
import { ghostBtn, primaryBtn } from './styles'

export function ReglasStep({
  onFinished,
  onBack,
  headingRef,
}: {
  state: OnboardingState
  onFinished: (s: OnboardingState) => void
  onBack: () => void
  headingRef: React.RefObject<HTMLHeadingElement | null>
}) {
  const { request } = useApi()
  const [ok, setOk] = useState(false)
  const [touched, setTouched] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function finish() {
    setTouched(true)
    if (!ok) return
    setSaving(true)
    setError(null)
    try {
      await saveOnboardingStep(request, 'reglas', { accepted: true })
      onFinished(await finishOnboarding(request))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo terminar tu alta.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h2 id="paso-titulo" ref={headingRef} tabIndex={-1} className="titulo-lg text-ink outline-none">
          Reglas y listo
        </h2>
        <p className="mt-1 text-sm text-ink-muted">Lo esencial, en corto. Léelo antes de empezar.</p>
      </div>
      {RULES.map((r) => (
        <section key={r.title} aria-label={r.title} className="rounded-2xl border border-line bg-surface-sunken p-3">
          <h3 className="text-sm font-bold text-ink">{r.title}</h3>
          <ul className="mt-1 list-disc space-y-1 pl-4 text-sm text-ink-muted">
            {r.items.map((i) => (
              <li key={i}>{i}</li>
            ))}
          </ul>
        </section>
      ))}
      <Choice type="checkbox" name="rules" checked={ok} onChange={setOk}>
        Leí y acepto las reglas de Agua en tu Casa para piperos
      </Choice>
      {touched && !ok && (
        <p role="alert" className="text-xs font-semibold text-error">
          Marca la casilla para terminar tu alta.
        </p>
      )}
      <FormError message={error} />
      <StepFooter>
        <button type="button" onClick={onBack} className={ghostBtn}>
          Atrás
        </button>
        <button type="button" disabled={saving} onClick={() => void finish()} className={primaryBtn}>
          {saving ? 'Terminando…' : 'Terminar mi alta'}
        </button>
      </StepFooter>
    </div>
  )
}
