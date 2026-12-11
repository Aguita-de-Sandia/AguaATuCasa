import { useCallback, useEffect, useRef, useState } from 'react'
import { searchAddresses, useApi } from '../api'
import type { AddressResult } from '../types'

const MIN_CHARS = 3
const DEBOUNCE_MS = 300

/**
 * Sugerencias de direcciones mientras se escribe: espera 300 ms sin teclear, mínimo 3
 * caracteres, y sesga por el centro del mapa. Los resultados se guardan junto con el
 * texto al que responden, así nunca se muestra una respuesta vieja.
 */
export function useAddressSearch(query: string, bias: { lat: number; lng: number }) {
  const { request } = useApi()
  const q = query.trim()
  const [done, setDone] = useState<{ q: string; items: AddressResult[] } | null>(null)
  const [submitting, setSubmitting] = useState(false)
  /** Texto de la última búsqueda con Enter: el autocompletado no la pisa. */
  const oneShot = useRef<string | null>(null)
  const biasRef = useRef(bias)
  useEffect(() => {
    biasRef.current = bias
  })

  useEffect(() => {
    if (q.length < MIN_CHARS) return
    let cancelled = false
    const t = window.setTimeout(() => {
      if (oneShot.current === q) return
      searchAddresses(request, q, biasRef.current)
        .then((items) => {
          if (!cancelled) setDone({ q, items })
        })
        .catch(() => {
          // sin sugerencias: se escribe a mano
          if (!cancelled) setDone({ q, items: [] })
        })
    }, DEBOUNCE_MS)
    return () => {
      cancelled = true
      window.clearTimeout(t)
    }
  }, [request, q])

  /** Búsqueda única (Enter): backend y, si no da nada, el servicio público desde el navegador. */
  const submit = useCallback(
    async (text: string): Promise<AddressResult[]> => {
      const t = text.trim()
      if (t.length < MIN_CHARS) return []
      oneShot.current = t
      setSubmitting(true)
      let items: AddressResult[]
      try {
        items = await searchAddresses(request, t, biasRef.current, { deep: true })
      } catch {
        items = []
      }
      setDone({ q: t, items })
      setSubmitting(false)
      return items
    },
    [request],
  )

  const ready = q.length >= MIN_CHARS && done?.q === q
  return {
    results: ready && done ? done.items : [],
    searching: submitting || (q.length >= MIN_CHARS && !ready),
    submit,
    /** Ya se consultó este texto (para decir "sin resultados"). */
    settled: ready,
  }
}
