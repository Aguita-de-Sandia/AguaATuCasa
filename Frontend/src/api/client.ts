import { BackendError, backendApi } from './backend'
import { ApiError, type ApiRequestOptions } from './errors'
import { API_URL, USE_MOCKS } from './config'
import { mockApi } from './mock'
import { useCallback } from 'react'
import { useAppAuth } from '../context/authState'

/**
 * Cliente HTTP unificado. Usa mocks cuando VITE_USE_MOCKS=true;
 * cuando VITE_USE_MOCKS=false envía fetch real a VITE_API_URL con Authorization: Bearer.
 */
export async function api<T>(path: string, opts: ApiRequestOptions = {}): Promise<T> {
  if (USE_MOCKS) {
    return mockApi<T>(path, opts)
  }

  // API real de José: src/api/backend.ts traduce rutas, cuerpos y respuestas.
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
