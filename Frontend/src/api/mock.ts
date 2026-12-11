import { mockFleet, mockQuotes } from '../fleet/mockFleet'
import { serverNowS } from '../fleet/sim'
import type {
  BankAccount,
  CodiCharge,
  InterviewPricing,
  InterviewState,
  LatLngTuple,
  LogEntry,
  Member,
  Order,
  ProviderOrderItem,
  Settlement,
  Tracking,
  TrackingPhase,
  UserProfile,
} from '../types'
import { ApiError, type ApiRequestOptions } from './errors'


const MOCK_DB_KEY = 'aguaflow_mock_orders_v2'

function nowStamp(): string {
  return new Date().toLocaleTimeString('es-MX', {
    hour: '2-digit',
    minute: '2-digit',
  })
}

function recalculateOrder(order: Order): Order {
  const totalLiters = order.members.reduce((sum, m) => sum + m.liters, 0)
  const offerTotal = order.offer?.total_mxn ?? 0

  let running = 0
  const members: Member[] = order.members.map((m, idx) => {
    let amount = 0
    if (offerTotal > 0 && totalLiters > 0) {
      amount =
        idx === order.members.length - 1
          ? offerTotal - running
          : Math.round((m.liters / totalLiters) * offerTotal)
      running += amount
    }
    return {
      ...m,
      amount_mxn: amount,
    }
  })

  const confirmed = members
    .filter((m) => m.payment_status === 'confirmed')
    .reduce((sum, m) => sum + m.amount_mxn, 0)
  const requested = members
    .filter((m) => m.payment_status === 'requested')
    .reduce((sum, m) => sum + m.amount_mxn, 0)

  let status = order.status
  if (offerTotal > 0 && confirmed >= offerTotal && status === 'funding') {
    status = 'funded'
  } else if (
    offerTotal > 0 &&
    order.offer?.provider_accepted &&
    members.length > 0 &&
    members.every((m) => m.accepted && m.accepted_version === order.offer?.version) &&
    status === 'offer_ready'
  ) {
    status = 'funding'
  }

  return {
    ...order,
    liters: totalLiters > 0 ? totalLiters : order.liters,
    members,
    status,
    funding: {
      confirmed,
      requested,
      total: offerTotal,
    },
  }
}

function createSeedOrders(): Record<string, Order> {
  const seed: Order = recalculateOrder({
    id: 'ord-demo-1',
    invite_code: 'SAUCES5000',
    organizer_id: 'user-lupita',
    organizer_name: 'Lupita Morales',
    raw_text:
      'Necesitamos 5,000 litros para hoy en dos casas contiguas en Col. Del Valle, máximo $1,000 entre ambas.',
    liters: 2500,
    zone: 'Col. Del Valle, Calle Sauces',
    schedule: 'Hoy · 15:00 – 18:00',
    max_budget: 1000,
    status: 'confirmed',
    members: [
      {
        id: 'mem-lupita',
        user_id: 'user-lupita',
        name: 'Lupita Morales',
        role: 'solicitante',
        address: 'Calle Sauces #42, Col. Del Valle',
        liters: 2500,
        amount_mxn: 0,
        accepted: false,
        accepted_version: null,
        payment_status: 'pending',
        idempotency_key: null,
        tx_hash: null,
        driver_delivered_liters: null,
        driver_photo_url: null,
        driver_notes: null,
        buyer_confirmed: null,
        buyer_received_liters: null,
        buyer_issue_note: null,
      },
    ],
    offer: null,
    negotiation_log: [],
    funding: { confirmed: 0, requested: 0, total: 0 },
    created_at: new Date().toISOString(),
  })

  return { [seed.id]: seed }
}

function readMockDb(): Record<string, Order> {
  try {
    const raw = localStorage.getItem(MOCK_DB_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, Order>
      if (Object.keys(parsed).length > 0) return parsed
    }
  } catch {
    // fallback to seed
  }
  const seeded = createSeedOrders()
  writeMockDb(seeded)
  return seeded
}

function writeMockDb(db: Record<string, Order>): void {
  try {
    localStorage.setItem(MOCK_DB_KEY, JSON.stringify(db))
  } catch {
    // ignore quota error
  }
}

export function resetMockDb(): void {
  writeMockDb(createSeedOrders())
}

