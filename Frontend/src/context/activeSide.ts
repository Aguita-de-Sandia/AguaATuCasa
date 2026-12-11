import type { Side } from '../types'

/**
 * Modo activo de ESTA pestaña (cliente o pipero). Vive en sessionStorage, así
 * cada pestaña trabaja con un solo lado aunque la cuenta tenga los dos perfiles
 * y nunca se mezclan: el backend recibe el modo en `X-Agua-Side` en cada petición.
 */
const KEY = 'agua_side'

function isSide(v: unknown): v is Side {
  return v === 'cliente' || v === 'proveedor'
}

/** Al abrir una pestaña con `?modo=cliente|proveedor`, ese modo gana y se limpia la URL. */
function consumeModeParam(): void {
  try {
    const url = new URL(window.location.href)
    const modo = url.searchParams.get('modo')
    if (!modo) return
    const side = modo === 'pipero' ? 'proveedor' : modo
    if (isSide(side)) sessionStorage.setItem(KEY, side)
    url.searchParams.delete('modo')
    window.history.replaceState(window.history.state, '', url.toString())
  } catch {
    // ignore
  }
}
consumeModeParam()

export function getActiveSide(): Side | null {
  try {
    const v = sessionStorage.getItem(KEY)
    return isSide(v) ? v : null
  } catch {
    return null
  }
}

export function setActiveSide(side: Side | null): void {
  try {
    if (side) sessionStorage.setItem(KEY, side)
    else sessionStorage.removeItem(KEY)
  } catch {
    // ignore
  }
}

export function homeFor(side: Side): string {
  return side === 'proveedor' ? '/proveedor' : '/pedir'
}

/** Cambia el modo de esta pestaña y recarga desde cero (sin datos del otro modo en memoria). */
export function switchSideHere(side: Side): void {
  setActiveSide(side)
  window.location.replace(`${window.location.origin}/#${homeFor(side)}`)
  window.location.reload()
}

/** Abre el otro modo en una pestaña nueva; esta se queda como está. */
export function openSideInNewTab(side: Side): void {
  window.open(`${window.location.origin}/?modo=${side}#${homeFor(side)}`, '_blank', 'noopener')
}

const UID_KEY = 'agua_side_uid'

/**
 * El modo guardado pertenece a una cuenta: si en esta pestaña entra otra cuenta (o la
 * misma tras cerrar sesión), se olvida y se vuelve a decidir según sus perfiles.
 * Es idempotente, así que se puede llamar al renderizar.
 */
export function bindSideToUser(uid: string | null | undefined): void {
  try {
    if (!uid) {
      sessionStorage.removeItem(UID_KEY)
      return
    }
    if (sessionStorage.getItem(UID_KEY) !== uid) {
      // ?modo= recién abierto (pestaña nueva del mismo usuario) no tiene uid aún: se respeta.
      if (sessionStorage.getItem(UID_KEY)) sessionStorage.removeItem(KEY)
      sessionStorage.setItem(UID_KEY, uid)
    }
  } catch {
    // ignore
  }
}
