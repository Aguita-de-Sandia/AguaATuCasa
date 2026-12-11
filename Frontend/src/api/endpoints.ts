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
    scheduled_at?: string
    water_type?: WaterType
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
