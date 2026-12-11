import { createContext, useContext } from 'react'
import type { MeResponse, Side, UserProfile } from '../types'

export const CLERK_PUBLISHABLE_KEY =
  (import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as string | undefined)?.trim() || ''

export interface AuthContextValue {
  isLoaded: boolean
  isSignedIn: boolean
  user: UserProfile | null
  hasCompletedOnboarding: boolean
  getToken: () => Promise<string | null>
  /** Lado de la cuenta (fijo desde el onboarding) o null si aún no lo elige. */
  side: Side | null
  /** Datos de GET /api/me (penalizaciones, bloqueo). */
  me: MeResponse | null
  /** Error al cargar /api/me (no se debe confundir con "sin onboarding"). */
  meError: string | null
  refreshMe: () => Promise<void>
  /** Elige el lado UNA vez (POST /api/me/role). Lanza ApiError (409 role_locked). */
  chooseSide: (side: Side) => Promise<void>
  /** Cierra sesión y abre el registro de pipero (otra cuenta, otro correo). */
  signUpAsPipero: () => Promise<void>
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

const INTENT_KEY = 'aguaflow_intent'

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

const NEXT_KEY = 'aguaflow_next'

/** Guarda a dónde regresar tras iniciar sesión / elegir rol (solo rutas internas). */
export function rememberNext(path: string): void {
  if (path.startsWith('/') && !path.startsWith('/login') && !path.startsWith('/onboarding')) {
    sessionStorage.setItem(NEXT_KEY, path)
  }
}

/** Devuelve y borra la ruta pendiente, si la hay. */
// Se recuerda un momento lo ya tomado: React puede renderizar dos veces (StrictMode).
let lastTaken: string | null = null

export function takeNext(): string | null {
  const v = sessionStorage.getItem(NEXT_KEY)
  if (v) {
    sessionStorage.removeItem(NEXT_KEY)
    lastTaken = v
    setTimeout(() => {
      lastTaken = null
    }, 2000)
    return v
  }
  return lastTaken
}

/** Lee la ruta pendiente sin consumirla. */
export function peekNext(): string | null {
  return sessionStorage.getItem(NEXT_KEY)
}
