import { useCallback, useEffect, useRef, useState } from 'react'
import { reverseGeocode, useApi } from '../api'
import { MAX_STREET } from '../lib/location'

/**
 * Completa "Calle y número" con la dirección del punto (geocodificación inversa).
 * Nunca pisa lo que escribió la persona: si el campo ya tiene texto propio, solo
 * deja una `suggestion` para que la use con un toque. Si falla, no dice nada
 * (se escribe a mano). Con `force` (el botón "usar mi ubicación") sí reemplaza lo escrito.
 * `failed` avisa que no se pudo obtener la dirección del punto.
 */
export function useAddressSuggestion(street: string, setStreet: (v: string) => void) {
  const { request } = useApi()
  const [loading, setLoading] = useState(false)
  const [suggestion, setSuggestion] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const seq = useRef(0)
  /** Último texto puesto por nosotros; si el campo sigue igual, no es texto de la persona. */
  const autoFilled = useRef<string | null>(null)
  const current = useRef(street)
  useEffect(() => {
    current.current = street
  })

  const lookup = useCallback(
    (lat: number, lng: number, force = false) => {
      const mine = ++seq.current
      setLoading(true)
      setFailed(false)
      reverseGeocode(request, lat, lng)
        .then((r) => {
          if (mine !== seq.current) return
          const text = r.address.slice(0, MAX_STREET)
          const now = current.current.trim()
          if (force || now === '' || now === autoFilled.current) {
            autoFilled.current = text
            setStreet(text)
            setSuggestion(null)
          } else {
            setSuggestion(text)
          }
        })
        .catch(() => {
          if (mine !== seq.current) return
          setSuggestion(null)
          setFailed(true)
        })
        .finally(() => {
          if (mine === seq.current) setLoading(false)
        })
    },
    [request, setStreet],
  )

  const useSuggestion = useCallback(() => {
    if (!suggestion) return
    autoFilled.current = suggestion
    setStreet(suggestion)
    setSuggestion(null)
  }, [suggestion, setStreet])

  /** Dirección elegida de la búsqueda: se pone como texto automático y cancela consultas en curso. */
  const applyText = useCallback(
    (text: string) => {
      seq.current += 1
      autoFilled.current = text
      setStreet(text)
      setSuggestion(null)
      setFailed(false)
      setLoading(false)
    },
    [setStreet],
  )

  return {
    lookup,
    applyText,
    loading,
    failed,
    /** Solo si difiere de lo que ya está escrito. */
    suggestion: suggestion && suggestion !== street.trim() ? suggestion : null,
    useSuggestion,
  }
}
