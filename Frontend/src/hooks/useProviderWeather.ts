import { useEffect, useState } from 'react'
import { useApi } from '../api'
import { getTariff, type Weather } from '../api/provider'

/** Clima de la zona del pipero (viene dentro del consejo de la tarifa). */
export function useProviderWeather() {
  const { request } = useApi()
  const [weather, setWeather] = useState<Weather | null>(null)
  const [hasTariff, setHasTariff] = useState<boolean | null>(null)

  useEffect(() => {
    let cancelled = false
    getTariff(request)
      .then((r) => {
        if (cancelled) return
        setWeather(r.advice.weather)
        setHasTariff(r.tariff.price_per_1000 > 0)
      })
      .catch(() => {
        if (!cancelled) setHasTariff(false)
      })
    return () => {
      cancelled = true
    }
  }, [request])

  return { weather, hasTariff }
}
