import { useState, type FormEvent } from 'react'
import { saveOnboardingStep, type OnboardingState, type PersonaAnswers } from '../../api/onboarding'
import { useApi } from '../../api'
import { MODES, ROLES, validatePersona, type PersonaErrors } from './validation'
import { Choice, Field, FormError, StepFooter } from './ui'
import { describedBy, inputCls, primaryBtn } from './styles'

/** Campos de la persona (nombre, teléfono, modalidad, empresa y experiencia), compartidos por el alta y por Cuenta. */
export function PersonaFields({
  a,
  set,
  errors,
  skipIdentity = false,
}: {
  a: PersonaAnswers
  set: (patch: Partial<PersonaAnswers>) => void
  errors: PersonaErrors
  /** En Cuenta el nombre y los años de experiencia no se editan: se ocultan. */
  skipIdentity?: boolean
}) {
  const company = a.work_mode !== 'independiente'
  return (
    <>
      {!skipIdentity && (
      <Field id="p-nombre" label="Nombre completo" error={errors.owner_full_name}>
        <input
          id="p-nombre"
          name="owner_full_name"
          className={inputCls}
          value={a.owner_full_name}
          onChange={(e) => set({ owner_full_name: e.target.value })}
          autoComplete="name"
          enterKeyHint="next"
          maxLength={120}
          aria-invalid={Boolean(errors.owner_full_name)}
          aria-describedby={describedBy('p-nombre', undefined, errors.owner_full_name)}
        />
      </Field>
      )}

      <Field id="p-tel" label="Teléfono (10 dígitos)" hint="Solo lo usamos para avisarte de pedidos y soporte." error={errors.phone}>
        <input
          id="p-tel"
          name="phone"
          type="tel"
          className={inputCls}
          value={a.phone}
          onChange={(e) => set({ phone: e.target.value })}
          autoComplete="tel-national"
          inputMode="tel"
          enterKeyHint="next"
          maxLength={18}
          aria-invalid={Boolean(errors.phone)}
          aria-describedby={describedBy('p-tel', 'x', errors.phone)}
        />
      </Field>

      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold text-ink">¿Trabajas por tu cuenta o para una empresa?</legend>
        {MODES.map((m) => (
          <Choice key={m.v} type="radio" name="work_mode" checked={a.work_mode === m.v} onChange={() => set({ work_mode: m.v })} description={m.d}>
            {m.label}
          </Choice>
        ))}
      </fieldset>

      {company && (
        <div className="space-y-4 rounded-2xl border border-line bg-surface-sunken p-3">
          <Field id="p-empresa" label="Nombre de la empresa o cooperativa" error={errors.company_name}>
            <input
              id="p-empresa"
              name="company_name"
              className={inputCls}
              value={a.company_name}
              onChange={(e) => set({ company_name: e.target.value })}
              autoComplete="organization"
              maxLength={120}
              aria-invalid={Boolean(errors.company_name)}
              aria-describedby={describedBy('p-empresa', undefined, errors.company_name)}
            />
          </Field>
          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold text-ink">Tu puesto</legend>
            <div className="grid grid-cols-3 gap-2">
              {ROLES.map((r) => (
                <Choice key={r.v} type="radio" name="company_role" checked={a.company_role === r.v} onChange={() => set({ company_role: r.v })}>
                  {r.label}
                </Choice>
              ))}
            </div>
          </fieldset>
          <Field id="p-flota" label="¿Cuántas pipas tiene la empresa?" error={errors.fleet_size}>
            <input
              id="p-flota"
              name="fleet_size"
              className={inputCls}
              inputMode="numeric"
              value={a.fleet_size ?? ''}
              onChange={(e) => set({ fleet_size: e.target.value === '' ? null : Number(e.target.value.replace(/\D/g, '')) })}
              aria-invalid={Boolean(errors.fleet_size)}
              aria-describedby={describedBy('p-flota', undefined, errors.fleet_size)}
            />
          </Field>
        </div>
      )}

      {!skipIdentity && (
      <Field id="p-anios" label="Años de experiencia con pipas" hint="Si apenas empiezas, escribe 0." error={errors.years_active}>
        <input
          id="p-anios"
          name="years_active"
          className={inputCls}
          inputMode="numeric"
          value={a.years_active ?? ''}
          onChange={(e) => set({ years_active: e.target.value === '' ? null : Number(e.target.value.replace(/\D/g, '')) })}
          enterKeyHint="done"
          aria-invalid={Boolean(errors.years_active)}
          aria-describedby={describedBy('p-anios', 'x', errors.years_active)}
        />
      </Field>
      )}
    </>
  )
}

export function PersonaStep({
  state,
  onSaved,
  headingRef,
}: {
  state: OnboardingState
  onSaved: (s: OnboardingState) => void
  headingRef: React.RefObject<HTMLHeadingElement | null>
}) {
  const { request } = useApi()
  const [a, setA] = useState<PersonaAnswers>(state.answers.persona)
  const [errors, setErrors] = useState<PersonaErrors>({})
  const [serverError, setServerError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const set = (patch: Partial<PersonaAnswers>) => {
    setA((x) => ({ ...x, ...patch }))
    setErrors((e) => {
      const n = { ...e }
      for (const k of Object.keys(patch)) delete n[k as keyof PersonaAnswers]
      return n
    })
  }

  async function submit(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault()
    const form = ev.currentTarget
    const errs = validatePersona(a)
    setErrors(errs)
    setServerError(null)
    if (Object.keys(errs).length) {
      queueMicrotask(() => form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus())
      return
    }
    setSaving(true)
    try {
      onSaved(await saveOnboardingStep(request, 'persona', { ...a }))
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'No se pudo guardar.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="space-y-4" aria-labelledby="paso-titulo">
      <div>
        <h2 id="paso-titulo" ref={headingRef} tabIndex={-1} className="titulo-lg text-ink outline-none">
          ¿Quién eres?
        </h2>
        <p className="mt-1 text-sm text-ink-muted">Así los clientes y el equipo de soporte saben con quién tratan.</p>
      </div>

      <PersonaFields a={a} set={set} errors={errors} />

      <FormError message={serverError} />
      <StepFooter>
        <span className="text-xs text-ink-subtle">Paso 1 de 5</span>
        <button type="submit" disabled={saving} className={primaryBtn} enterKeyHint="next">
          {saving ? 'Guardando…' : 'Guardar y continuar'}
        </button>
      </StepFooter>
    </form>
  )
}
