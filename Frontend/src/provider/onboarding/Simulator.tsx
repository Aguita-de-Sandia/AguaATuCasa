import { useEffect, useState } from 'react'
import { useApi } from '../../api'
import { simulateTariff, type Simulation } from '../../api/onboarding'
import type { TariffDraft } from '../../api/provider'
import { mxn } from '../../api/provider'
import { inputCls } from './styles'

/** Simulador de ganancia: litros y distancia -> cobro, IVA, comisión, ISR y lo que te queda. */
export function Simulator({ tariff }: { tariff: TariffDraft }) {
  const { request } = useApi()
  const [liters, setLiters] = useState(5000)
  const [km, setKm] = useState(5)
  const [sim, setSim] = useState<Simulation | null>(null)
  const [failed, setFailed] = useState(false)
  const key = JSON.stringify(tariff)

  useEffect(() => {
    if (!(liters >= 100) || !(tariff.price_per_1000 > 0)) return
    let cancelled = false
    const t = window.setTimeout(() => {
      simulateTariff(request, { liters, distance_km: km, ...tariff })
        .then((r) => {
          if (!cancelled) {
            setSim(r)
            setFailed(false)
          }
        })
        .catch(() => {
          if (!cancelled) setFailed(true)
        })
    }, 350)
    return () => {
      cancelled = true
      window.clearTimeout(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liters, km, key, request])

  return (
    <section aria-labelledby="sim-title" className="rounded-2xl border border-line bg-surface-sunken p-3">
      <h3 id="sim-title" className="text-sm font-bold text-ink">
        Simulador de ganancia
      </h3>
      <div className="mt-2 grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="sim-l" className="text-xs font-semibold text-ink">
            Litros del pedido
          </label>
          <input id="sim-l" className={`${inputCls} tabular-nums`} inputMode="numeric" value={liters || ''} onChange={(e) => setLiters(Number(e.target.value.replace(/\D/g, '')))} />
        </div>
        <div>
          <label htmlFor="sim-km" className="text-xs font-semibold text-ink">
            Distancia (km)
          </label>
          <input id="sim-km" className={`${inputCls} tabular-nums`} inputMode="decimal" value={km} onChange={(e) => setKm(Number(e.target.value.replace(/[^\d.]/g, '')) || 0)} />
        </div>
      </div>
      <div role="status" aria-live="polite" className="mt-3 text-sm">
        {failed && <p className="text-xs text-error">No pudimos calcular. Revisa los valores.</p>}
        {sim && !failed && (
          <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 tabular-nums">
            <dt className="text-ink-muted">El cliente paga</dt>
            <dd className="text-right font-bold text-ink">{mxn(sim.total)}</dd>
            <dt className="text-ink-muted">IVA incluido (traslado y servicio)</dt>
            <dd className="text-right">{mxn(sim.iva)}</dd>
            <dt className="text-ink-muted">Comisión 6 % + IVA</dt>
            <dd className="text-right">−{mxn(sim.commission + sim.commission_iva)}</dd>
            <dt className="text-ink-muted">ISR estimado (RESICO)</dt>
            <dd className="text-right">−{mxn(sim.isr_estimate)}</dd>
            <dt className="font-bold text-ink">Te quedan</dt>
            <dd className="text-right text-base font-extrabold text-aceptado">{mxn(sim.net)}</dd>
          </dl>
        )}
        {sim && !failed && (
          <p className="mt-2 text-xs text-ink-subtle">
            Tus primeros {sim.promo_days} días no pagas comisión: te quedarían {mxn(sim.net_in_promo)}. Tope de comisión: {mxn(sim.monthly_cap)} al mes.
            {sim.min_applied ? ' Se aplicó tu mínimo por viaje.' : ''} Orientativo.
          </p>
        )}
      </div>
    </section>
  )
}
