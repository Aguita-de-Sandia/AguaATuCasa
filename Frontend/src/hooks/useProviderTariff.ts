import { useCallback, useEffect, useRef, useState } from 'react'
import { useApi } from '../api'
import {
  getTariff,
  getTariffAdvice,
  saveTariff,
  type Advice,
  type TariffDraft,
} from '../api/provider'

/** Carga la tarifa, da consejo en vivo (debounce 500 ms) y guarda. */
export function useProviderTariff() {
  const { request } = useApi()
  const [draft, setDraftState] = useState<TariffDraft | null>(null)
  const [saved, setSaved] = useState<TariffDraft | null>(null)
  const [advice, setAdvice] = useState<Advice | null>(null)
  const [loading, setLoading] = useState(true)
  const [adviceLoading, setAdviceLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const seq = useRef(0)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const r = await getTariff(request)
      const t: TariffDraft = {
        price_per_1000: r.tariff.price_per_1000,
        price_per_km: r.tariff.price_per_km,
        fixed_fee: r.tariff.fixed_fee,
        min_total: r.tariff.min_total,
        weather_auto: r.tariff.weather_auto ?? true,
      }
      setDraftState(t)
      setSaved(t)
      setAdvice(r.advice)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cargar tu tarifa.')
    } finally {
      setLoading(false)
    }
  }, [request])

  useEffect(() => {
    queueMicrotask(() => void load())
  }, [load])

  // Consejo en vivo mientras edita.
  useEffect(() => {
    if (!draft || !saved) return
    if (JSON.stringify(draft) === JSON.stringify(saved) && advice) return
    if (!(draft.price_per_1000 > 0)) return
    if (![draft.price_per_km, draft.fixed_fee, draft.min_total].every(Number.isFinite)) return
    const mine = ++seq.current
    const timer = window.setTimeout(async () => {
      setAdviceLoading(true)
      try {
        const a = await getTariffAdvice(request, draft)
        if (mine === seq.current) setAdvice(a)
      } catch {
        // el consejo es opcional; no estorba la edición
      } finally {
        if (mine === seq.current) setAdviceLoading(false)
      }
    }, 500)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, request])

  const setDraft = useCallback((patch: Partial<TariffDraft>) => {
    setNotice(null)
    setDraftState((d) => (d ? { ...d, ...patch } : d))
  }, [])

  const save = useCallback(async () => {
    if (!draft) return
    setSaving(true)
    setError(null)
    setNotice(null)
    try {
      const r = await saveTariff(request, draft)
      seq.current++
      setAdviceLoading(false)
      setSaved(draft)
      setAdvice(r.advice)
      setNotice('Tarifa guardada. Ya la ven los clientes.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar tu tarifa.')
    } finally {
      setSaving(false)
    }
  }, [draft, request])

  const dirty = !!draft && !!saved && JSON.stringify(draft) !== JSON.stringify(saved)

  return { draft, setDraft, advice, loading, adviceLoading, saving, error, notice, dirty, save, reload: load }
}
