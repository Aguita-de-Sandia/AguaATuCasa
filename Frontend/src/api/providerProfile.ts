import type { useApi } from './client'
import { API_URL, API_URL_MISSING } from './config'
import { getActiveSide } from '../context/activeSide'
import { ApiError } from './errors'
import {
  getOnboarding,
  type OnboardingState,
  type PersonaAnswers,
  type PipaAnswers,
  type ZonesCatalog,
} from './onboarding'
import type { TariffDraft } from './provider'
import type { CodiBankStatus } from '../types'
import { normalizeWaterType } from '../provider/waterType'

type Request = ReturnType<typeof useApi>['request']

/** Perfil completo del pipero (GET /api/provider/profile). */
export interface ProviderProfile {
  persona: PersonaAnswers
  pipa: PipaAnswers
  tariff: (TariffDraft & { updated_at?: string | null }) | null
  bank: { clabe_last4: string; codi_status: CodiBankStatus | null; alias?: string | null } | null
  onboarding_completed_at: string | null
  tariff_updated_at: string | null
  rules_accepted_at: string | null
  /** Catálogo de zonas que devuelve el propio perfil (vacío si no vino). */
  zones_catalog: ZonesCatalog | null
}

export interface ProfileResult {
  profile: ProviderProfile
  /** Catálogo de zonas del alta (para elegir zonas al editar). */
  zones: ZonesCatalog
  /** `profile`: viene de /api/provider/profile (editable). `onboarding`: respaldo de solo lectura. */
  source: 'profile' | 'onboarding'
}

/** Campos editables que acepta PATCH /api/provider/profile (mismos nombres que las respuestas del alta). */
export type ProfilePatch = Partial<PersonaAnswers & PipaAnswers>

/** Error de validación del PATCH: mensaje general y mensaje por campo (`fields` del backend). */
export class ProfileValidationError extends Error {
  fields: Record<string, string>
  constructor(message: string, fields: Record<string, string>) {
    super(message)
    this.name = 'ProfileValidationError'
    this.fields = fields
  }
}

/** Errores de validación del backend: { campo: mensaje }. */
export function fieldErrorsOf(err: unknown): Record<string, string> | null {
  if (err instanceof ProfileValidationError) return Object.keys(err.fields).length ? err.fields : null
  if (!(err instanceof ApiError)) return null
  const f = (err.details as { fields?: unknown } | undefined)?.fields
  if (!f || typeof f !== 'object') return null
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(f as Record<string, unknown>)) {
    if (typeof v === 'string') out[k] = v
  }
  return Object.keys(out).length ? out : null
}

type Raw = Record<string, unknown>
const obj = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : {})
const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d)
const numOrNull = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const first = (...vals: unknown[]) => vals.find((v) => v !== undefined && v !== null)

/** Tolera la respuesta plana o agrupada (`persona`/`pipa`) y alias de nombres del backend. */
export function normalizeProfile(raw: unknown): ProviderProfile {
  const r = obj(raw)
  const p = { ...r, ...obj(r.persona) }
  const q = { ...r, ...obj(r.pipa) }
  const hours = obj(first(q.work_hours, q.hours))
  const days = first(q.work_days, q.days)
  const zones = q.zones
  const mode = str(p.work_mode)
  const role = str(p.company_role)
  const bankRaw = obj(first(r.bank, r.bank_account))
  const t = obj(first(r.tariff))
  const bank =
    typeof first(bankRaw.clabe_last4, r.clabe_last4) === 'string' && bankRaw.registered !== false
      ? {
          clabe_last4: str(first(bankRaw.clabe_last4, r.clabe_last4)),
          codi_status: (first(bankRaw.codi_status, r.codi_status) ?? null) as CodiBankStatus | null,
          alias: typeof bankRaw.alias === 'string' ? bankRaw.alias : null,
        }
      : null
  return {
    persona: {
      owner_full_name: str(p.owner_full_name),
      phone: str(p.phone),
      work_mode: (['independiente', 'empresa', 'cooperativa'].includes(mode) ? mode : 'independiente') as PersonaAnswers['work_mode'],
      company_name: str(p.company_name),
      company_role: (['dueno', 'chofer', 'encargado'].includes(role) ? role : 'dueno') as PersonaAnswers['company_role'],
      fleet_size: numOrNull(p.fleet_size),
      years_active: numOrNull(first(p.years_active, p.years)),
    },
    pipa: {
      name: str(first(q.name, q.commercial_name)),
      capacity_l: numOrNull(q.capacity_l),
      plate: str(q.plate),
      water_type: normalizeWaterType(typeof q.water_type === 'string' ? q.water_type : null),
      zones: Array.isArray(zones) ? zones.filter((z): z is string => typeof z === 'string') : [],
      work_days: Array.isArray(days) ? days.filter((d): d is number => typeof d === 'number') : [],
      work_hours: { from: str(hours.from), to: str(hours.to) },
    },
    tariff:
      typeof t.price_per_1000 === 'number'
        ? {
            price_per_1000: t.price_per_1000,
            price_per_km: Number(t.price_per_km ?? 0),
            fixed_fee: Number(t.fixed_fee ?? 0),
            min_total: Number(t.min_total ?? 0),
            weather_auto: t.weather_auto !== false,
            updated_at: typeof t.updated_at === 'string' ? t.updated_at : null,
          }
        : null,
    bank,
    onboarding_completed_at: typeof r.onboarding_completed_at === 'string' ? r.onboarding_completed_at : null,
    tariff_updated_at: ((v) => (typeof v === 'string' ? v : null))(first(r.tariff_confirmed_at, r.tariff_updated_at, t.confirmed_at, t.updated_at)),
    rules_accepted_at: typeof r.rules_accepted_at === 'string' ? r.rules_accepted_at : null,
    zones_catalog: (() => {
      const z = obj(obj(r.catalog).zones)
      if (!Array.isArray(z.cdmx) || !Array.isArray(z.edomex)) return null
      const estados: Record<string, string[]> = {}
      for (const [state, list] of Object.entries(obj(z.estados))) if (Array.isArray(list)) estados[state] = list as string[]
      return { cdmx: z.cdmx as string[], edomex: z.edomex as string[], estados }
    })(),
  }
}

