import { useCallback, useEffect, useState } from 'react'
import { useApi } from '../api'
import { getOnboarding, type OnboardingState } from '../api/onboarding'
import { ONBOARDING_REQUIRED_EVENT } from '../provider/errors'

/**
 * Estado del alta de pipero (GET /api/provider/onboarding). Si el servidor no responde (p. ej. backend
 * sin la ruta) se deja pasar al panel: el candado real lo pone el backend con 409 onboarding_required.
 * `justFinished` es true cuando el alta se completó en esta sesión (para mostrar la bienvenida).
 */
export function useProviderOnboarding() {
  const { request } = useApi()
  const [state, setState] = useState<OnboardingState | null>(null)
  const [loading, setLoading] = useState(true)
  const [justFinished, setJustFinished] = useState(false)

  useEffect(() => {
    let cancelled = false
    getOnboarding(request)
      .then((s) => {
        if (!cancelled) setState(s)
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [request])

  // Un 409 onboarding_required en cualquier sección vuelve a pedir el estado del alta (y muestra el asistente).
  useEffect(() => {
    const onRequired = () => {
      getOnboarding(request)
        .then((s) => setState(s))
        .catch(() => {})
    }
    window.addEventListener(ONBOARDING_REQUIRED_EVENT, onRequired)
    return () => window.removeEventListener(ONBOARDING_REQUIRED_EVENT, onRequired)
  }, [request])

  const update = useCallback((s: OnboardingState) => {
    setState((prev) => {
      if (prev && !prev.completed && s.completed) setJustFinished(true)
      return s
    })
  }, [])
  return { state, loading, justFinished, update }
}
