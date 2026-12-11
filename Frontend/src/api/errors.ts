import type { UserProfile } from '../types'

export class ApiError extends Error {
  status: number
  detail: string
  /** Código del backend (p. ej. `offer_too_low`) y sus detalles, si los hay. */
  code?: string
  details?: Record<string, unknown>

  constructor(status: number, detail: string, code?: string, details?: Record<string, unknown>) {
    super(detail)
    this.name = 'ApiError'
    this.status = status
    this.detail = detail
    this.code = code
    this.details = details
  }
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  body?: unknown
  token?: string | null
  user?: UserProfile | null
}

