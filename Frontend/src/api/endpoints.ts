import type {
  AddressResult,
  BankAccount,
  BankAccountInput,
  BidsResponse,
  CodiChargeResponse,
  Order,
  PaymentsConfig,
  ReportCategory,
  ReportResponse,
  ReverseAddress,
  Weather,
  WaterType,
} from '../types'
import { clientReverse, clientSearch } from '../lib/geocodeFallback'
import { ApiError } from './errors'
import type { useApi } from './client'

type Request = ReturnType<typeof useApi>['request']

/** Cobro CoDi (QR) de mi parte del pedido. POST crea o reutiliza el QR. */
export function createCodiCharge(request: Request, orderId: string) {
  return request<CodiChargeResponse>(`/api/orders/${orderId}/codi/charge`, { method: 'POST' })
}

/** Cobro CoDi por notificación al celular (push). Teléfono de 10 dígitos. */
export function createCodiPush(request: Request, orderId: string, phone: string) {
  return request<CodiChargeResponse>(`/api/orders/${orderId}/codi/push`, { method: 'POST', body: { phone } })
}

/** ¿El pago está en modo demo? Tope de cobro y a quién llega. */
export function getPaymentsConfig(request: Request) {
  return request<PaymentsConfig>('/api/config/payments')
}

/** Estado del cobro CoDi (el backend también concilia con pey). */
export function getCodiCharge(request: Request, orderId: string) {
  return request<CodiChargeResponse>(`/api/orders/${orderId}/codi/charge`)
}

export function getBankAccount(request: Request) {
  return request<{ bank_account: BankAccount | null }>('/api/provider/bank-account')
}

export function saveBankAccount(request: Request, input: BankAccountInput) {
  return request<{ bank_account: BankAccount }>('/api/provider/bank-account', {
    method: 'POST',
    body: input,
  })
}

/** Clima del punto (ajuste de precio que se le muestra al cliente). */
export function getWeather(request: Request, lat: number, lng: number) {
  return request<Weather>(`/api/weather?lat=${lat.toFixed(4)}&lng=${lng.toFixed(4)}`)
}

/**
 * Dirección del punto (geocodificación inversa). Si el backend falla o no encuentra nada
 * (p. ej. el servidor está bloqueado por Nominatim) se consulta Nominatim desde el navegador.
 * Lanza ApiError 404 si tampoco hay resultado.
 */
export async function reverseGeocode(request: Request, lat: number, lng: number): Promise<ReverseAddress> {
  try {
    return await request<ReverseAddress>(`/api/geocode/reverse?lat=${lat.toFixed(6)}&lng=${lng.toFixed(6)}`)
  } catch (err) {
    console.warn('[geocode] reverse falló en el backend, usando Nominatim directo:', err instanceof Error ? err.message : err)
  }
  try {
    const found = await clientReverse(lat, lng)
    if (found) return found
  } catch (err) {
    console.warn('[geocode] reverse falló también en Nominatim directo:', err)
  }
  throw new ApiError(404, 'No encontramos una dirección para ese punto')
}

/**
 * Sugerencias de direcciones mexicanas; lat/lng (centro del mapa) las acercan.
 * Con `deep` (búsqueda con Enter) también se intenta desde el navegador si el backend no da nada.
 */
export async function searchAddresses(
  request: Request,
  q: string,
  bias?: { lat: number; lng: number },
  opts: { deep?: boolean } = {},
): Promise<AddressResult[]> {
  const params = new URLSearchParams({ q })
  if (bias) {
    params.set('lat', bias.lat.toFixed(4))
    params.set('lng', bias.lng.toFixed(4))
  }
  let items: AddressResult[] | null = null
  try {
    items = await request<AddressResult[]>(`/api/geocode/search?${params.toString()}`)
  } catch (err) {
    console.warn('[geocode] search falló en el backend, usando Photon directo:', err instanceof Error ? err.message : err)
  }
  if (items && (items.length > 0 || !opts.deep)) return items
  return clientSearch(q, bias)
}

