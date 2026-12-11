/** Punto de entrega que el cliente confirmó de forma explícita. */
export interface ConfirmedLocation {
  lat: number
  lng: number
  /** Texto que se guarda con el pedido (calle y referencias, máx. 200). */
  address: string
  street: string
  refs: string
}

export const MAX_STREET = 110
export const MAX_REFS = 80

/** "Calle Cedro 12 · Ref: portón verde" (el backend recorta a 200 caracteres). */
export function composeAddress(street: string, refs: string): string {
  const s = street.trim().slice(0, MAX_STREET)
  const r = refs.trim().slice(0, MAX_REFS)
  return r ? `${s} · Ref: ${r}` : s
}

/** Mínimo para poder confirmar: una calle o referencia legible. */
export function isAddressValid(street: string): boolean {
  return street.trim().length >= 4
}

/** Caja de México (suroeste, noreste): el mapa y los pines no salen de aquí. */
export const MEXICO_BOUNDS: [[number, number], [number, number]] = [
  [14.3, -118.6],
  [32.8, -86.5],
]
export const OUTSIDE_MEXICO_MSG = 'Por ahora solo entregamos en México.'

export function isInMexico(lat: number, lng: number): boolean {
  const [[s, w], [n, e]] = MEXICO_BOUNDS
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= s && lat <= n && lng >= w && lng <= e
}
