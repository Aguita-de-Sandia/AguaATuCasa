import { esMX } from '@clerk/localizations'
import { ClerkProvider, useAuth, useClerk, useUser } from '@clerk/react'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api } from '../api/client'
import { API_URL_MISSING } from '../api/config'
import { ConfigError } from '../components/ConfigError'
import type { MeResponse, Side, UserProfile } from '../types'
import { bindSideToUser, getActiveSide, setActiveSide } from './activeSide'
import { AuthContext, CLERK_PUBLISHABLE_KEY, type AuthContextValue } from './authState'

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

interface MeState {
  uid: string
  data: MeResponse | null
  error: string | null
}

function ClerkAuthBridge({ children }: { children: ReactNode }) {
  const { isLoaded, isSignedIn, user: clerkUser } = useUser()
  const { getToken: clerkGetToken } = useAuth()
  const clerk = useClerk()
  const [meState, setMeState] = useState<MeState | null>(null)

  const uid = clerkUser?.id

  // Siempre se pide a Clerk en cada llamada (nunca se guarda en una variable).
  const getToken = useCallback(async (opts?: { skipCache?: boolean }) => {
    try {
      return await clerkGetToken(opts?.skipCache ? { skipCache: true } : undefined)
    } catch {
      return null
    }
  }, [clerkGetToken])

  const loadMe = useCallback(
    async (forUid: string): Promise<MeState> => {
      try {
        const token = await getToken()
        const data = await api<MeResponse>('/api/me', { token })
        return { uid: forUid, data, error: null }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'No se pudo cargar tu cuenta.'
        return { uid: forUid, data: null, error: msg }
      }
    },
    [getToken],
  )

  // La fuente de verdad del lado (cliente / pipero) es el backend: GET /api/me.
  useEffect(() => {
    if (!uid || !isSignedIn) return
    let cancelled = false
    void loadMe(uid).then((s) => {
      if (!cancelled) setMeState(s)
    })
    return () => {
      cancelled = true
    }
  }, [uid, isSignedIn, loadMe])

  const refreshMe = useCallback(async () => {
    if (!uid) return
    setMeState(await loadMe(uid))
  }, [uid, loadMe])

  const current = meState && meState.uid === uid ? meState : null
  const me = current?.data ?? null
  const sides = useMemo<Side[]>(() => {
    if (!me?.role_locked) return []
    if (me.sides?.length) return me.sides
    return me.side ? [me.side] : []
  }, [me])

  const chooseSide = useCallback(
    async (side: Side) => {
      if (sides.includes(side)) {
        setActiveSide(side)
        await refreshMe()
        return
      }
      const name =
        clerkUser?.fullName ||
        clerkUser?.firstName ||
        clerkUser?.username ||
        undefined
      const token = await getToken()
      // 'cliente' se guarda como 'solicitante' en el backend.
      await api('/api/me/role', {
        method: 'POST',
        token,
        body: {
          role: side === 'proveedor' ? 'proveedor' : 'solicitante',
          name,
          // Ya tenía el otro perfil: se agrega este (mismo correo, modos separados).
          ...(sides.length ? { add_side: true } : {}),
        },
      })
      setActiveSide(side)
      await refreshMe()
    },
    [clerkUser, getToken, refreshMe, sides],
  )

  const signOut = useCallback(async () => {
    setMeState(null)
    setActiveSide(null)
    await clerk.signOut()
  }, [clerk])

  // Modo de esta pestaña: el guardado si sigue siendo válido; si solo hay un perfil, ese.
  // Con los dos perfiles y sin modo elegido, side = null y el onboarding pregunta cuál.
  if (isLoaded) bindSideToUser(isSignedIn ? uid : null)
  const stored = getActiveSide()
  const side: Side | null =
    stored && sides.includes(stored) ? stored : sides.length === 1 ? sides[0] : null

  useEffect(() => {
    if (side && getActiveSide() !== side) setActiveSide(side)
  }, [side])

  const value = useMemo<AuthContextValue>(() => {
    const profile: UserProfile | null =
      isSignedIn && clerkUser && side
        ? {
            id: clerkUser.id,
            // Si la cuenta no tiene nombre se usa un alias neutro (nunca parte del correo).
            name:
              clerkUser.fullName ||
              clerkUser.firstName ||
              clerkUser.username ||
              'Mi cuenta',
            email: clerkUser.primaryEmailAddress?.emailAddress || '',
            role: side === 'proveedor' ? 'proveedor' : 'solicitante',
            side,
          }
        : null

    return {
      // Con sesión, se espera también a /api/me para no mandar a nadie al onboarding por error.
      isLoaded: isLoaded && (!isSignedIn || current !== null),
      isSignedIn: Boolean(isSignedIn),
      user: profile,
      hasCompletedOnboarding: Boolean(isSignedIn && side),
      side,
      sides,
      me,
      meError: current?.error ?? null,
      refreshMe,
      chooseSide,
      getToken,
      signOut,
    }
  }, [
    chooseSide,
    clerkUser,
    current,
    getToken,
    isLoaded,
    isSignedIn,
    me,
    refreshMe,
    side,
    sides,
    signOut,
  ])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function AppAuthProvider({ children }: { children: ReactNode }) {
  if (!CLERK_PUBLISHABLE_KEY) {
    return <ConfigError detail="Falta VITE_CLERK_PUBLISHABLE_KEY" />
  }
  if (API_URL_MISSING) {
    return <ConfigError detail="Falta VITE_API_URL" />
  }
  return (
    <ClerkProvider
      publishableKey={CLERK_PUBLISHABLE_KEY}
      afterSignOutUrl="/#/login"
      // Sin signInUrl/signUpUrl a propósito: Google entra por el Account Portal de Clerk
      // (redirectToSignIn/Up). Si apuntaran a /#/login, el botón "redirigiría" a la misma
      // página y no pasaría nada. El regreso siempre es a la app con las URLs absolutas.
      signInFallbackRedirectUrl={`${window.location.origin}/#/`}
      signUpFallbackRedirectUrl={`${window.location.origin}/#/`}
      localization={esMX}
      appearance={CLERK_APPEARANCE}
    >
      <ClerkAuthBridge>{children}</ClerkAuthBridge>
    </ClerkProvider>
  )
}
