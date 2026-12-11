import type { useApi } from './client'
import type { OpenRequest } from '../types'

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
  commission_capped: boolean
  promo_active: boolean
  promo_until: string | null
  isr_rate: number
  isr_estimate: number
  net_estimate: number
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

export const mxn = (n: number) =>
  `$${n.toLocaleString('es-MX', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`

export const fechaCorta = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'long' })
    : ''
