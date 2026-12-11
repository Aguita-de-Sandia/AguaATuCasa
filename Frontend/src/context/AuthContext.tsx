import { esMX } from '@clerk/localizations'
import { ClerkProvider, useAuth, useClerk, useUser } from '@clerk/react'
import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { API_URL_MISSING } from '../api/config'
import { ConfigError } from '../components/ConfigError'
import type { UserProfile, UserRole } from '../types'
import {
  AuthContext,
  CLERK_PUBLISHABLE_KEY,
  type AuthContextValue,
} from './authState'

const ROLE_STORAGE_KEY = 'aguaflow_role_v2'

// Clerk con la marca de Agua en tu Casa y compacto (cabe en pantalla sin scroll).
const CLERK_APPEARANCE = {
  variables: {
    colorPrimary: '#0A7C7A',
    colorForeground: '#0B2545',
    colorMutedForeground: '#46607A',
    colorDanger: '#A3261B',
    colorBackground: '#FFFFFF',
    colorInput: '#EDF2F6',
    colorBorder: '#D5DEE6',
    fontFamily: '"Plus Jakarta Sans", system-ui, sans-serif',
    borderRadius: '0.75rem',
  },
  options: {
    socialButtonsVariant: 'blockButton' as const,
    unsafe_disableDevelopmentModeWarnings: true,
  },
}

function asRole(raw: unknown): UserRole | null {
  return raw === 'solicitante' || raw === 'vecino' || raw === 'proveedor' ? raw : null
}

// El rol se guarda POR CUENTA (antes era uno solo para todo el navegador, así que
// si alguien elegía "Tengo una pipa", cualquier cuenta abría en modo pipa).
function readStoredRole(userId: string | undefined): UserRole | null {
  if (!userId) return null
  try {
    localStorage.removeItem(ROLE_STORAGE_KEY) // clave vieja compartida
    return asRole(localStorage.getItem(`${ROLE_STORAGE_KEY}:${userId}`))
  } catch {
    return null
  }
}

function ClerkAuthBridge({ children }: { children: ReactNode }) {
  const { isLoaded, isSignedIn, user: clerkUser } = useUser()
  const { getToken: clerkGetToken } = useAuth()
  const clerk = useClerk()
  // Rol elegido en esta sesión (para cambiar al instante, antes de que Clerk responda).
  const [roleOverride, setRoleOverride] = useState<{ uid: string; role: UserRole } | null>(null)

  const uid = clerkUser?.id
  const effectiveRole: UserRole | null =
    (roleOverride && roleOverride.uid === uid ? roleOverride.role : null) ??
    asRole(clerkUser?.unsafeMetadata?.role) ??
    readStoredRole(uid)

  const selectRole = useCallback(
    async (role: UserRole) => {
      if (!clerkUser) return
      setRoleOverride({ uid: clerkUser.id, role })
      try {
        localStorage.setItem(`${ROLE_STORAGE_KEY}:${clerkUser.id}`, role)
      } catch {
        // ignore
      }
      if (clerkUser) {
        try {
          await clerkUser.update({
            unsafeMetadata: {
              ...clerkUser.unsafeMetadata,
              role,
            },
          })
        } catch {
          // Si metadata no está habilitada, se mantiene en localStorage
        }
      }
    },
    [clerkUser],
  )

  const getToken = useCallback(async () => {
    try {
      return await clerkGetToken()
    } catch {
      return null
    }
  }, [clerkGetToken])

  const signOut = useCallback(async () => {
    setRoleOverride(null)
    await clerk.signOut()
  }, [clerk])

  const value = useMemo<AuthContextValue>(() => {
    const profile: UserProfile | null =
      isSignedIn && clerkUser && effectiveRole
        ? {
            id: clerkUser.id,
            // Si la cuenta no tiene nombre, se usa el usuario o la parte local del correo.
            name:
              clerkUser.fullName ||
              clerkUser.firstName ||
              clerkUser.username ||
              clerkUser.primaryEmailAddress?.emailAddress?.split('@')[0] ||
              'Mi cuenta',
            email: clerkUser.primaryEmailAddress?.emailAddress || '',
            role: effectiveRole,
          }
        : null

    return {
      isLoaded,
      isSignedIn: Boolean(isSignedIn),
      user: profile,
      hasCompletedOnboarding: Boolean(isSignedIn && effectiveRole),
      getToken,
      selectRole,
      signOut,
    }
  }, [clerkUser, effectiveRole, getToken, isLoaded, isSignedIn, selectRole, signOut])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function AppAuthProvider({ children }: { children: ReactNode }) {
  if (!CLERK_PUBLISHABLE_KEY) {
    return (
      <ConfigError message="Falta VITE_CLERK_PUBLISHABLE_KEY: configúrala en las variables de entorno y vuelve a desplegar." />
    )
  }
  if (API_URL_MISSING) {
    return (
      <ConfigError message="Falta VITE_API_URL: configúrala en las variables de entorno y vuelve a desplegar." />
    )
  }
  return (
    <ClerkProvider
      publishableKey={CLERK_PUBLISHABLE_KEY}
      afterSignOutUrl="/login"
      // Sin estas URLs Clerk termina el registro (Google, usuario faltante) en su
      // Account Portal, que en desarrollo regresa a localhost en vez de a Render.
      signInUrl="/login"
      signUpUrl="/login?modo=registro"
      signInFallbackRedirectUrl="/"
      signUpFallbackRedirectUrl="/"
      localization={esMX}
      appearance={CLERK_APPEARANCE}
      >
      <ClerkAuthBridge>{children}</ClerkAuthBridge>
      </ClerkProvider>
  )
}
