import type { useApi } from './client'
import type { CancelPolicy, CancelQuote, OpenRequest, ProviderOrderItem } from '../types'

type Request = ReturnType<typeof useApi>['request']

export type Tier = 'oro' | 'plata' | 'bronce' | 'nuevo' | 'observacion'

export interface Weather {
  factor: number
  pct: number
  label: string
  reasons: string[]
  temp_max: number | null
  rain_mm: number | null
  rain_prob: number | null
  source: 'open-meteo' | 'none'
}

export interface TariffDraft {
  price_per_1000: number
  price_per_km: number
  fixed_fee: number
  min_total: number
  weather_auto: boolean
}

export interface Tariff extends TariffDraft {
  capacity_l?: number
  zone?: string | null
}

export type Verdict = 'muy_bajo' | 'bajo' | 'competitivo' | 'alto' | 'muy_alto'

export interface Advice {
  verdict: Verdict
  diff_pct: number
  market: {
    median_1000: number | null
    median_km: number | null
    scope: 'zona' | 'global' | null
    providers: number
  }
  weather: Weather
  reputation: {
    tier: Tier
    rating_avg: number | null
    rating_count: number
    penalized: boolean
    penalty_until: string | null
  }
  items: { level: 'ok' | 'info' | 'warn'; text: string }[]
  example: {
    liters: number
    distance_km: number
    total: number
    iva: number
    isr_estimate: number
    commission: number
    commission_iva: number
    net: number
  }
  summary: string
}

export interface TariffResponse {
  tariff: Tariff
  advice: Advice
}

export interface Reputation {
  tier: Tier
  rating_avg: number | null
  rating_count: number
  is_new: boolean
  penalized: boolean
  penalty_until: string | null
  penalty_reason: string | null
  strikes: number
  recent: { stars: number; comment: string | null; created_at: string }[]
  reports: { pendiente: number; verificado: number; descartado: number }
  advice: string[]
}

export type EarningsPeriod = 'week' | 'month'

export interface Earnings {
  period: EarningsPeriod
  from: string
  to: string
  orders: number
  gross: number
  iva: number
  subtotal: number
  commission_rate: number
  commission: number
  commission_iva: number
  isr_rate: number
  isr_estimate: number
  net_estimate: number
  /** Amonestaciones del corte (API v3); ya restadas del neto. */
  penalties?: number
  note: string
}

export interface MyBid {
  total: number
  kind: 'accept' | 'counter'
  status: 'open' | 'chosen' | 'rejected'
}

/** Solicitud abierta con los campos de oferta propia del cliente (API v2). */
export type ProviderOpenRequest = OpenRequest & {
  mode?: 'negotiated' | 'direct' | 'bid' | string
  client_offer?: number | null
  my_bid?: MyBid | null
}

export const getTariff = (request: Request) => request<TariffResponse>('/api/provider/tariff')

export const saveTariff = (request: Request, draft: TariffDraft) =>
  request<TariffResponse>('/api/provider/tariff', { method: 'PUT', body: draft })

export const getTariffAdvice = (request: Request, draft: TariffDraft) =>
  request<Advice>('/api/provider/tariff/advice', { method: 'POST', body: draft })

export const getReputation = (request: Request) => request<Reputation>('/api/provider/reputation')

export const getEarnings = (request: Request, period: EarningsPeriod) =>
  request<Earnings>(`/api/provider/earnings?period=${period}`)

/** Puja en una solicitud con mode == 'bid'. Sin total = acepta el precio del cliente. */
export const sendBid = (request: Request, id: number, total?: number) =>
  request<{ ok: boolean; bid: MyBid }>(`/api/provider/requests/${id}/offer`, {
    method: 'POST',
    body: total === undefined ? {} : { total },
  })

// ---------------------------------------------------------------- API v5: liquidación semanal

export type SettlementStatus = 'pendiente' | 'reportada' | 'pagada' | 'condonada'

export interface Settlement {
  id: number
  period_start: string
  period_end: string
  commission: number
  commission_iva: number
  penalties: number
  total: number
  status: SettlementStatus
  due_at: string
  overdue: boolean
  days_left: number | null
  reported_at: string | null
  reference: string | null
  paid_at: string | null
}

export interface SettlementsResponse {
  settlements: Settlement[]
  payment: { clabe: string | null; support_email: string; instructions: string }
  suspended: boolean
  suspension: { overdue_total: number; since: string; message: string } | null
  pending_total: number
  overdue_total: number
  next_due_at: string | null
}

