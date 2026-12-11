import { createContext, useContext } from 'react'
import type { UserProfile, UserRole } from '../types'

export const CLERK_PUBLISHABLE_KEY =
  (import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as string | undefined)?.trim() || ''

export interface AuthContextValue {
  isLoaded: boolean
  isSignedIn: boolean
  user: UserProfile | null
  hasCompletedOnboarding: boolean
  getToken: () => Promise<string | null>
  selectRole: (role: UserRole) => Promise<void>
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

export function getHomePathForRole(role: UserRole): string {
  switch (role) {
    case 'solicitante':
    case 'vecino':
      return '/pedir'
    case 'proveedor':
      return '/proveedor'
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