function parsePromptToFields(text: string): {
  liters: number
  zone: string
  schedule: string
  max_budget: number
} {
  const litersMatch = text.match(/(\d[\d,.]*)\s*(?:l|litros?)/i)
  const budgetMatch = text.match(
    /\$\s*(\d[\d,.]*)|(?:m[aá]ximo|presupuesto|tope)\s*(?:de\s*)?\$?\s*(\d[\d,.]*)/i,
  )
  const zoneMatch = text.match(/col(?:onia)?\.?\s+([a-záéíóúñ\s]{3,30})/i)

  const liters = litersMatch ? Number(litersMatch[1].replace(/[,.]/g, '')) : 5000
  const rawBudget = budgetMatch?.[1] ?? budgetMatch?.[2]
  const max_budget = rawBudget ? Number(rawBudget.replace(/[,.]/g, '')) : 1000
  const zone = zoneMatch ? `Col. ${zoneMatch[1].trim()}` : 'Col. Del Valle'
  const lower = text.toLowerCase()
  const schedule = lower.includes('mañana')
    ? 'Mañana · 09:00 – 12:00'
    : 'Hoy · 15:00 – 18:00'

  return {
    liters: Number.isFinite(liters) && liters > 0 ? liters : 5000,
    zone,
    schedule,
    max_budget: Number.isFinite(max_budget) && max_budget > 0 ? max_budget : 1000,
  }
}

function findCurrentMember(order: Order, user: UserProfile | null): Member | undefined {
  if (!user) return order.members[0]
  return (
    order.members.find((m) => m.user_id === user.id) ??
    order.members.find((m) => m.role === user.role)
  )
}

// ---------- Mocks: rastreo y entrevista ----------

const MOCK_TRIP_S = 180

function mockTracking(order: Order): Tracking {
  const dest: LatLngTuple = [order.lat ?? 19.3574, order.lng ?? -99.0927]
  const start: LatLngTuple = [dest[0] - 0.012, dest[1] - 0.014]
  const mid: LatLngTuple = [dest[0] - 0.012, dest[1]]
  const key = `aguaflow_mock_dispatch_${order.id}`
  const dispatchedStatuses = ['funded', 'delivering', 'completed', 'disputed']
  let dispatchedAt: number | null = null
  if (dispatchedStatuses.includes(order.status)) {
    const saved = Number(localStorage.getItem(key))
    dispatchedAt = saved > 0 ? saved : serverNowS()
    if (!(saved > 0)) localStorage.setItem(key, String(dispatchedAt))
  }
  let progress = 0
  let phase: TrackingPhase = 'esperando_fondeo'
  if (dispatchedAt !== null) {
    progress = Math.min(1, (serverNowS() - dispatchedAt) / MOCK_TRIP_S)
    phase = order.status === 'completed' ? 'entregada' : progress >= 1 ? 'llego' : 'en_camino'
  }
  const route: LatLngTuple[] = [start, mid, dest]
  const o = order.offer
  const pos = progress >= 1 ? dest : progress <= 0 ? start : progress < 0.5
    ? [start[0], start[1] + (mid[1] - start[1]) * (progress / 0.5)]
    : [mid[0] + (dest[0] - mid[0]) * ((progress - 0.5) / 0.5), mid[1]]
  return {
    order_id: order.id,
    status: order.status,
    phase,
    provider: o
      ? {
          id: Number(o.provider.id) || 1,
          name: o.provider.name,
          driver: o.provider.driver ?? o.provider.owner_name,
          plate: o.provider.plate ?? 'AGF-102',
          rating: o.provider.rating ?? 4.8,
          tier: o.provider.tier ?? 'oro',
        }
      : null,
    destination: { lat: dest[0], lng: dest[1], address: order.address ?? order.zone },
    truck: { lat: pos[0], lng: pos[1] },
    route,
    dispatched_at: dispatchedAt ? new Date(dispatchedAt * 1000).toISOString() : null,
    trip_s: MOCK_TRIP_S,
    progress,
    eta_min: Math.max(0, Math.ceil(((1 - progress) * MOCK_TRIP_S) / 60)),
    scheduled_at: order.scheduled_at ?? null,
    server_time: serverNowS(),
  }
}

const INTERVIEW_KEY = 'aguaflow_mock_interview_v1'
const INTERVIEW_STEPS: { key: string; q: string }[] = [
  { key: 'price_per_liter', q: '¿Cuánto cobras por litro (o por cada mil litros)?' },
  { key: 'price_per_km', q: '¿Y cuánto cobras por kilómetro recorrido?' },
  { key: 'years_active', q: '¿Cuánto tiempo llevas trabajando con pipas?' },
  { key: 'work_days', q: '¿Qué días trabajas?' },
  { key: 'work_hours', q: '¿En qué horario?' },
  { key: 'capacity_l', q: '¿De cuántos litros es tu pipa y en qué zona trabajas?' },
]

function readInterview(): InterviewState {
  try {
    const raw = localStorage.getItem(INTERVIEW_KEY)
    if (raw) return JSON.parse(raw) as InterviewState
  } catch {
    // estado nuevo
  }
  return {
    status: 'in_progress',
    next_key: INTERVIEW_STEPS[0].key,
    question: INTERVIEW_STEPS[0].q,
    answers: {},
    messages: [],
  }
}

