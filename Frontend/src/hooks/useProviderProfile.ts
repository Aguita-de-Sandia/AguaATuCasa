import { useCallback, useEffect, useRef, useState } from 'react'
import { useApi } from '../api'
import { useAppAuth } from '../context/authState'
import {
  getProviderProfile,
  patchProviderProfile,
  type ProfilePatch,
  type ProfileResult,
} from '../api/providerProfile'
import { providerErrorMessage } from '../provider/errors'

/** Perfil del pipero para la sección Cuenta: carga, guarda cambios parciales y avisa si solo es lectura. */
export function useProviderProfile() {
  const { request } = useApi()
  const { getToken } = useAppAuth()
  const [result, setResult] = useState<ProfileResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const alive = useRef(true)

  const load = useCallback(async () => {
    try {
      const r = await getProviderProfile(request)
      if (!alive.current) return
      setResult(r)
      setError(null)
    } catch (err) {
      if (alive.current) setError(providerErrorMessage(err, 'No se pudo cargar tu perfil.'))
    } finally {
      if (alive.current) setLoading(false)
    }
  }, [request])

  useEffect(() => {
    alive.current = true
    queueMicrotask(() => void load())
    return () => {
      alive.current = false
    }
  }, [load])

  /** Lanza ApiError (400 validation_error con `details.fields`) para que el formulario muestre cada campo. */
  const save = useCallback(
    async (patch: ProfilePatch) => {
      const profile = await patchProviderProfile(await getToken(), patch)
      if (alive.current) setResult((prev) => (prev ? { profile: { ...profile, zones_catalog: profile.zones_catalog ?? prev.profile.zones_catalog }, zones: profile.zones_catalog ?? prev.zones, source: 'profile' } : prev))
    },
    [getToken],
  )

  return {
    profile: result?.profile ?? null,
    zones: result?.zones ?? { cdmx: [], edomex: [], estados: {} },
    editable: result?.source === 'profile',
    loading,
    error,
    reload: load,
    save,
  }
}
