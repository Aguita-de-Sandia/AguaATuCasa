import type {
  AddressResult,
  BankAccount,
  BankAccountInput,
  BidsResponse,
  CodiChargeResponse,
  Order,
  ReportCategory,
  ReportResponse,
  ReverseAddress,
  Weather,
} from '../types'
import type { useApi } from './client'

type Request = ReturnType<typeof useApi>['request']

/** Cobro CoDi (QR) de mi parte del pedido. POST crea o reutiliza el QR. */
export function createCodiCharge(request: Request, orderId: string) {
  return request<CodiChargeResponse>(`/api/orders/${orderId}/codi/charge`, { method: 'POST' })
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

/** Dirección del punto (geocodificación inversa). 404 si no hay resultado. */
export function reverseGeocode(request: Request, lat: number, lng: number) {
  return request<ReverseAddress>(`/api/geocode/reverse?lat=${lat.toFixed(6)}&lng=${lng.toFixed(6)}`)
}

/** Sugerencias de direcciones mexicanas al escribir; lat/lng (centro del mapa) las acercan. */
export function searchAddresses(request: Request, q: string, bias?: { lat: number; lng: number }) {
  const params = new URLSearchParams({ q })
  if (bias) {
    params.set('lat', bias.lat.toFixed(4))
    params.set('lng', bias.lng.toFixed(4))
  }
  return request<AddressResult[]>(`/api/geocode/search?${params.toString()}`)
}

/** Crea un pedido con oferta propia (mode = 'bid'). */
export function createBidOrder(
  request: Request,
  input: { liters: number; lat: number; lng: number; address: string; offer_total: number; scheduled_at?: string },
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
