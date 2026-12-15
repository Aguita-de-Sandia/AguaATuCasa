import { BackendError, backendApi } from './backend'
import { ApiError, isSessionExpired, SESSION_EXPIRED_CODE, SESSION_EXPIRED_MESSAGE, type ApiRequestOptions } from './errors'
import { API_URL, API_URL_MISSING } from './config'
import { useCallback } from 'react'
import { useAppAuth } from '../context/authState'

/** Cliente HTTP: fetch real a VITE_API_URL con Authorization: Bearer <token de Clerk>. */
export async function api<T>(path: string, opts: ApiRequestOptions = {}): Promise<T> {
  if (API_URL_MISSING) {
    throw new ApiError(0, 'El servicio no está disponible en este momento.')
  }

  // src/api/backend.ts traduce rutas, cuerpos y respuestas del backend.
  try {
    return await backendApi<T>(
      API_URL,
      path,
      opts.method ?? 'GET',
      (opts.body ?? {}) as Record<string, unknown>,
      opts.token ?? null,
      opts.user ?? null,
    )
  } catch (err) {
    if (err instanceof BackendError) {
      // Nunca se muestra texto técnico del token (p. ej. "Signature has expired").
      if (err.status === 401 || err.code === 'invalid_token') {
        throw new ApiError(401, SESSION_EXPIRED_MESSAGE, SESSION_EXPIRED_CODE)
      }
    }
    if (err instanceof BackendError) throw new ApiError(err.status, err.detail, err.code, err.details)
    throw new ApiError(0, 'No hay conexión con el servidor. Intenta de nuevo.')
  }
}

/**
 * Hook que inyecta automáticamente el token de Clerk (useAuth().getToken())
 * en cada llamada a api(path, opts).
 */
export function useApi() {
  const { getToken, user } = useAppAuth()

  const request = useCallback(
    async <T,>(path: string, opts: Omit<ApiRequestOptions, 'token' | 'user'> = {}) => {
      const token = await getToken()
      try {
        return await api<T>(path, { ...opts, token, user })
      } catch (err) {
        if (!isSessionExpired(err)) throw err
        // Token vencido (pestaña en segundo plano): se renueva y se reintenta una sola vez.
        const fresh = await getToken({ skipCache: true })
        return await api<T>(path, { ...opts, token: fresh, user })
      }
    },
    [getToken, user],
  )

  return { request }
}
