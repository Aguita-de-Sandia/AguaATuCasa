import { useCallback, useEffect, useRef, useState } from 'react'
import { haversineKm, IZTAPALAPA } from '../fleet/sim'
import { isInMexico, OUTSIDE_MEXICO_MSG } from '../lib/location'
import type { LatLngTuple } from '../types'

const PRECISE: PositionOptions = { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
const COARSE: PositionOptions = { enableHighAccuracy: false, timeout: 10000, maximumAge: 120000 }

export const LOCATING_MSG = 'Buscando tu ubicación…'
const DENIED_MSG = 'Activa el permiso de ubicación en tu navegador o escribe tu calle.'

function failMessage(code: number): string {
  if (code === 1) return DENIED_MSG
  if (code === 3) return 'Tardó demasiado en ubicarte. Intenta otra vez o escribe tu calle.'
  return 'No pudimos detectar tu ubicación. Revisa que el GPS o el Wi-Fi estén activos, o escribe tu calle.'
}

/**
 * Geolocalización del navegador. `locate()` (botón) pide la posición y avisa con `explicit = true`;
 * con `auto` se pide una vez al montar. Fuera de la zona de cobertura (60 km) no mueve el pin.
 * Si la lectura precisa falla por tiempo o señal, se reintenta una vez con precisión normal.
 */
export function useLocate(onFound: (p: LatLngTuple, explicit: boolean) => void, auto = true) {
  const [note, setNote] = useState<string | null>(null)
  const [locating, setLocating] = useState(false)
  const cb = useRef(onFound)
  useEffect(() => {
    cb.current = onFound
  })
  const seq = useRef(0)

  const ask = useCallback((explicit: boolean) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setNote('Tu navegador no comparte la ubicación. Escribe tu calle o marca el punto en el mapa.')
      return
    }
    if (typeof window !== 'undefined' && window.isSecureContext === false) {
      setNote('Tu navegador solo comparte la ubicación en conexiones seguras (https). Escribe tu calle.')
      return
    }
    const mine = ++seq.current
    setLocating(true)
    setNote(LOCATING_MSG)
    const ok = (g: GeolocationPosition) => {
      if (mine !== seq.current) return
      setLocating(false)
      const here: LatLngTuple = [g.coords.latitude, g.coords.longitude]
      if (!isInMexico(here[0], here[1])) {
        setNote(OUTSIDE_MEXICO_MSG)
        return
      }
      if (haversineKm(here, IZTAPALAPA) > 60) {
        setNote('Estás fuera de la zona de cobertura; usamos Iztapalapa. Mueve el pin si quieres.')
        return
      }
      setNote(null)
      cb.current(here, explicit)
    }
    const fail = (e: GeolocationPositionError) => {
      if (mine !== seq.current) return
      setLocating(false)
      setNote(failMessage(e.code))
      console.warn('[locate] geolocalización falló:', e.code, e.message)
    }
    navigator.geolocation.getCurrentPosition(
      ok,
      (e) => {
        if (e.code === 1) return fail(e)
        // sin señal precisa o tiempo agotado: un segundo intento con precisión normal
        navigator.geolocation.getCurrentPosition(ok, fail, COARSE)
      },
      PRECISE,
    )
  }, [])

  const locate = useCallback(() => ask(true), [ask])

  useEffect(() => {
    if (!auto) return
    const t = window.setTimeout(() => ask(false), 0)
    return () => window.clearTimeout(t)
  }, [auto, ask])

  return { note, locate, locating }
}
