import { ApiError } from '../api'

/** Evento que avisa al panel que el backend exige terminar el alta (409 onboarding_required). */
export const ONBOARDING_REQUIRED_EVENT = 'provider:onboarding-required'

export type ProviderBlock = 'onboarding_required' | 'provider_suspended'

/** Bloqueos de pipero que llegan como 409 con código propio. */
export function providerBlock(err: unknown): ProviderBlock | null {
  if (err instanceof ApiError && err.status === 409) {
    if (err.code === 'onboarding_required' || err.code === 'provider_suspended') return err.code
  }
  return null
}

/** Si el error es onboarding_required, avisa al panel para que vuelva a pedir el estado del alta. */
export function notifyProviderBlock(err: unknown) {
  if (providerBlock(err) === 'onboarding_required' && typeof window !== 'undefined') {
    window.dispatchEvent(new Event(ONBOARDING_REQUIRED_EVENT))
  }
}

/** Mensaje en español para mostrar al pipero (409 de alta o suspensión, red, validación). */
export function providerErrorMessage(err: unknown, fallback: string): string {
  notifyProviderBlock(err)
  const block = providerBlock(err)
  if (block === 'onboarding_required') return 'Termina tu alta de pipero para recibir y atender pedidos.'
  if (block === 'provider_suspended') {
    return err instanceof ApiError && err.detail
      ? err.detail
      : 'Tu pipa está suspendida por adeudo. Paga y reporta tu liquidación en Cuenta para volver a recibir solicitudes.'
  }
  if (err instanceof ApiError) {
    if (err.status === 0) return 'No hay conexión con el servidor. Intenta de nuevo.'
    if (err.status === 401) return 'Tu sesión expiró. Vuelve a iniciar sesión.'
    if (err.status >= 500) return 'El servicio tuvo un problema. Intenta de nuevo en un momento.'
    return err.detail || fallback
  }
  return err instanceof Error && err.message ? err.message : fallback
}
