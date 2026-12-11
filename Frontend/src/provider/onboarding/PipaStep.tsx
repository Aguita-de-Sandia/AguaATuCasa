import { useState, type FormEvent } from 'react'
import { saveOnboardingStep, type OnboardingState, type PipaAnswers } from '../../api/onboarding'
import { useApi } from '../../api'
import { Choice, Field, FormError, StepFooter } from './ui'
import { describedBy, ghostBtn, inputCls, primaryBtn } from './styles'

type Errors = Partial<Record<keyof PipaAnswers, string>>
const DAYS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom']

function validatePipa(a: PipaAnswers): Errors {
  const e: Errors = {}
  if (a.name.trim().length < 3) e.name = 'Escribe el nombre comercial de tu pipa.'
  if (!a.capacity_l || a.capacity_l < 500 || a.capacity_l > 60000) e.capacity_l = 'La capacidad debe estar entre 500 y 60,000 L.'
  if (!/^[A-Za-z0-9-]{5,9}$/.test(a.plate.replace(/\s/g, ''))) e.plate = 'Las placas deben tener de 5 a 9 letras o números.'
  if (!a.water_type) e.water_type = 'Elige el tipo de agua que vendes.'
  if (a.zones.length === 0) e.zones = 'Elige al menos una zona.'
  if (a.work_days.length === 0) e.work_days = 'Elige al menos un día.'
  if (!a.work_hours.from || !a.work_hours.to || a.work_hours.to <= a.work_hours.from)
    e.work_hours = 'La hora de cierre debe ser posterior a la de inicio.'
  return e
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
  const [a, setA] = useState<PipaAnswers>(state.answers.pipa)
  const [errors, setErrors] = useState<Errors>({})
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
  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])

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
    <form onSubmit={(e) => void submit(e)} noValidate className="space-y-4" aria-labelledby="paso-titulo">
      <div>
        <h2 id="paso-titulo" ref={headingRef} tabIndex={-1} className="titulo-lg text-ink outline-none">
          Tu pipa
        </h2>
        <p className="mt-1 text-sm text-ink-muted">Con esto te mostramos a los clientes que te quedan cerca.</p>
      </div>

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
        <Choice type="radio" name="water_type" checked={a.water_type === 'potable'} onChange={() => set({ water_type: 'potable' })} description="Con certificación para beber.">
          Potable certificada
        </Choice>
        <Choice type="radio" name="water_type" checked={a.water_type === 'no_potable'} onChange={() => set({ water_type: 'no_potable' })} description="Limpieza, riego, construcción y otros usos.">
          No potable (uso general)
        </Choice>
        {errors.water_type && (
          <p id="q-agua-err" role="alert" className="text-xs font-semibold text-error">
            {errors.water_type}
          </p>
        )}
      </fieldset>

      <fieldset className="space-y-3" data-invalid={Boolean(errors.zones)}>
        <legend className="text-sm font-semibold text-ink">Zonas donde trabajas *</legend>
        {zoneGroup('Ciudad de México', state.catalog.zones.cdmx)}
        {zoneGroup('Estado de México', state.catalog.zones.edomex)}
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
