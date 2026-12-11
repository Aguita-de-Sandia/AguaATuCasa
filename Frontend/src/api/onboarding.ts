import type { useApi } from './client'
import type { Advice, TariffDraft } from './provider'
import type { BankAccount } from '../types'

type Request = ReturnType<typeof useApi>['request']

export type OnboardingStepKey = 'persona' | 'pipa' | 'tarifa' | 'cobros' | 'reglas'
export type WorkMode = 'independiente' | 'empresa' | 'cooperativa'
export type CompanyRole = 'dueno' | 'chofer' | 'encargado'
/** `no_potable` es un alias heredado: el backend lo sigue aceptando y lo trata como `tratada`. */
export type WaterType = 'potable' | 'tratada'
export type TariffGoal = 'competitivo' | 'equilibrado' | 'margen'

export interface PersonaAnswers {
  owner_full_name: string
  phone: string
  work_mode: WorkMode
  company_name: string
  company_role: CompanyRole
  fleet_size: number | null
  years_active: number | null
}

export interface PipaAnswers {
  name: string
  capacity_l: number | null
  plate: string
  water_type: WaterType | null
  zones: string[]
  /** 0 = lunes … 6 = domingo */
  work_days: number[]
  work_hours: { from: string; to: string }
}

export interface OnboardingState {
  completed: boolean
  completed_at: string | null
  current_step: OnboardingStepKey | null
  steps: { key: OnboardingStepKey; title: string; done: boolean }[]
  answers: {
    persona: PersonaAnswers
    pipa: PipaAnswers
    tarifa: TariffDraft & { confirmed: boolean }
    cobros: { bank_account: BankAccount | null }
    reglas: { accepted_at: string | null }
  }
  catalog: { zones: { cdmx: string[]; edomex: string[] } }
}

export interface TariffRecommendation {
  tariff: TariffDraft
  goal: TariffGoal
  reasons: string[]
  advice: Advice
  explanation: string
  your_price: { price_per_1000: number; verdict: string; diff_pct: number; summary: string } | null
}

export interface Simulation {
  liters: number
  distance_km: number
  total: number
  breakdown: { water: number; distance: number; fixed_fee: number }
  min_applied: boolean
  iva: number
  isr_estimate: number
  commission: number
  commission_iva: number
  net: number
  net_in_promo: number
  isr_rate: number
  promo_days: number
  monthly_cap: number
  note: string
}

export const getOnboarding = (request: Request) => request<OnboardingState>('/api/provider/onboarding')

export const saveOnboardingStep = (request: Request, step: OnboardingStepKey, body: Record<string, unknown>) =>
  request<OnboardingState>(`/api/provider/onboarding/${step}`, { method: 'PUT', body })

export const finishOnboarding = (request: Request) =>
  request<OnboardingState>('/api/provider/onboarding/finish', { method: 'POST' })

export const recommendTariff = (request: Request, goal: TariffGoal, currentPrice?: number) =>
  request<TariffRecommendation>('/api/provider/onboarding/tariff-recommendation', {
    method: 'POST',
    body: { goal, ...(currentPrice ? { current_price: currentPrice } : {}) },
  })

export const simulateTariff = (request: Request, body: Record<string, unknown>) =>
  request<Simulation>('/api/provider/tariff/simulate', { method: 'POST', body })