function fromOnboarding(s: OnboardingState): ProfileResult {
  return {
    profile: {
      persona: s.answers.persona,
      pipa: { ...s.answers.pipa, water_type: normalizeWaterType(s.answers.pipa.water_type) },
      tariff: s.answers.tarifa?.price_per_1000 ? s.answers.tarifa : null,
      bank: s.answers.cobros.bank_account
        ? {
            clabe_last4: s.answers.cobros.bank_account.clabe_last4,
            codi_status: s.answers.cobros.bank_account.codi_status,
            alias: s.answers.cobros.bank_account.alias,
          }
        : null,
      onboarding_completed_at: s.completed_at,
      tariff_updated_at: null,
      rules_accepted_at: s.answers.reglas?.accepted_at ?? null,
      zones_catalog: null,
    },
    zones: s.catalog.zones,
    source: 'onboarding',
  }
}

/** Perfil del pipero; si /api/provider/profile aún no existe (404/405) usa las respuestas del alta, solo lectura. */
export async function getProviderProfile(request: Request): Promise<ProfileResult> {
  const [prof, onb] = await Promise.allSettled([
    request<unknown>('/api/provider/profile'),
    getOnboarding(request),
  ])
  if (prof.status === 'fulfilled') {
    const profile = normalizeProfile(prof.value)
    const zones = profile.zones_catalog ?? (onb.status === 'fulfilled' ? onb.value.catalog.zones : { cdmx: [], edomex: [], estados: {} })
    return { profile, zones, source: 'profile' }
  }
  const missing = prof.reason instanceof ApiError && (prof.reason.status === 404 || prof.reason.status === 405)
  if (missing && onb.status === 'fulfilled') return fromOnboarding(onb.value)
  throw prof.reason
}

/**
 * PATCH /api/provider/profile. Se hace con fetch propio porque el 400 del backend trae `fields` al nivel
 * de la respuesta y el cliente común solo conserva el mensaje general.
 */
export async function patchProviderProfile(
  token: string | null,
  patch: ProfilePatch,
): Promise<ProviderProfile> {
  if (API_URL_MISSING) throw new ApiError(0, 'El servicio no está disponible en este momento.')
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  const side = getActiveSide()
  if (side) headers['X-Agua-Side'] = side
  let res: Response
  try {
    res = await fetch(`${API_URL}/api/provider/profile`, { method: 'PATCH', headers, body: JSON.stringify(patch) })
  } catch {
    throw new ApiError(0, 'No hay conexión con el servidor. Intenta de nuevo.')
  }
  const j = (await res.json().catch(() => ({}))) as Raw
  if (res.ok) return normalizeProfile(j)
  const errObj = obj(j.error)
  const code = typeof j.error === 'string' ? j.error : typeof errObj.code === 'string' ? errObj.code : undefined
  const message = str(j.message) || str(errObj.message) || `Error ${res.status}`
  const fields: Record<string, string> = {}
  for (const [k, v] of Object.entries(obj(j.fields))) if (typeof v === 'string') fields[k] = v
  if (res.status === 400 && Object.keys(fields).length) throw new ProfileValidationError(message, fields)
  throw new ApiError(res.status, message, code, errObj.details as Record<string, unknown> | undefined)
}
