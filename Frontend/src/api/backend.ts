/**
 * Adaptador entre las páginas del front (tipos de src/types.ts) y la API Flask
 * real (Backend/, contrato de José). Solo se usa cuando VITE_USE_MOCKS=false.
 *
 * - Traduce rutas y cuerpos de petición (p. ej. /deliver -> /deliveries,
 *   schedule -> time_window, liters_received -> liters).
 * - Traduce las respuestas del backend a Order / Member / Offer / etc.
 * - Autenticación: con Clerk manda `Authorization: Bearer <token>`; sin Clerk
 *   (modo demo) manda `X-User-Id` con los usuarios sembrados en seed_demo.sql
 *   (el backend debe tener ALLOW_DEV_AUTH=1).
 */
import type {
  FundingSummary,
  LogEntry,
  Member,
  Offer,
  Order,
  OrderStatus,
  ProviderOrderItem,
  Settlement,
  Tier,
  UserProfile,
  UserRole,
} from '../types'

// ---------------------------------------------------------------- tipos backend

interface BMember {
  id: number
  household_id: number
  name: string | null
  liters: number
  share: number | null
  accepted_version: number | null
  payment_status: 'none' | 'confirmed' | 'refunded'
  payment_mode: 'simulated' | 'codi' | null
  tx_hash: string | null
  delivery_status: 'pending' | 'delivered' | 'confirmed' | 'disputed'
  delivered_liters: number | null
  confirmed_liters: number | null
  evidence_url: string | null
  note: string | null
  is_me: boolean
  is_organizer: boolean
}

interface BOrder {
  id: number
  status: 'draft' | 'offered' | 'no_offer' | 'accepted' | 'funded' | 'delivered' | 'settled' | 'cancelled'
  version: number
  invite_code: string
  raw_text: string | null
  liters_total: number
  zone: string | null
  time_window: string | null
  max_budget: number | null
  organizer_id: number
  offer: {
    provider: {
      id: number
      name: string
      driver?: string | null
      plate?: string | null
      rating?: number | null
      rating_count?: number | null
      tier?: Tier | null
    }
    total: number | null
    provider_accepted_version: number | null
    fixed_fee?: number | null
  } | null
  members: BMember[]
  funding: { confirmed: number; total: number | null }
  negotiation_log: { round: number; provider: string; provider_id: number; offer: number; message: string | null }[]
  created_at: string | null
  updated_at?: string | null
  lat?: number | null
  lng?: number | null
  address?: string | null
  scheduled_at?: string | null
  mode?: string | null
  my_rating?: number | null
  can_rate?: boolean
}

interface BSettlementRow {
  member_id: number
  household_id: number
  name: string | null
  paid: number
  released: number
  retained: number
  refunded: number
  pending: number
  delivery_status: string
  payment_status: string
}

// ---------------------------------------------------------------- auth

const DEMO_USER_IDS: Record<UserRole, string> = {
  solicitante: (import.meta.env.VITE_DEMO_SOLICITANTE_ID as string | undefined) || 'demo_lupita',
  vecino: (import.meta.env.VITE_DEMO_VECINO_ID as string | undefined) || 'demo_ariana',
  proveedor: (import.meta.env.VITE_DEMO_PROVEEDOR_ID as string | undefined) || 'demo_beto',
}

/** Con Clerk, la cuenta de proveedor "reclama" la pipa sembrada con este id. */
// Solo si se define a propósito: una cuenta proveedor toma una pipa sembrada.
const DEMO_PROVIDER_ID = Number(import.meta.env.VITE_DEMO_PROVIDER_ID ?? '') || null

export class BackendError extends Error {
  status: number
  detail: string
  constructor(status: number, detail: string) {
    super(detail)
    this.status = status
    this.detail = detail
  }
}

interface Ctx {
  baseUrl: string
  token: string | null
  user: UserProfile | null
}

function authHeaders(ctx: Ctx): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json' }
  if (ctx.token && !ctx.token.startsWith('demo-token:')) {
    h.Authorization = `Bearer ${ctx.token}`
  } else if (ctx.user) {
    h['X-User-Id'] = DEMO_USER_IDS[ctx.user.role]
  }
  return h
}