function advanceInterview(state: InterviewState, message: string): InterviewState {
  const clean = message.trim()
  const messages = [...state.messages]
  const answers = { ...(state.answers ?? {}) }
  if (state.status === 'done') return state
  if (!clean && messages.length === 0) {
    messages.push({ role: 'agent', text: `Hola, soy el agente de Agua en tu Casa. ${INTERVIEW_STEPS[0].q}` })
  } else if (clean) {
    messages.push({ role: 'provider', text: clean })
    if (state.next_key) answers[state.next_key] = clean
    const idx = INTERVIEW_STEPS.findIndex((x) => x.key === state.next_key)
    const next = INTERVIEW_STEPS[idx + 1]
    if (next) {
      messages.push({ role: 'agent', text: next.q })
      const out: InterviewState = { status: 'in_progress', next_key: next.key, question: next.q, answers, messages }
      localStorage.setItem(INTERVIEW_KEY, JSON.stringify(out))
      return out
    }
    const n = Number(String(answers.price_per_liter ?? '').replace(/[^\d.]/g, '')) || 0.2
    const per1000 = Math.round((n < 5 ? n * 1000 : n) * 0.95)
    const pricing: InterviewPricing = {
      price_per_1000: per1000,
      price_per_km: 11,
      fixed_fee: 90,
      min_total: 600,
      explanation: `Pides lo equivalente a $${(per1000 / 0.95).toFixed(0)} por mil litros; la mediana de tu zona es $210. Te dejo en $${per1000} por mil, dentro del margen de ±15 % y acorde a tu nivel.`,
    }
    messages.push({ role: 'agent', text: 'Listo, con eso ya tengo tu tarifa. Revisa el resumen.' })
    const done: InterviewState = { status: 'done', next_key: null, question: null, answers, messages, pricing }
    localStorage.setItem(INTERVIEW_KEY, JSON.stringify(done))
    return done
  }
  const out: InterviewState = { ...state, messages }
  localStorage.setItem(INTERVIEW_KEY, JSON.stringify(out))
  return out
}

interface MockCharge {
  id: number
  qr_id: string
  amount: number
  concept: string
  expires_ms: number
  pay_at_ms: number
  status: CodiCharge['status']
}

function toCharge(c: MockCharge): CodiCharge {
  return {
    id: c.id,
    qr_id: c.qr_id,
    qr_string: `00020101021226MOCK${c.qr_id}5204000053034845404${c.amount.toFixed(2)}5802MX5913AGUA EN TU CASA6007MEXICO62070503***6304ABCD`,
    amount: c.amount,
    paid_amount: c.status === 'paid' ? c.amount : 0,
    concept: c.concept,
    expires_at: new Date(c.expires_ms).toISOString(),
    status: c.status,
    payee: { name: 'Cuenta de prueba pey (demo local)', kind: 'platform_test' },
  }
}

