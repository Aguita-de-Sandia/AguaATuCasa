import type { LatLngTuple } from '../types'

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

/** ~metros → grados para los botones de ajuste fino del pin. */
export function nudge(pos: LatLngTuple, northM: number, eastM: number): LatLngTuple {
  const dLat = northM / 111_320
  const dLng = eastM / (111_320 * Math.cos((pos[0] * Math.PI) / 180))
  return [pos[0] + dLat, pos[1] + dLng]
}
