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


export const SESSION_EXPIRED_CODE = 'session_expired'
export const SESSION_EXPIRED_MESSAGE = 'Tu sesión se pausó. Vuelve a intentarlo.'

/** ¿El error es de sesión/token vencido (ya traducido a texto amable)? */
export function isSessionExpired(err: unknown): boolean {
  return err instanceof ApiError && err.code === SESSION_EXPIRED_CODE
}

/** ¿Es un error transitorio (red, sesión pausada, 5xx)? Con datos ya cargados no debe reemplazar la página. */
export function isTransientError(err: unknown): boolean {
  if (!(err instanceof ApiError)) return true
  return err.status === 0 || err.status === 401 || err.status === 408 || err.status === 429 || err.status >= 500
}
