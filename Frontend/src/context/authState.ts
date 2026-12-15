import { createContext, useContext } from 'react'
import type { MeResponse, Side, UserProfile } from '../types'

export const CLERK_PUBLISHABLE_KEY =
  (import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as string | undefined)?.trim() || ''

export interface AuthContextValue {
  isLoaded: boolean
  isSignedIn: boolean
  user: UserProfile | null
  hasCompletedOnboarding: boolean
  getToken: (opts?: { skipCache?: boolean }) => Promise<string | null>
  /** Modo activo de esta pestaña, o null si aún no elige (o tiene dos perfiles y no escoge). */
  side: Side | null
  /** Perfiles registrados de la cuenta: [], ['cliente'], ['proveedor'] o los dos. */
  sides: Side[]
  /** Datos de GET /api/me (penalizaciones, bloqueo). */
  me: MeResponse | null
  /** Error al cargar /api/me (no se debe confundir con "sin onboarding"). */
  meError: string | null
  refreshMe: () => Promise<void>
  /**
   * Entra en un modo en esta pestaña. Si la cuenta aún no tiene ese perfil lo
   * registra (POST /api/me/role, con add_side si ya tenía el otro).
   */
  chooseSide: (side: Side) => Promise<void>
  signOut: () => Promise<void>
}

export const AuthContext = createContext<AuthContextValue | null>(null)

export function useAppAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) {
    throw new Error('useAppAuth debe usarse dentro de AppAuthProvider')
  }
  return ctx
}

/** Pantalla inicial según el lado de la cuenta. */
export function getHomePathForSide(side: Side): string {
  return side === 'proveedor' ? '/proveedor' : '/pedir'
}

const INTENT_KEY = 'aguaencasa_intent'

/** Intención elegida en el login (antes de Clerk); el onboarding la preselecciona. */
export function getIntent(): Side | null {
  try {
    const v = localStorage.getItem(INTENT_KEY)
    return v === 'cliente' || v === 'proveedor' ? v : null
  } catch {
    return null
  }
}

export function setIntent(side: Side): void {
  try {
    localStorage.setItem(INTENT_KEY, side)
  } catch {
    // ignore
  }
}

const NEXT_KEY = 'aguaencasa_next'

/** Rutas que no sirven como destino: "/" solo redirige y volver a ella deja la pantalla en blanco. */
function isUsefulNext(path: string | null): path is string {
  if (!path || !path.startsWith('/')) return false
  const p = path.split('?')[0]
  return p !== '/' && !p.startsWith('/login') && !p.startsWith('/onboarding')
}

/** Guarda a dónde regresar tras iniciar sesión / elegir rol (solo rutas internas). */
export function rememberNext(path: string): void {
  if (isUsefulNext(path)) {
    sessionStorage.setItem(NEXT_KEY, path)
  }
}

/** Devuelve y borra la ruta pendiente, si la hay. */
// Se recuerda un momento lo ya tomado: React puede renderizar dos veces (StrictMode).
let lastTaken: string | null = null

export function takeNext(): string | null {
  const v = sessionStorage.getItem(NEXT_KEY)
  if (v) sessionStorage.removeItem(NEXT_KEY)
  if (isUsefulNext(v)) {
    lastTaken = v
    setTimeout(() => {
      lastTaken = null
    }, 2000)
    return v
  }
  return isUsefulNext(lastTaken) ? lastTaken : null
}

/** Lee la ruta pendiente sin consumirla. */
export function peekNext(): string | null {
  return sessionStorage.getItem(NEXT_KEY)
}