export const getSettlements = (request: Request) => request<SettlementsResponse>('/api/provider/settlements')

export const reportSettlement = (request: Request, id: number, reference: string) =>
  request<Settlement>(`/api/provider/settlements/${id}/report`, { method: 'POST', body: { reference } })

export const mxn = (n: number) =>
  `$${n.toLocaleString('es-MX', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`

export const fechaCorta = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'long' })
    : ''

// ---------------------------------------------------------------- API v3

export type ContractPhase = 'sin_contrato' | 'firmado' | 'en_camino' | 'entregado' | 'cancelado'

export type { CancelQuote }

export interface Contract {
  folio: string
  version: number
  total: number
  liters_total: number
  scheduled_at?: string | null
  time_window?: string | null
  address?: string | null
  provider?: { id: number; name: string; driver?: string | null; plate?: string | null }
  members?: { household_id: number; name: string | null; liters: number; share: number | null }[]
  signed_at?: string | null
}

export interface ContractInfo {
  contract: Contract | null
  signed: boolean
  phase: ContractPhase
  terms: string[]
  policy?: CancelPolicy
  cancel_quote: { client: CancelQuote; provider: CancelQuote }
}

export interface Cancellation {
  id: number
  by: 'client' | 'provider'
  phase: string
  penalty: number
  refund_total: number
  reason: string | null
  penalty_status?: 'pendiente' | 'aplicada' | 'condonada'
  collected_via?: 'refund_deduction' | 'weekly_settlement' | 'none'
  created_at: string
}

/** Reembolso que la pipa le debe a un hogar tras cancelar. */
export interface RefundDue {
  member_id: string | number
  name?: string | null
  refund_due: number
  refund_status: 'pendiente' | 'hecho'
}

/** Pedido del pipero. Los campos de contrato llegan si el backend los incluye (API v3 §2.4). */
export type ProviderOrderRow = ProviderOrderItem & {
  contract_signed?: boolean
  contract_folio?: string | null
  cancellation?: Cancellation | null
  refunds?: RefundDue[]
  members?: { id?: number | string; name?: string | null; refund_due?: number | null; refund_status?: 'pendiente' | 'hecho' | null }[]
}

/** Reembolsos pendientes u hechos de un pedido, vengan como `refunds` o dentro de `members`. */
export function refundsOf(row: ProviderOrderRow): RefundDue[] {
  if (Array.isArray(row.refunds)) return row.refunds
  if (!Array.isArray(row.members)) return []
  return row.members
    .filter((m) => m.refund_due && m.refund_status && m.id !== undefined)
    .map((m) => ({
      member_id: m.id as string | number,
      name: m.name ?? null,
      refund_due: Number(m.refund_due),
      refund_status: m.refund_status as 'pendiente' | 'hecho',
    }))
}

export const getContract = (request: Request, orderId: string) =>
  request<ContractInfo>(`/api/orders/${orderId}/contract`)

/** Acepta la versión del pedido y el contrato (obligatorio desde API v3). */
export const acceptOrder = (request: Request, orderId: string, version: number) =>
  request<unknown>(`/api/provider/orders/${orderId}/accept`, {
    method: 'POST',
    body: { version, accept_contract: true },
  })

/** Rechaza un pedido que aún no tiene contrato: queda cancelado por rechazo, sin costo para nadie. */
export const rejectOrder = (request: Request, orderId: string, reason: string) =>
  request<unknown>(`/api/provider/orders/${orderId}/reject`, { method: 'POST', body: { reason } })

export const cancelProviderOrder = (request: Request, orderId: string, reason: string) =>
  request<{ order?: unknown; cancellation: Cancellation }>(`/api/provider/orders/${orderId}/cancel`, {
    method: 'POST',
    body: { reason },
  })

export const markRefundDone = (request: Request, orderId: string, memberId: string | number) =>
  request<unknown>(`/api/provider/orders/${orderId}/refunds/${memberId}/done`, { method: 'POST' })

export interface AgentTurn {
  role: 'user' | 'agent'
  text: string
}

export const chatWithAgent = (request: Request, message: string, history: AgentTurn[]) =>
  request<{ reply: string; suggestions: string[] }>('/api/provider/agent/chat', {
    method: 'POST',
    body: { message, history: history.slice(-10) },
  })
