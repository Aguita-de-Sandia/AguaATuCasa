import { Pencil, Truck, UserRound } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import type { PersonaAnswers, PipaAnswers } from '../../api/onboarding'
import { fieldErrorsOf, type ProfilePatch, type ProviderProfile } from '../../api/providerProfile'
import { StatusBadge } from '../../components/StatusBadge'
import { providerErrorMessage } from '../errors'
import { PersonaFields } from '../onboarding/PersonaStep'
import { PipaFields } from '../onboarding/PipaStep'
import { DAYS, MODES, ROLES, validatePersona, validatePipa, type PersonaErrors, type PipaErrors } from '../onboarding/validation'
import { ghostBtn, primaryBtn } from '../onboarding/styles'
import { FormError } from '../onboarding/ui'
import { WATER_TYPES, waterTypeLabel } from '../waterType'
import { Chips, DataList, InfoCard, editBtn } from './Parts'

/** Nombre y años de experiencia no se editan aquí: sus errores (datos viejos) no deben bloquear el guardado. */
function validatePersonaEditable(a: PersonaAnswers): PersonaErrors {
  const e = validatePersona(a)
  delete e.owner_full_name
  delete e.years_active
  return e
}

type Save = (patch: ProfilePatch) => Promise<void>

/** Días seguidos se resumen: [0,1,2,3,4] -> "Lun a Vie". */
function daysLabel(days: number[]): string[] {
  const d = [...days].sort((a, b) => a - b)
  if (d.length === 0) return []
  if (d.length === 7) return ['Todos los días']
  const runs: number[][] = []
  for (const n of d) {
    const last = runs[runs.length - 1]
    if (last && n === last[last.length - 1] + 1) last.push(n)
    else runs.push([n])
  }
  return runs.map((r) => (r.length >= 3 ? `${DAYS[r[0]]} a ${DAYS[r[r.length - 1]]}` : r.map((n) => DAYS[n]).join(', ')))
}

function diff<T extends object>(before: T, after: T): Partial<T> {
  const out: Partial<T> = {}
  for (const k of Object.keys(after) as (keyof T)[]) {
    if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) out[k] = after[k]
  }
  return out
}

function useEditor<A extends object, E extends object>(initial: A, validate: (a: A) => E, save: Save, onDone: () => void) {
  const [a, setA] = useState<A>(initial)
  const [errors, setErrors] = useState<E>({} as E)
  const [serverError, setServerError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const set = (patch: Partial<A>) => {
    setA((x) => ({ ...x, ...patch }))
    setErrors((e) => {
      const n = { ...e } as Record<string, string>
      for (const k of Object.keys(patch)) delete n[k]
      return n as E
    })
  }
  async function submit(ev: FormEvent<HTMLFormElement>, normalize?: (a: A) => A) {
    ev.preventDefault()
    const form = ev.currentTarget
    const errs = validate(a)
    setErrors(errs)
    setServerError(null)
    if (Object.keys(errs).length) {
      queueMicrotask(() => form.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid="true"] input')?.focus())
      return
    }
    const patch = diff(initial, normalize ? normalize(a) : a)
    if (Object.keys(patch).length === 0) {
      onDone()
      return
    }
    setSaving(true)
    try {
      await save(patch as ProfilePatch)
      onDone()
    } catch (err) {
      const fields = fieldErrorsOf(err)
      if (fields) {
        setErrors((e) => ({ ...e, ...fields }))
        setServerError('Revisa los campos marcados.')
      } else {
        setServerError(providerErrorMessage(err, 'No se pudieron guardar los cambios.'))
      }
    } finally {
      setSaving(false)
    }
  }
  return { a, set, errors, serverError, saving, submit }
}

function EditActions({ saving, onCancel }: { saving: boolean; onCancel: () => void }) {
  return (
    <div className="flex justify-end gap-2 pt-1">
      <button type="button" onClick={onCancel} disabled={saving} className={ghostBtn}>
        Cancelar
      </button>
      <button type="submit" disabled={saving} className={primaryBtn}>
        {saving ? 'Guardando…' : 'Guardar cambios'}
      </button>
    </div>
  )
}

function PersonaForm({ initial, save, onDone }: { initial: PersonaAnswers; save: Save; onDone: () => void }) {
  const e = useEditor<PersonaAnswers, PersonaErrors>(initial, validatePersonaEditable, save, onDone)
  return (
    <form onSubmit={(ev) => void e.submit(ev)} noValidate className="space-y-4" aria-label="Editar datos personales">
      <PersonaFields a={e.a} set={e.set} errors={e.errors} skipIdentity />
      <p className="text-xs text-ink-subtle">Para cambiar tu nombre o tus años de experiencia escribe a soporte.</p>
      <FormError message={e.serverError} />
      <EditActions saving={e.saving} onCancel={onDone} />
    </form>
  )
}

function PipaForm({
  initial,
  zones,
  save,
  onDone,
}: {
  initial: PipaAnswers
  zones: { cdmx: string[]; edomex: string[] }
  save: Save
  onDone: () => void
}) {
  const e = useEditor<PipaAnswers, PipaErrors>(initial, validatePipa, save, onDone)
  return (
    <form
      onSubmit={(ev) => void e.submit(ev, (a) => ({ ...a, plate: a.plate.replace(/\s/g, '').toUpperCase() }))}
      noValidate
      className="space-y-4"
      aria-label="Editar datos de la pipa"
    >
      <PipaFields a={e.a} set={e.set} errors={e.errors} zones={zones} />
      <FormError message={e.serverError} />
      <EditActions saving={e.saving} onCancel={onDone} />
    </form>
  )
}

function EditButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={editBtn}>
      <Pencil className="h-3.5 w-3.5" aria-hidden /> Editar
    </button>
  )
}