/** Crea un pedido con oferta propia (mode = 'bid'). */
export function createBidOrder(
  request: Request,
  input: {
    liters: number
    lat: number
    lng: number
    address: string
    offer_total: number
    funding_hours?: number
    water_type?: WaterType
    /** Oferta dirigida a una sola pipa. */
    provider_id?: number
    /** Entrega agendada (ISO), p. ej. cuando abre una pipa fuera de horario. */
    scheduled_at?: string
  },
) {
  return request<Order>('/api/orders/bid', { method: 'POST', body: input })
}

/** Solo el organizador: sube (o ajusta) su oferta; las pipas vuelven a responder. */
export function raiseOffer(request: Request, orderId: string, offerTotal: number) {
  return request<Order>(`/api/orders/${orderId}/offer`, {
    method: 'POST',
    body: { offer_total: offerTotal },
  })
}

export function getBids(request: Request, orderId: string) {
  return request<BidsResponse>(`/api/orders/${orderId}/bids`)
}

/** Solo el organizador: elige la puja y el pedido pasa a oferta lista. */
export function chooseBid(request: Request, orderId: string, bidId: number) {
  return request<Order>(`/api/orders/${orderId}/bids/${bidId}/choose`, { method: 'POST' })
}

/** Solo el organizador: descarta una contraoferta; ya no se puede elegir. */
export function rejectBid(request: Request, orderId: string, bidId: number) {
  return request<unknown>(`/api/orders/${orderId}/bids/${bidId}/reject`, { method: 'POST' })
}

/** Solo el organizador: convierte una oferta dirigida a una pipa en oferta a todas las cercanas. */
export function openOfferToAll(request: Request, orderId: string) {
  return request<unknown>(`/api/orders/${orderId}/open-to-all`, { method: 'POST' })
}

/** Cambia MIS litros (solo si el pedido es editable y no he pagado). */
export function updateMyLiters(request: Request, orderId: string, liters: number) {
  return request<Order>(`/api/orders/${orderId}/members/me`, { method: 'PATCH', body: { liters } })
}

export function reportOrder(
  request: Request,
  orderId: string,
  input: { category: ReportCategory; description?: string },
) {
  return request<ReportResponse>(`/api/orders/${orderId}/report`, { method: 'POST', body: input })
}

/** Solo el organizador: reutiliza el pedido rechazado (o sin respuesta) y lo abre a las demás pipas. Responde la solicitud nueva. */
export function searchAnotherPipa(request: Request, orderId: string) {
  return request<Order>(`/api/orders/${orderId}/search-another`, { method: 'POST' })
}

/** Solo el organizador, una vez: 24 h más para juntar el pago. */
export function extendFunding(request: Request, orderId: string) {
  return request<Order>(`/api/orders/${orderId}/funding/extend`, { method: 'POST' })
}

const FUNDING_ERRORS: Record<string, string> = {
  not_organizer: 'Solo quien organiza el pedido puede hacer esto.',
  provider_not_accepted: 'La pipa todavía no acepta tu pedido. Te avisamos en cuanto responda.',
  schedule_locked: 'La entrega se elige al pedir la pipa y ya no se puede cambiar.',
  already_retried: 'Ya buscaste otra pipa con este pedido: revisa tus pedidos.',
  cannot_search_another: 'Solo se puede buscar otra pipa cuando la pipa rechazó el pedido o aún no responde.',
  schedule_passed: 'La hora que habías elegido ya pasó. Pide de nuevo y elige otra hora.',
  already_extended: 'El plazo ya se extendió una vez; no se puede extender de nuevo.',
  order_not_pending_funding: 'Este pedido ya no está esperando pagos.',
  invalid_funding_hours: 'Elige un plazo de 6, 12, 24 o 48 horas.',
  funding_expired: 'El plazo para juntar el pago ya venció.',
}

/** Mensaje en español para los errores del plazo de pago y del horario. */
export function fundingErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError && err.code && FUNDING_ERRORS[err.code]) return FUNDING_ERRORS[err.code]
  return err instanceof Error && err.message ? err.message : fallback
}
