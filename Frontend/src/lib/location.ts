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