/** Datos personales y modalidad de trabajo. */
export function PersonaCard({ profile, editable, save }: { profile: ProviderProfile; editable: boolean; save: Save }) {
  const [editing, setEditing] = useState(false)
  const p = profile.persona
  const mode = MODES.find((m) => m.v === p.work_mode)
  const company = p.work_mode !== 'independiente'
  const role = ROLES.find((r) => r.v === p.company_role)
  return (
    <InfoCard
      id="cuenta-persona"
      title="Datos personales y modalidad"
      icon={UserRound}
      action={editable && !editing ? <EditButton onClick={() => setEditing(true)} /> : null}
    >
      {editing ? (
        <PersonaForm initial={p} save={save} onDone={() => setEditing(false)} />
      ) : (
        <DataList
          rows={[
            { label: 'Nombre', value: p.owner_full_name },
            { label: 'Teléfono', value: p.phone },
            { label: 'Modalidad', value: mode?.label ?? p.work_mode },
            ...(company
              ? [
                  { label: p.work_mode === 'cooperativa' ? 'Cooperativa' : 'Empresa', value: p.company_name },
                  { label: 'Tu puesto', value: role?.label ?? null },
                  { label: 'Pipas de la flota', value: p.fleet_size },
                ]
              : []),
            { label: 'Experiencia', value: p.years_active === null ? null : `${p.years_active} ${p.years_active === 1 ? 'año' : 'años'}` },
          ]}
        />
      )}
    </InfoCard>
  )
}

/** La pipa: nombre comercial, capacidad, placas, tipo de agua, zonas, días y horario. */
export function PipaCard({
  profile,
  zones,
  editable,
  save,
}: {
  profile: ProviderProfile
  zones: { cdmx: string[]; edomex: string[] }
  editable: boolean
  save: Save
}) {
  const [editing, setEditing] = useState(false)
  const q = profile.pipa
  const water = WATER_TYPES.find((w) => w.v === q.water_type)
  return (
    <InfoCard
      id="cuenta-pipa"
      title="Tu pipa"
      icon={Truck}
      action={editable && !editing ? <EditButton onClick={() => setEditing(true)} /> : null}
    >
      {editing ? (
        <PipaForm initial={q} zones={zones} save={save} onDone={() => setEditing(false)} />
      ) : (
        <DataList
          rows={[
            { label: 'Nombre comercial', value: q.name },
            { label: 'Capacidad', value: q.capacity_l ? `${q.capacity_l.toLocaleString('es-MX')} L` : null },
            { label: 'Placas', value: q.plate ? <span className="tabular-nums uppercase">{q.plate}</span> : null },
            {
              label: 'Tipo de agua',
              value: water ? (
                <span className="inline-flex flex-col items-end gap-0.5">
                  <StatusBadge tone={water.v === 'potable' ? 'sky' : 'amber'}>{water.label}</StatusBadge>
                  <span className="text-xs font-normal text-ink-muted">{water.description}</span>
                </span>
              ) : (
                waterTypeLabel(q.water_type)
              ),
            },
            { label: 'Zonas', value: <Chips items={q.zones} /> },
            { label: 'Días', value: <Chips items={daysLabel(q.work_days)} /> },
            { label: 'Horario', value: q.work_hours.from && q.work_hours.to ? `${q.work_hours.from} a ${q.work_hours.to}` : null },
          ]}
        />
      )}
    </InfoCard>
  )
}
