import { useCallback, useEffect, useRef, useState } from 'react'
import { haversineKm, IZTAPALAPA } from '../fleet/sim'
import { isInMexico, OUTSIDE_MEXICO_MSG } from '../lib/location'
import type { LatLngTuple } from '../types'

const OPTIONS: PositionOptions = { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 }

/**
 * Geolocalización del navegador. `locate()` pide la posición; con `auto` se pide
 * una vez al montar. Fuera de la zona de cobertura (60 km) no mueve el pin.
 */
export function useLocate(onFound: (p: LatLngTuple) => void, auto = true) {
  const [note, setNote] = useState<string | null>(null)
  const cb = useRef(onFound)
  useEffect(() => {
    cb.current = onFound
  })

  const ask = useCallback(() => {
    navigator.geolocation.getCurrentPosition(
      (g) => {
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
        cb.current(here)
      },
      () => setNote('No pudimos ubicarte. Marca el punto en el mapa o arrastra el pin.'),
      OPTIONS,
    )
  }, [])

  const locate = useCallback(() => {
    if (!navigator.geolocation) {
      setNote('Tu navegador no comparte la ubicación. Marca el punto en el mapa.')
      return
    }
    ask()
  }, [ask])

  useEffect(() => {
    if (auto && navigator.geolocation) ask()
  }, [auto, ask])

  return { note, locate }
}