async function raw<T>(ctx: Ctx, method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${ctx.baseUrl}${path}`, {
    method,
    headers: authHeaders(ctx),
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  if (!res.ok) {
    let detail = `Error ${res.status}`
    try {
      const j = (await res.json()) as { message?: string; error?: string }
      detail = j.message ?? j.error ?? detail
    } catch {
      // respuesta sin JSON
    }
    throw new BackendError(res.status, detail)
  }
  return (await res.json()) as T
}

// El backend crea el hogar al primer request; aquí se le dice su rol y nombre
// una vez por sesión y usuario (POST /api/me/role).
const profileSynced = new Set<string>()

async function ensureProfile(ctx: Ctx): Promise<void> {
  const u = ctx.user
  if (!u) return
  const key = `${u.id}:${u.role}:${ctx.token ? 'tok' : 'demo'}`
  if (profileSynced.has(key)) return
  const usingDemoHeader = !ctx.token || ctx.token.startsWith('demo-token:')
  // Los usuarios demo ya están sembrados con su rol y nombre.
  if (!usingDemoHeader) {
    const body: Record<string, unknown> = { role: u.role, name: u.name }
    if (u.role === 'proveedor' && DEMO_PROVIDER_ID) body.claim_provider_id = DEMO_PROVIDER_ID
    try {
      await raw(ctx, 'POST', '/api/me/role', body)
    } catch (err) {
      // No bloquea la app: si falla, las rutas devolverán el error concreto.
      console.warn('No se pudo sincronizar el perfil con el backend', err)
    }
  }
  profileSynced.add(key)
}

// ---------------------------------------------------------------- mapeos

function mapStatus(o: BOrder): OrderStatus {
  switch (o.status) {
    case 'draft':
      return 'confirmed'
    case 'offered':
      return 'offer_ready'
    case 'no_offer':
      return 'no_offer'
    case 'accepted':
      return 'funding'
    case 'funded':
      return o.members.some((m) => m.delivery_status !== 'pending') ? 'delivering' : 'funded'
    case 'delivered':
      return o.members.some((m) => m.delivery_status === 'disputed') ? 'disputed' : 'completed'
    case 'settled':
      return 'completed'
    case 'cancelled':
      return 'cancelled'
  }
}

function userIdFor(m: BMember, me: UserProfile | null): string {
  return m.is_me && me ? me.id : `hh-${m.household_id}`
}

function mapMember(m: BMember, o: BOrder, me: UserProfile | null): Member {
  return {
    id: String(m.id),
    user_id: userIdFor(m, me),
    name: m.name ?? `Hogar ${m.household_id}`,
    role: m.is_organizer ? 'solicitante' : 'vecino',
    address: '',
    liters: m.liters,
    amount_mxn: m.share ?? 0,
    accepted: m.accepted_version !== null && m.accepted_version === o.version,
    accepted_version: m.accepted_version,
    payment_status:
      m.payment_status === 'confirmed' ? 'confirmed' : m.payment_status === 'refunded' ? 'refunded' : 'pending',
    idempotency_key: null,
    tx_hash: m.tx_hash,
    driver_delivered_liters: m.delivered_liters,
    driver_photo_url: m.evidence_url,
    driver_notes: null,
    buyer_confirmed: m.delivery_status === 'confirmed' ? true : m.delivery_status === 'disputed' ? false : null,
    buyer_received_liters: m.confirmed_liters,
    buyer_issue_note: m.note,
  }
}

function mapOffer(o: BOrder): Offer | null {
  if (!o.offer || o.offer.total === null) return null
  const total = o.offer.total
  const fee = Math.min(o.offer.fixed_fee ?? 0, total)
  return {
    version: o.version,
    provider: {
      id: String(o.offer.provider.id),
      name: o.offer.provider.name,
      owner_name: o.offer.provider.name,
      driver: o.offer.provider.driver ?? null,
      plate: o.offer.provider.plate ?? null,
      rating: o.offer.provider.rating ?? null,
      rating_count: o.offer.provider.rating_count ?? null,
      tier: o.offer.provider.tier ?? null,
    },
    total_mxn: total,
    water_mxn: Math.round((total - fee) * 100) / 100,
    delivery_fee_mxn: fee,
    liters_total: o.liters_total,
    schedule: o.time_window ?? '',
    provider_accepted: o.offer.provider_accepted_version === o.version,
    created_at: o.created_at ?? new Date().toISOString(),
  }
}

function mapLog(o: BOrder): LogEntry[] {
  const ts = o.created_at
    ? new Date(o.created_at).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })
    : ''
  const entries: LogEntry[] = o.negotiation_log.map((l) => ({
    id: `${l.provider_id}-${l.round}`,
    round: l.round,
    provider_name: l.provider,
    message: `Ronda ${l.round} · ${l.provider}: ${l.message ?? ''}`,
    price_mxn: l.offer,
    status: l.round === 1 ? 'info' : l.message?.startsWith('Proveedor rechazó') ? 'rejected' : 'counteroffer',
    timestamp: ts,
  }))
  if (o.offer && o.offer.total !== null && o.status !== 'no_offer') {
    entries.push({
      id: 'best',
      provider_name: o.offer.provider.name,
      message: `Mejor oferta dentro de tu máximo: ${o.offer.provider.name} por $${o.offer.total.toLocaleString('es-MX')} MXN.`,
      price_mxn: o.offer.total,
      status: 'accepted',
      timestamp: ts,
    })
  }
  return entries
}

function mapFunding(o: BOrder): FundingSummary {
  return { confirmed: o.funding.confirmed ?? 0, requested: 0, total: o.funding.total ?? 0 }
}

export function mapOrder(o: BOrder, me: UserProfile | null): Order {
  const organizer = o.members.find((m) => m.is_organizer)
  return {
    id: String(o.id),
    invite_code: o.invite_code,
    organizer_id: organizer ? userIdFor(organizer, me) : `hh-${o.organizer_id}`,
    organizer_name: organizer?.name ?? '',
    raw_text: o.raw_text ?? '',
    liters: o.liters_total,
    zone: o.zone ?? '',
    schedule: o.time_window ?? '',
    max_budget: o.max_budget ?? 0,
    status: mapStatus(o),
    members: o.members.map((m) => mapMember(m, o, me)),
    offer: mapOffer(o),
    negotiation_log: mapLog(o),
    funding: mapFunding(o),
    created_at: o.created_at ?? new Date().toISOString(),
    updated_at: o.updated_at ?? o.created_at ?? null,
    lat: o.lat ?? null,
    lng: o.lng ?? null,
    address: o.address ?? null,
    scheduled_at: o.scheduled_at ?? null,
    mode: o.mode ?? null,
    my_rating: o.my_rating ?? null,
    can_rate: Boolean(o.can_rate),
  }
}

function mapProviderItem(o: BOrder): ProviderOrderItem {
  const organizer = o.members.find((m) => m.is_organizer)
  return {
    id: String(o.id),
    zone: o.zone ?? '',
    organizer_name: organizer?.name ?? '',
    liters: o.liters_total,
    schedule: o.time_window ?? '',
    total_mxn: o.offer?.total ?? 0,
    version: o.version,
    status: mapStatus(o),
    provider_accepted: o.offer?.provider_accepted_version === o.version,
    funding: mapFunding(o),
    members_count: o.members.length,
    lat: o.lat ?? null,
    lng: o.lng ?? null,
    address: o.address ?? null,
    scheduled_at: o.scheduled_at ?? null,
  }
}

// ---------------------------------------------------------------- enrutador

type Body = Record<string, unknown>

function clean(obj: Body): Body {
  const out: Body = {}
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined && v !== null && v !== '') out[k] = v
  }
  return out
}

/**
 * Atiende la misma API que usan las páginas (la de los mocks) contra el
 * backend real.
 */
export async function backendApi<T>(
  baseUrl: string,
  path: string,
  method: string,
  body: Body,
  token: string | null,
  user: UserProfile | null,
): Promise<T> {
  const ctx: Ctx = { baseUrl, token, user }
  await ensureProfile(ctx)
  const asOrder = (o: BOrder) => mapOrder(o, user) as T
  let m: RegExpMatchArray | null

  if (method === 'POST' && path === '/api/orders') {
    const r = await raw<{ order: BOrder }>(ctx, 'POST', '/api/orders', clean({ text: body.text, liters: body.liters }))
    return asOrder(r.order)
  }

  // Pedido directo a una pipa del mapa (contrato API_PIPAS.md).
  if (method === 'POST' && path === '/api/orders/direct') {
    return asOrder(
      await raw<BOrder>(
        ctx,
        'POST',
        path,
        clean({
          provider_id: Number(body.provider_id),
          liters: Number(body.liters),
          lat: body.lat,
          lng: body.lng,
          address: body.address,
          scheduled_at: body.scheduled_at,
          max_budget: body.max_budget !== undefined ? Number(body.max_budget) : undefined,
        }),
      ),
    )
  }

  if (method === 'GET' && path === '/api/orders/mine') {
    return (await raw<unknown>(ctx, 'GET', path)) as T
  }

  if (method === 'GET' && (m = path.match(/^\/api\/orders\/invite\/([^/]+)$/))) {
    const p = await raw<{
      order_id: number
      zone: string | null
      time_window: string | null
      liters_total: number
      members_count: number
      organizer_name: string | null
      status: BOrder['status']
    }>(ctx, 'GET', path)
    const preview: Order = {
      id: String(p.order_id),
      invite_code: decodeURIComponent(m[1]).toUpperCase(),
      organizer_id: '',
      organizer_name: p.organizer_name ?? '',
      raw_text: '',
      liters: p.liters_total,
      zone: p.zone ?? '',
      schedule: p.time_window ?? '',
      max_budget: 0,
      status: mapStatus({ status: p.status, members: [] } as unknown as BOrder),
      members: [],
      offer: null,
      negotiation_log: [],
      funding: { confirmed: 0, requested: 0, total: 0 },
      created_at: new Date().toISOString(),
    }
    return preview as T
  }

  if (method === 'POST' && path === '/api/orders/join') {
    return asOrder(
      await raw<BOrder>(ctx, 'POST', path, clean({ invite_code: body.invite_code, liters: Number(body.liters) })),
    )
  }

  if (method === 'GET' && path === '/api/provider/orders') {
    const list = await raw<BOrder[]>(ctx, 'GET', path)
    return list.map(mapProviderItem) as T
  }

  if (method === 'POST' && /^\/api\/provider\/orders\/[^/]+\/accept$/.test(path)) {
    return asOrder(await raw<BOrder>(ctx, 'POST', path, { version: Number(body.version) }))
  }

  if (method === 'POST' && (m = path.match(/^\/api\/provider\/orders\/([^/]+)\/(deliver|deliveries)$/))) {
    return asOrder(
      await raw<BOrder>(ctx, 'POST', `/api/provider/orders/${m[1]}/deliveries`, {
        member_id: Number(body.member_id),
        liters: Number(body.liters),
        evidence_url: body.photo_data_url ?? body.evidence_url ?? null,
      }),
    )
  }

  if (/^\/api\/orders\/[^/]+$/.test(path)) {
    if (method === 'GET') return asOrder(await raw<BOrder>(ctx, 'GET', path))
    if (method === 'PATCH') {
      return asOrder(
        await raw<BOrder>(
          ctx,
          'PATCH',
          path,
          clean({
            liters: body.liters !== undefined ? Number(body.liters) : undefined,
            zone: body.zone,
            time_window: body.schedule ?? body.time_window,
            max_budget: body.max_budget !== undefined ? Number(body.max_budget) : undefined,
          }),
        ),
      )
    }
  }

  if (method === 'POST' && (m = path.match(/^\/api\/orders\/([^/]+)\/(negotiate|accept|pay|cancel|leave)$/))) {
    const payload =
      m[2] === 'accept'
        ? { version: Number(body.version) }
        : m[2] === 'pay'
          ? clean({ idempotency_key: body.idempotency_key })
          : body
    return asOrder(await raw<BOrder>(ctx, 'POST', path, payload))
  }

  // CoDi: el backend devuelve {charge, order}; el pedido se traduce al modelo del front.
  if ((method === 'POST' || method === 'GET') && /^\/api\/orders\/[^/]+\/codi\/charge$/.test(path)) {
    const r = await raw<{ charge: unknown; order: BOrder }>(ctx, method, path, method === 'POST' ? {} : undefined)
    return { charge: r.charge ?? null, order: mapOrder(r.order, user) } as T
  }

  if (method === 'POST' && /^\/api\/orders\/[^/]+\/confirm$/.test(path)) {
    return asOrder(
      await raw<BOrder>(
        ctx,
        'POST',
        path,
        clean({
          ok: Boolean(body.ok),
          liters: body.liters_received ?? body.liters,
          note: body.note,
          evidence_url: body.evidence_url,
        }),
      ),
    )
  }

  if (method === 'GET' && (m = path.match(/^\/api\/orders\/([^/]+)\/settlement$/))) {
    const [s, o] = await Promise.all([
      raw<{ status: string; households: BSettlementRow[] }>(ctx, 'GET', path),
      raw<BOrder>(ctx, 'GET', `/api/orders/${m[1]}`),
    ])
    const mine = o.members.find((x) => x.is_me)
    const row = s.households.find((h) => mine && h.member_id === mine.id)
    if (!row) throw new BackendError(404, 'Sin liquidación para tu hogar')
    const label =
      row.refunded > 0
        ? 'Devuelto a tu hogar'
        : row.retained > 0
          ? 'Retenido: en mediación por tu reporte'
          : row.released > 0
            ? 'Liberado al proveedor'
            : row.pending > 0
              ? 'En custodia hasta confirmar la entrega'
              : 'Sin pagos todavía'
    const settlement: Settlement = {
      order_id: String(o.id),
      member_id: String(row.member_id),
      member_name: row.name ?? '',
      paid: row.paid,
      released: row.released,
      held: row.retained + row.pending,
      refunded: row.refunded,
      status_label: label,
    }
    return settlement as T
  }

  // Cualquier otra ruta se pasa tal cual.
  return raw<T>(ctx, method, path, Object.keys(body).length ? body : undefined)
}
