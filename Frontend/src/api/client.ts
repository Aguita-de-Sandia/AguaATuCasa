import { BackendError, backendApi } from './backend'
import { ApiError, type ApiRequestOptions } from './errors'
import { API_URL, API_URL_MISSING } from './config'
import { useCallback } from 'react'
import { useAppAuth } from '../context/authState'

/** Cliente HTTP: fetch real a VITE_API_URL con Authorization: Bearer <token de Clerk>. */
export async function api<T>(path: string, opts: ApiRequestOptions = {}): Promise<T> {
  if (API_URL_MISSING) {
    throw new ApiError(0, 'Falta VITE_API_URL: configúrala en las variables de entorno y vuelve a desplegar.')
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
    if (err instanceof BackendError) throw new ApiError(err.status, err.detail)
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
      return api<T>(path, { ...opts, token, user })
    },
    [getToken, user],
  )

  return { request }
}