export async function mockApi<T>(path: string, opts: ApiRequestOptions): Promise<T> {
  const method = opts.method ?? 'GET'
  const body = (opts.body ?? {}) as Record<string, unknown>
  const user = opts.user ?? null
  const db = readMockDb()

  // POST /api/orders -> crear pedido desde chat del agente (S01)
  if (method === 'POST' && path === '/api/orders') {
    const text = String(body.text ?? '')
    const parsed = parsePromptToFields(text)
    const id = `ord-${Date.now().toString(36)}`
    const code = `AGUA${Math.floor(1000 + Math.random() * 9000)}`
    const organizerId = user?.id ?? 'user-lupita'
    const organizerName = user?.name ?? 'Lupita Morales'
    const initialMemberLiters = parsed.liters >= 4000 ? Math.round(parsed.liters / 2) : parsed.liters

    const created: Order = recalculateOrder({
      id,
      invite_code: code,
      organizer_id: organizerId,
      organizer_name: organizerName,
      raw_text: text,
      liters: parsed.liters,
      zone: parsed.zone,
      schedule: parsed.schedule,
      max_budget: parsed.max_budget,
      status: 'draft',
      members: [
        {
          id: `mem-${Date.now().toString(36)}`,
          user_id: organizerId,
          name: organizerName,
          role: 'solicitante',
          address: `Casa #1, ${parsed.zone}`,
          liters: initialMemberLiters,
          amount_mxn: 0,
          accepted: false,
          accepted_version: null,
          payment_status: 'pending',
          idempotency_key: null,
          tx_hash: null,
          driver_delivered_liters: null,
          driver_photo_url: null,
          driver_notes: null,
          buyer_confirmed: null,
          buyer_received_liters: null,
          buyer_issue_note: null,
        },
      ],
      offer: null,
      negotiation_log: [],
      funding: { confirmed: 0, requested: 0, total: 0 },
      created_at: new Date().toISOString(),
    })

    db[id] = created
    writeMockDb(db)
    return created as T
  }

  // GET /api/orders/join/:code (preview de invitación sin crear deuda V01/V08)
  const invitePreviewMatch = path.match(/^\/api\/orders\/invite\/([^/]+)$/)
  if (method === 'GET' && invitePreviewMatch) {
    const code = decodeURIComponent(invitePreviewMatch[1]).toUpperCase()
    const order = Object.values(db).find((o) => o.invite_code.toUpperCase() === code)
    if (!order) throw new ApiError(404, 'Invitación no encontrada o expirada.')
    return order as T
  }

  // POST /api/orders/join (V02: vecina se une indicando sus litros)
  if (method === 'POST' && path === '/api/orders/join') {
    const code = String(body.invite_code ?? '').toUpperCase()
    const liters = Math.max(500, Number(body.liters ?? 2500))
    const address = String(body.address ?? 'Casa contigua #44, Col. Del Valle')
    const order = Object.values(db).find((o) => o.invite_code.toUpperCase() === code)
    if (!order) throw new ApiError(404, 'No existe un grupo con ese código de invitación.')

    const joinUserId = user?.id ?? 'user-ariana'
    const joinName = user?.name ?? 'Ariana Gómez'

    const existing = order.members.find((m) => m.user_id === joinUserId)
    let nextMembers: Member[]
    if (existing) {
      nextMembers = order.members.map((m) =>
        m.user_id === joinUserId ? { ...m, liters, address, accepted: false } : m,
      )
    } else {
      nextMembers = [
        ...order.members,
        {
          id: `mem-${Date.now().toString(36)}`,
          user_id: joinUserId,
          name: joinName,
          role: 'vecino',
          address,
          liters,
          amount_mxn: 0,
          accepted: false,
          accepted_version: null,
          payment_status: 'pending',
          idempotency_key: null,
          tx_hash: null,
          driver_delivered_liters: null,
          driver_photo_url: null,
          driver_notes: null,
          buyer_confirmed: null,
          buyer_received_liters: null,
          buyer_issue_note: null,
        },
      ]
    }

    // Si ya había oferta, incrementa versión para forzar re-aceptación (409 si alguien intenta versión vieja)
    const nextOffer = order.offer
      ? {
          ...order.offer,
          version: order.offer.version + 1,
          liters_total: nextMembers.reduce((s, m) => s + m.liters, 0),
          provider_accepted: false,
        }
      : null

    const updated = recalculateOrder({
      ...order,
      members: nextMembers.map((m) => ({
        ...m,
        accepted: false,
        accepted_version: null,
      })),
      offer: nextOffer,
    })

    db[order.id] = updated
    writeMockDb(db)
    return updated as T
  }

  // GET /api/provider/orders
  if (method === 'GET' && path === '/api/provider/orders') {
    const list: ProviderOrderItem[] = Object.values(db)
      .filter((o) => o.offer !== null)
      .map((o) => ({
        id: o.id,
        zone: o.zone,
        organizer_name: o.organizer_name,
        liters: o.liters,
        schedule: o.schedule,
        total_mxn: o.offer!.total_mxn,
        version: o.offer!.version,
        status: o.status,
        provider_accepted: o.offer!.provider_accepted,
        funding: o.funding,
        members_count: o.members.length,
      }))
    return list as T
  }

  // POST /api/provider/orders/:id/accept
  const provAcceptMatch = path.match(/^\/api\/provider\/orders\/([^/]+)\/accept$/)
  if (method === 'POST' && provAcceptMatch) {
    const id = provAcceptMatch[1]
    const order = db[id]
    if (!order || !order.offer) throw new ApiError(404, 'Pedido u oferta no encontrada.')
    const version = Number(body.version)
    if (version !== order.offer.version) {
      throw new ApiError(409, 'La oferta cambió de versión.')
    }
    const updated = recalculateOrder({
      ...order,
      offer: { ...order.offer, provider_accepted: true },
    })
    db[id] = updated
    writeMockDb(db)
    return updated as T
  }

  // POST /api/provider/orders/:id/deliver
  const provDeliverMatch = path.match(/^\/api\/provider\/orders\/([^/]+)\/deliver$/)
  if (method === 'POST' && provDeliverMatch) {
    const id = provDeliverMatch[1]
    const order = db[id]
    if (!order) throw new ApiError(404, 'Pedido no encontrado.')
    const memberId = String(body.member_id ?? '')
    const liters = Number(body.liters ?? 0)
    const photoUrl = body.photo_data_url ? String(body.photo_data_url) : null
    const notes = body.notes ? String(body.notes) : 'Entrega registrada por repartidor.'

    const updated = recalculateOrder({
      ...order,
      status: 'delivering',
      members: order.members.map((m) =>
        m.id === memberId
          ? {
              ...m,
              driver_delivered_liters: liters,
              driver_photo_url: photoUrl ?? m.driver_photo_url,
              driver_notes: notes,
            }
          : m,
      ),
    })
    db[id] = updated
    writeMockDb(db)
    return updated as T
  }


  // ---------- Pipas en el mapa (mocks simplificados) ----------

  if (method === 'GET' && path === '/api/me') {
    return { provider: { id: 1, interview_done: readInterview().status === 'done' } } as T
  }

  if (method === 'GET' && path === '/api/fleet') {
    return mockFleet() as T
  }

  if (method === 'GET' && path.startsWith('/api/quotes')) {
    const q = new URLSearchParams(path.split('?')[1] ?? '')
    return mockQuotes(Number(q.get('lat')) || 19.3574, Number(q.get('lng')) || -99.0927, Number(q.get('liters')) || 2500) as T
  }

  if (method === 'POST' && path === '/api/orders/direct') {
    const liters = Number(body.liters) || 2500
    const lat = Number(body.lat) || 19.3574
    const lng = Number(body.lng) || -99.0927
    const quote = mockQuotes(lat, lng, liters).quotes.find((qq) => qq.provider_id === Number(body.provider_id))
    if (!quote) throw new ApiError(404, 'Esa pipa ya no está disponible.')
    const id = `ord-${Date.now().toString(36)}`
    const organizerId = user?.id ?? 'user-lupita'
    const organizerName = user?.name ?? 'Lupita Morales'
    const scheduledAt = body.scheduled_at ? String(body.scheduled_at) : null
    const address = String(body.address ?? '') || 'Iztapalapa, CDMX'
    const created: Order = recalculateOrder({
      id,
      invite_code: `AGUA${Math.floor(1000 + Math.random() * 9000)}`,
      organizer_id: organizerId,
      organizer_name: organizerName,
      raw_text: `Pedido directo a ${quote.name}`,
      liters,
      zone: address,
      schedule: scheduledAt
        ? new Date(scheduledAt).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' })
        : 'Lo antes posible',
      max_budget: Number(body.max_budget) || quote.total,
      status: 'offer_ready',
      members: [
        {
          id: `mem-${Date.now().toString(36)}`,
          user_id: organizerId,
          name: organizerName,
          role: 'solicitante',
          address,
          liters,
          amount_mxn: 0,
          accepted: false,
          accepted_version: null,
          payment_status: 'pending',
          idempotency_key: null,
          tx_hash: null,
          driver_delivered_liters: null,
          driver_photo_url: null,
          driver_notes: null,
          buyer_confirmed: null,
          buyer_received_liters: null,
          buyer_issue_note: null,
        },
      ],
      offer: {
        version: 1,
        provider: {
          id: String(quote.provider_id),
          name: quote.name,
          owner_name: quote.driver,
          driver: quote.driver,
          plate: quote.plate,
          rating: quote.rating,
          rating_count: quote.rating_count,
          tier: quote.tier,
        },
        total_mxn: quote.total,
        water_mxn: quote.breakdown.water,
        delivery_fee_mxn: Math.round((quote.breakdown.distance + quote.breakdown.fixed_fee) * 100) / 100,
        liters_total: liters,
        schedule: scheduledAt ?? 'Lo antes posible',
        provider_accepted: true,
        created_at: new Date().toISOString(),
      },
      negotiation_log: [
        {
          id: `log-direct-${Date.now()}`,
          round: 1,
          provider_name: quote.name,
          price_mxn: quote.total,
          status: 'accepted',
          message: `Elegiste a ${quote.name}: total $${quote.total.toLocaleString('es-MX')}`,
          timestamp: nowStamp(),
        },
      ],
      funding: { confirmed: 0, requested: 0, total: 0 },
      created_at: new Date().toISOString(),
      lat,
      lng,
      address,
      scheduled_at: scheduledAt,
      mode: 'direct',
      my_rating: null,
      can_rate: false,
    })
    db[id] = created
    writeMockDb(db)
    return created as T
  }

  const trackMatch = path.match(/^\/api\/orders\/([^/]+)\/tracking$/)
  if (method === 'GET' && trackMatch) {
    const order = db[trackMatch[1]]
    if (!order) throw new ApiError(404, 'Pedido no encontrado.')
    return mockTracking(order) as T
  }

  const rateMatch = path.match(/^\/api\/orders\/([^/]+)\/rate$/)
  if (method === 'POST' && rateMatch) {
    const order = db[rateMatch[1]]
    if (!order) throw new ApiError(404, 'Pedido no encontrado.')
    if (order.my_rating) throw new ApiError(409, 'Ya calificaste este pedido.')
    const updated: Order = { ...order, my_rating: Number(body.stars) || 5, can_rate: false }
    db[order.id] = updated
    writeMockDb(db)
    return updated as T
  }

  if (path === '/api/provider/interview') {
    const state = readInterview()
    if (method === 'GET') return state as T
    return advanceInterview(state, String(body.message ?? '')) as T
  }

  // GET /api/orders/:id
  const getOrderMatch = path.match(/^\/api\/orders\/([^/]+)$/)
  if (method === 'GET' && getOrderMatch) {
    const id = getOrderMatch[1]
    const order = db[id]
    if (!order) throw new ApiError(404, 'Pedido no encontrado.')
    if (order.mode === 'direct') {
      return { ...order, can_rate: order.status === 'completed' && !order.my_rating } as T
    }
    return order as T
  }

  // PATCH /api/orders/:id (confirmar o editar ficha interpretada S01/S08)
  if (method === 'PATCH' && getOrderMatch) {
    const id = getOrderMatch[1]
    const order = db[id]
    if (!order) throw new ApiError(404, 'Pedido no encontrado.')

    const nextLiters = body.liters !== undefined ? Number(body.liters) : order.liters
    const nextZone = body.zone !== undefined ? String(body.zone) : order.zone
    const nextSchedule = body.schedule !== undefined ? String(body.schedule) : order.schedule
    const nextMaxBudget =
      body.max_budget !== undefined ? Number(body.max_budget) : order.max_budget

    const members =
      order.members.length === 1
        ? order.members.map((m) => ({
            ...m,
            liters: nextLiters >= 4000 ? Math.round(nextLiters / 2) : nextLiters,
            address: `Calle Sauces #42, ${nextZone}`,
          }))
        : order.members

    const updated = recalculateOrder({
      ...order,
      liters: nextLiters,
      zone: nextZone,
      schedule: nextSchedule,
      max_budget: nextMaxBudget,
      status: 'confirmed',
      members,
    })
    db[id] = updated
    writeMockDb(db)
    return updated as T
  }

  // POST /api/orders/:id/negotiate (S03 / S10)
  const negMatch = path.match(/^\/api\/orders\/([^/]+)\/negotiate$/)
  if (method === 'POST' && negMatch) {
    const id = negMatch[1]
    const order = db[id]
    if (!order) throw new ApiError(404, 'Pedido no encontrado.')

    const totalLiters = order.members.reduce((sum, m) => sum + m.liters, 0) || order.liters
    const minViable = Math.round((totalLiters / 1000) * 190) // 5,000L => $950 ($475 c/u)

    if (order.max_budget < minViable) {
      const log: LogEntry[] = [
        {
          id: `log-1-${Date.now()}`,
          round: 1,
          provider_name: 'Pipas Don Beto',
          price_mxn: minViable + 150,
          status: 'counteroffer',
          message: `Ronda 1: Don Beto ofrece $${(minViable + 150).toLocaleString('es-MX')} MXN por ${totalLiters.toLocaleString('es-MX')} L (fuera de tu tope de $${order.max_budget.toLocaleString('es-MX')}).`,
          timestamp: nowStamp(),
        },
        {
          id: `log-2-${Date.now()}`,
          round: 2,
          provider_name: 'Pipas del Valle',
          price_mxn: minViable,
          status: 'rejected',
          message: `Ronda 2: Pipas del Valle baja a $${minViable.toLocaleString('es-MX')} MXN, pero sigue arriba de tu máximo ($${order.max_budget.toLocaleString('es-MX')}). Se cerró sin compromiso.`,
          timestamp: nowStamp(),
        },
      ]

      const updated: Order = {
        ...order,
        status: 'no_offer',
        offer: null,
        negotiation_log: log,
        funding: { confirmed: 0, requested: 0, total: 0 },
      }
      db[id] = updated
      writeMockDb(db)
      return updated as T
    }

    const agreedTotal = Math.min(order.max_budget, minViable)
    const nextVersion = (order.offer?.version ?? 0) + 1
    const log: LogEntry[] = [
      {
        id: `log-1-${Date.now()}`,
        round: 1,
        provider_name: 'Pipas Don Beto',
        price_mxn: agreedTotal + 150,
        status: 'counteroffer',
        message: `Ronda 1: Don Beto ofrece $${(agreedTotal + 150).toLocaleString('es-MX')} MXN por ${totalLiters.toLocaleString('es-MX')} L. El agente contraoferta respetando tu tope de $${order.max_budget.toLocaleString('es-MX')}.`,
        timestamp: nowStamp(),
      },
      {
        id: `log-2-${Date.now()}`,
        round: 2,
        provider_name: 'Pipas del Valle',
        price_mxn: agreedTotal,
        status: 'accepted',
        message: `Ronda 2: Pipas del Valle acepta entregar ${totalLiters.toLocaleString('es-MX')} L (${order.schedule}) por $${agreedTotal.toLocaleString('es-MX')} MXN totales (incluye traslado y paradas).`,
        timestamp: nowStamp(),
      },
    ]

    const updated = recalculateOrder({
      ...order,
      status: 'offer_ready',
      negotiation_log: log,
      offer: {
        version: nextVersion,
        provider: {
          id: 'prov-pipas-del-valle',
          name: 'Pipas del Valle',
          owner_name: 'Don Carlos Méndez',
        },
        total_mxn: agreedTotal,
        water_mxn: Math.max(agreedTotal - 150, 100),
        delivery_fee_mxn: 150,
        liters_total: totalLiters,
        schedule: order.schedule,
        provider_accepted: false,
        created_at: new Date().toISOString(),
      },
      members: order.members.map((m) => ({
        ...m,
        accepted: false,
        accepted_version: null,
        payment_status: 'pending',
        idempotency_key: null,
        tx_hash: null,
      })),
    })

    db[id] = updated
    writeMockDb(db)
    return updated as T
  }

  // POST /api/orders/:id/accept (S04 / V04 + manejo 409)
  const acceptMatch = path.match(/^\/api\/orders\/([^/]+)\/accept$/)
  if (method === 'POST' && acceptMatch) {
    const id = acceptMatch[1]
    const order = db[id]
    if (!order || !order.offer) throw new ApiError(404, 'Oferta no encontrada.')
    const version = Number(body.version)
    if (version !== order.offer.version) {
      throw new ApiError(409, 'La oferta cambió. Recarga para revisar la versión vigente.')
    }
    const member = findCurrentMember(order, user)
    if (!member) throw new ApiError(403, 'No perteneces a este grupo.')

    const updated = recalculateOrder({
      ...order,
      members: order.members.map((m) =>
        m.id === member.id
          ? { ...m, accepted: true, accepted_version: order.offer!.version }
          : m,
      ),
    })
    db[id] = updated
    writeMockDb(db)
    return updated as T
  }

  // CoDi (mock): GET/POST /api/orders/:id/codi/charge. El "banco" paga solo a los ~12 s.
  const codiMatch = path.match(/^\/api\/orders\/([^/]+)\/codi\/charge$/)
  if (codiMatch && (method === 'GET' || method === 'POST')) {
    const id = codiMatch[1]
    const order = db[id]
    if (!order || !order.offer) throw new ApiError(404, 'Pedido no encontrado.')
    const member = findCurrentMember(order, user)
    if (!member) throw new ApiError(403, 'No perteneces a este grupo.')
    const key = `aguaflow_mock_codi_${id}_${member.id}`
    let stored: MockCharge | null = null
    try {
      stored = JSON.parse(localStorage.getItem(key) ?? 'null') as MockCharge | null
    } catch {
      stored = null
    }
    const now = Date.now()
    if (stored && stored.status === 'pending' && now >= stored.expires_ms) stored.status = 'expired'
    if (method === 'POST') {
      if (member.payment_status === 'confirmed') {
        return { charge: stored ? toCharge(stored) : null, order } as T
      }
      if (!stored || stored.status === 'expired') {
        stored = {
          id: now,
          qr_id: `mock-qr-${now}`,
          amount: member.amount_mxn,
          concept: `Agua en tu Casa · pedido ${id}`,
          expires_ms: now + 5 * 60 * 1000,
          pay_at_ms: now + 12 * 1000,
          status: 'pending',
        }
      }
    }
    if (stored && stored.status === 'pending' && now >= stored.pay_at_ms) {
      stored.status = 'paid'
      const paid = recalculateOrder({
        ...order,
        members: order.members.map((m) =>
          m.id === member.id ? { ...m, payment_status: 'confirmed', tx_hash: `codi_mock_${stored!.id}` } : m,
        ),
      })
      db[id] = paid
      writeMockDb(db)
      localStorage.setItem(key, JSON.stringify(stored))
      return { charge: toCharge(stored), order: paid } as T
    }
    if (stored) localStorage.setItem(key, JSON.stringify(stored))
    return { charge: stored ? toCharge(stored) : null, order } as T
  }

  // Cuenta CLABE del proveedor (mock)
  if (path === '/api/provider/bank-account') {
    const key = 'aguaflow_mock_bank'
    if (method === 'POST') {
      const clabe = String(body.clabe ?? '')
      const bank: BankAccount = {
        id: 1,
        codi_status: 'PROCESSING',
        clabe_last4: clabe.slice(-4),
        alias: String(body.alias ?? ''),
        name: String(body.name ?? ''),
        entity: body.entity === 'PERSON' ? 'PERSON' : 'BUSINESS',
        error_message: null,
      }
      localStorage.setItem(key, JSON.stringify({ bank, at: Date.now() }))
      return { bank_account: bank } as T
    }
    if (method === 'GET') {
      try {
        const st = JSON.parse(localStorage.getItem(key) ?? 'null') as { bank: BankAccount; at: number } | null
        if (st && st.bank.codi_status === 'PROCESSING' && Date.now() - st.at > 15000) {
          st.bank.codi_status = 'ACTIVE'
          localStorage.setItem(key, JSON.stringify(st))
        }
        return { bank_account: st?.bank ?? null } as T
      } catch {
        return { bank_account: null } as T
      }
    }
  }

  // POST /api/orders/:id/pay (S05 / V05 / V12 idempotente)
  const payMatch = path.match(/^\/api\/orders\/([^/]+)\/pay$/)
  if (method === 'POST' && payMatch) {
    const id = payMatch[1]
    const order = db[id]
    if (!order || !order.offer) throw new ApiError(404, 'Pedido no encontrado.')
    const member = findCurrentMember(order, user)
    if (!member) throw new ApiError(403, 'No perteneces a este grupo.')

    const idempotencyKey = String(body.idempotency_key ?? '')
    const txHash = `sim_${idempotencyKey.replace(/-/g, '').slice(0, 16)}`

    // Idempotencia: si ya pagó con la misma llave o ya está confirmado, regresar sin duplicar
    if (member.payment_status === 'confirmed') {
      return order as T
    }

    // Simular pequeña latencia de confirmación
    await new Promise((r) => setTimeout(r, 500))

    const updated = recalculateOrder({
      ...order,
      members: order.members.map((m) =>
        m.id === member.id
          ? {
              ...m,
              payment_status: 'confirmed',
              idempotency_key: idempotencyKey || m.idempotency_key,
              tx_hash: txHash,
            }
          : m,
      ),
    })
    db[id] = updated
    writeMockDb(db)
    return updated as T
  }

  // POST /api/orders/:id/confirm (S06 / V06 / S13 / S14)
  const confirmMatch = path.match(/^\/api\/orders\/([^/]+)\/confirm$/)
  if (method === 'POST' && confirmMatch) {
    const id = confirmMatch[1]
    const order = db[id]
    if (!order) throw new ApiError(404, 'Pedido no encontrado.')
    const member = findCurrentMember(order, user)
    if (!member) throw new ApiError(403, 'No perteneces a este grupo.')

    const ok = Boolean(body.ok)
    const litersReceived = Number(body.liters_received ?? member.liters)
    const note = body.note ? String(body.note) : null

    const nextMembers = order.members.map((m) =>
      m.id === member.id
        ? {
            ...m,
            buyer_confirmed: ok,
            buyer_received_liters: litersReceived,
            buyer_issue_note: ok ? null : note || 'Faltante o discrepancia reportada.',
          }
        : m,
    )

    const anyIssue = nextMembers.some((m) => m.buyer_confirmed === false)
    const allDone = nextMembers.every((m) => m.buyer_confirmed === true)

    const updated = recalculateOrder({
      ...order,
      status: anyIssue ? 'disputed' : allDone ? 'completed' : 'delivering',
      members: nextMembers,
    })
    db[id] = updated
    writeMockDb(db)
    return updated as T
  }

  // GET /api/orders/:id/settlement (S07 / V07)
  const settleMatch = path.match(/^\/api\/orders\/([^/]+)\/settlement$/)
  if (method === 'GET' && settleMatch) {
    const id = settleMatch[1]
    const order = db[id]
    if (!order) throw new ApiError(404, 'Pedido no encontrado.')
    const member = findCurrentMember(order, user) ?? order.members[0]
    if (!member) throw new ApiError(404, 'Hogar no encontrado.')

    const paid = member.payment_status === 'confirmed' ? member.amount_mxn : 0
    let released = 0
    let held = 0
    let refunded = 0
    let statusLabel = 'Pendiente de aporte'

    if (member.payment_status === 'refunded') {
      refunded = member.amount_mxn
      statusLabel = 'Devuelto'
    } else if (paid > 0) {
      if (member.buyer_confirmed === true) {
        released = paid
        statusLabel = 'Liquidado y liberado al proveedor'
      } else if (member.buyer_confirmed === false) {
        const missingRatio = Math.max(
          0,
          Math.min(1, (member.liters - (member.buyer_received_liters ?? 0)) / member.liters),
        )
        held = missingRatio > 0 ? Math.round(paid * missingRatio) : Math.round(paid * 0.5)
        released = paid - held
        statusLabel = 'Retenido parcialmente por reclamo abierto'
      } else {
        held = paid
        statusLabel = 'En resguardo (esperando entrega y confirmación)'
      }
    }

    const settlement: Settlement = {
      order_id: order.id,
      member_id: member.id,
      member_name: member.name,
      paid,
      released,
      held,
      refunded,
      status_label: statusLabel,
    }
    return settlement as T
  }

  throw new ApiError(404, `Ruta mock no implementada: ${method} ${path}`)
}
