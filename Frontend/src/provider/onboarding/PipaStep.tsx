import { useState, type FormEvent } from 'react'
import { saveOnboardingStep, type OnboardingState, type PipaAnswers, type ZonesCatalog } from '../../api/onboarding'
import { useApi } from '../../api'
import { WATER_TYPES, normalizeWaterType } from '../waterType'
import { DAYS, validatePipa, type PipaErrors } from './validation'
import { Choice, Field, FormError, StepFooter } from './ui'
import { describedBy, ghostBtn, inputCls, primaryBtn } from './styles'

/** Campos de la pipa, compartidos por el alta y por Cuenta. */
export function PipaFields({
  a,
  set,
  errors,
  zones,
}: {
  a: PipaAnswers
  set: (patch: Partial<PipaAnswers>) => void
  errors: PipaErrors
  zones: ZonesCatalog
}) {
  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])
  const zoneGroup = (title: string, list: string[]) => (
    <div>
      <p className="mb-1 text-xs font-bold text-ink-muted">{title}</p>
      <div className="grid grid-cols-1 gap-1.5 min-[420px]:grid-cols-2">
        {list.map((z) => (
          <Choice key={z} type="checkbox" name="zones" checked={a.zones.includes(z)} onChange={() => set({ zones: toggle(a.zones, z) })}>
            {z}
          </Choice>
        ))}
      </div>
    </div>
  )

  return (
    <>
      <Field id="q-nombre" label="Nombre comercial" hint="Como te van a ver los clientes, por ejemplo «Pipas Don Chuy»." error={errors.name}>
        <input
          id="q-nombre"
          name="name"
          className={inputCls}
          value={a.name}
          onChange={(e) => set({ name: e.target.value })}
          maxLength={80}
          autoComplete="off"
          aria-invalid={Boolean(errors.name)}
          aria-describedby={describedBy('q-nombre', 'x', errors.name)}
        />
      </Field>

      <div className="grid gap-4 min-[420px]:grid-cols-2">
        <Field id="q-cap" label="Capacidad (litros)" error={errors.capacity_l}>
          <input
            id="q-cap"
            name="capacity_l"
            className={`${inputCls} tabular-nums`}
            inputMode="numeric"
            value={a.capacity_l ?? ''}
            onChange={(e) => set({ capacity_l: e.target.value === '' ? null : Number(e.target.value.replace(/\D/g, '')) })}
            aria-invalid={Boolean(errors.capacity_l)}
            aria-describedby={describedBy('q-cap', undefined, errors.capacity_l)}
          />
        </Field>
        <Field id="q-placas" label="Placas" error={errors.plate}>
          <input
            id="q-placas"
            name="plate"
            className={`${inputCls} uppercase`}
            value={a.plate}
            onChange={(e) => set({ plate: e.target.value })}
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            maxLength={10}
            aria-invalid={Boolean(errors.plate)}
            aria-describedby={describedBy('q-placas', undefined, errors.plate)}
          />
        </Field>
      </div>

      <fieldset className="space-y-2" aria-describedby={errors.water_type ? 'q-agua-err' : undefined}>
        <legend className="text-sm font-semibold text-ink">Tipo de agua *</legend>
        {WATER_TYPES.map((w) => (
          <Choice key={w.v} type="radio" name="water_type" checked={a.water_type === w.v} onChange={() => set({ water_type: w.v })} description={w.description}>
            {w.label}
          </Choice>
        ))}
        {errors.water_type && (
          <p id="q-agua-err" role="alert" className="text-xs font-semibold text-error">
            {errors.water_type}
          </p>
        )}
      </fieldset>

      <fieldset className="space-y-3" data-invalid={Boolean(errors.zones)}>
        <legend className="text-sm font-semibold text-ink">Zonas donde trabajas *</legend>
          {zoneGroup('Ciudad de México', zones.cdmx)}
          {zoneGroup('Estado de México', zones.edomex)}
          {Object.entries(zones.estados ?? {}).map(([estado, list]) => (
            <div key={estado}>{zoneGroup(estado, list)}</div>
          ))}
        <p className="text-xs text-ink-subtle">
          {a.zones.length} elegida(s). La primera que marques es tu zona principal.
        </p>
        {errors.zones && (
          <p role="alert" className="text-xs font-semibold text-error">
            {errors.zones}
          </p>
        )}
      </fieldset>

      <fieldset className="space-y-2" data-invalid={Boolean(errors.work_days)}>
        <legend className="text-sm font-semibold text-ink">Días de trabajo *</legend>
        <div className="grid grid-cols-4 gap-1.5 min-[420px]:grid-cols-7">
          {DAYS.map((d, i) => (
            <Choice key={d} type="checkbox" name="work_days" checked={a.work_days.includes(i)} onChange={() => set({ work_days: toggle(a.work_days, i).sort() })}>
              {d}
            </Choice>
          ))}
        </div>
        {errors.work_days && (
          <p role="alert" className="text-xs font-semibold text-error">
            {errors.work_days}
          </p>
        )}
      </fieldset>

      <fieldset>
        <legend className="text-sm font-semibold text-ink">Horario *</legend>
        <div className="grid grid-cols-2 gap-3">
          <Field id="q-desde" label="Desde" required={false}>
            <input id="q-desde" name="work_from" type="time" className={inputCls} value={a.work_hours.from} onChange={(e) => set({ work_hours: { ...a.work_hours, from: e.target.value } })} aria-invalid={Boolean(errors.work_hours)} />
          </Field>
          <Field id="q-hasta" label="Hasta" required={false} error={errors.work_hours}>
            <input id="q-hasta" name="work_to" type="time" className={inputCls} value={a.work_hours.to} onChange={(e) => set({ work_hours: { ...a.work_hours, to: e.target.value } })} aria-invalid={Boolean(errors.work_hours)} aria-describedby={describedBy('q-hasta', undefined, errors.work_hours)} />
          </Field>
        </div>
      </fieldset>

    </>
  )
}

export function PipaStep({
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
  const [a, setA] = useState<PipaAnswers>({ ...state.answers.pipa, water_type: normalizeWaterType(state.answers.pipa.water_type) })
  const [errors, setErrors] = useState<PipaErrors>({})
  const [serverError, setServerError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const set = (patch: Partial<PipaAnswers>) => {
    setA((x) => ({ ...x, ...patch }))
    setErrors((e) => {
      const n = { ...e }
      for (const k of Object.keys(patch)) delete n[k as keyof PipaAnswers]
      return n
    })
  }
  async function submit(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault()
    const form = ev.currentTarget
    const errs = validatePipa(a)
    setErrors(errs)
    setServerError(null)
    if (Object.keys(errs).length) {
      queueMicrotask(() => form.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid="true"] input')?.focus())
      return
    }
    setSaving(true)
    try {
      onSaved(await saveOnboardingStep(request, 'pipa', { ...a, plate: a.plate.replace(/\s/g, '').toUpperCase() }))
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
          Tu pipa
        </h2>
        <p className="mt-1 text-sm text-ink-muted">Con esto te mostramos a los clientes que te quedan cerca.</p>
      </div>

      <PipaFields a={a} set={set} errors={errors} zones={state.catalog.zones} />

      <FormError message={serverError} />
      <StepFooter>
        <button type="button" onClick={onBack} className={ghostBtn} enterKeyHint="previous">
          Atrás
        </button>
        <button type="submit" disabled={saving} className={primaryBtn} enterKeyHint="next">
          {saving ? 'Guardando…' : 'Guardar y continuar'}
        </button>
      </StepFooter>
    </form>
  )
}
