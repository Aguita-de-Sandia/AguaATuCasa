import { CloudSun, Info, TriangleAlert, CheckCircle2 } from 'lucide-react'
import { fechaCorta, mxn, type TariffDraft, type Verdict } from '../../api/provider'
import { useProviderTariff } from '../../hooks/useProviderTariff'
import { ProviderTierBadge } from './ProviderTierBadge'

const VERDICT: Record<Verdict, { label: string; cls: string }> = {
  muy_bajo: { label: 'Muy bajo', cls: 'bg-error/10 text-error' },
  bajo: { label: 'Bajo', cls: 'bg-ambar-50 text-pendiente' },
  competitivo: { label: 'Competitivo', cls: 'bg-aceptado/10 text-aceptado' },
  alto: { label: 'Alto', cls: 'bg-ambar-50 text-pendiente' },
  muy_alto: { label: 'Muy alto', cls: 'bg-error/10 text-error' },
}

const FIELDS: { key: keyof Omit<TariffDraft, 'weather_auto'>; label: string; hint: string }[] = [
  { key: 'price_per_1000', label: 'Precio por 1,000 L', hint: 'Agua' },
  { key: 'price_per_km', label: 'Precio por km', hint: 'Traslado' },
  { key: 'fixed_fee', label: 'Cargo fijo', hint: 'Por viaje' },
  { key: 'min_total', label: 'Mínimo por viaje', hint: 'Total mínimo' },
]

export function TariffEditor() {
  const t = useProviderTariff()
  const { draft, advice } = t

  if (t.loading) return <p className="text-sm text-ink-subtle">Cargando tu tarifa...</p>
  if (!draft) {
    return (
      <p className="rounded-xl border border-error/30 bg-error/10 px-3 py-2 text-xs font-semibold text-error">
        {t.error ?? 'No se pudo cargar tu tarifa.'}
      </p>
    )
  }

  return (
    <section
      aria-label="Mi tarifa"
      className="@container space-y-4 rounded-2xl border border-line bg-surface-raised p-4 shadow-2xs"
    >
      <div>
        <h2 className="titulo-md text-ink">Mi tarifa</h2>
        <p className="mt-1 text-xs text-ink-muted">
          Tú pones tus precios. El agente solo te recomienda según el mercado, el clima y tu nivel.
        </p>
      </div>

      <div className="grid gap-4 @2xl:grid-cols-2 @2xl:items-start">
        <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        {FIELDS.map((f) => (
          <label key={f.key} className="block">
            <span className="nota font-bold text-ink-subtle">{f.label}</span>
            <div className="mt-1 flex items-center rounded-xl border border-line-strong bg-surface-raised px-3">
              <span className="text-sm text-ink-subtle">$</span>
              <input
                type="number"
                inputMode="decimal"
                min={0}
                step="any"
                value={Number.isFinite(draft[f.key]) ? draft[f.key] : ''}
                onChange={(e) => t.setDraft({ [f.key]: e.target.value === '' ? NaN : Number(e.target.value) })}
                className="w-full bg-transparent px-1.5 py-2 text-sm font-bold text-ink outline-none"
              />
            </div>
          </label>
        ))}
      </div>

      <label className="flex items-start gap-2 text-sm text-ink">
        <input
          type="checkbox"
          checked={draft.weather_auto}
          onChange={(e) => t.setDraft({ weather_auto: e.target.checked })}
          className="mt-0.5 h-4 w-4 accent-turquesa-600"
        />
        <span>
          <strong>Ajustar automáticamente por clima</strong>
          <span className="block nota text-ink-subtle">
            Sube o baja tu precio del agua entre -5 % y +10 % según calor y lluvia.
          </span>
        </span>
      </label>

      {t.error && (
        <p className="rounded-xl border border-error/30 bg-error/10 px-3 py-2 text-xs font-semibold text-error">
          {t.error}
        </p>
      )}
      {t.notice && (
        <p className="rounded-xl border border-aceptado/30 bg-aceptado/10 px-3 py-2 text-xs font-semibold text-aceptado">
          {t.notice}
        </p>
      )}

      <button
        type="button"
        disabled={t.saving || !t.dirty || ![draft.price_per_1000, draft.price_per_km, draft.fixed_fee, draft.min_total].every(Number.isFinite)}
        onClick={() => void t.save()}
        className="rounded-xl bg-turquesa-600 px-5 py-2 text-sm font-bold text-white hover:bg-turquesa-700 disabled:opacity-50"
      >
        {t.saving ? 'Guardando...' : 'Guardar tarifa'}
      </button>
        </div>
        <div className="min-w-0">
      {advice && (
        <div
          className={`space-y-3 rounded-2xl border border-turquesa-400/40 bg-turquesa-100/50 p-3 ${
            t.adviceLoading ? 'opacity-60' : ''
          }`}
          aria-live="polite"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full px-3 py-1 text-xs font-extrabold ${VERDICT[advice.verdict].cls}`}>
              {VERDICT[advice.verdict].label}
            </span>
            <span className="text-xs text-ink-muted">
              {advice.diff_pct > 0 ? '+' : ''}
              {advice.diff_pct.toFixed(1)} % vs. la mediana
              {advice.market.median_1000 !== null &&
                ` (${mxn(advice.market.median_1000)} por 1,000 L en ${
                  advice.market.scope === 'zona' ? 'tu zona' : 'todo el mercado'
                })`}
            </span>
            {t.adviceLoading && <span className="nota text-ink-subtle">Actualizando...</span>}
          </div>

          <p className="flex items-start gap-1.5 text-xs text-ink">
            <CloudSun className="mt-0.5 h-4 w-4 shrink-0 text-azul-cielo-400" aria-hidden />
            <span>
              <strong>Hoy: {advice.weather.label}.</strong>{' '}
              {draft.weather_auto
                ? advice.weather.pct === 0
                  ? 'El clima no mueve tu precio.'
                  : `Tu agua se ajusta ${advice.weather.pct > 0 ? '+' : ''}${advice.weather.pct} %.`
                : 'Con el ajuste desactivado, tu precio queda fijo.'}
              {advice.weather.reasons.length > 0 && ` (${advice.weather.reasons.join(', ')})`}
            </span>
          </p>

          {advice.items.length > 0 && (
            <ul className="space-y-1">
              {advice.items.map((it, i) => {
                const Icon = it.level === 'warn' ? TriangleAlert : it.level === 'ok' ? CheckCircle2 : Info
                const cls =
                  it.level === 'warn'
                    ? 'text-pendiente'
                    : it.level === 'ok'
                      ? 'text-aceptado'
                      : 'text-en-entrega'
                return (
                  <li key={i} className="flex items-start gap-1.5 text-xs text-ink">
                    <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${cls}`} aria-hidden />
                    {it.text}
                  </li>
                )
              })}
            </ul>
          )}

          <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
            <ProviderTierBadge tier={advice.reputation.tier} />
            {advice.reputation.penalized ? (
              <span className="font-semibold text-error">
                En observación
                {advice.reputation.penalty_until
                  ? ` hasta el ${fechaCorta(advice.reputation.penalty_until)}`
                  : ''}
                : tu pipa va al final de la lista.
              </span>
            ) : advice.reputation.rating_count === 0 ? (
              <span>Eres nuevo: un precio de entrada ayuda a conseguir tus primeras calificaciones.</span>
            ) : (
              <span>
                Calificación {advice.reputation.rating_avg?.toFixed(1)} ({advice.reputation.rating_count})
              </span>
            )}
          </div>

          <div className="rounded-xl bg-surface-raised p-3">
            <p className="nota font-bold text-ink-subtle">
              Pedido de ejemplo: {advice.example.liters.toLocaleString('es-MX')} L a{' '}
              {advice.example.distance_km} km
            </p>
            <dl className="mt-1 grid grid-cols-2 gap-x-3 gap-y-1 text-xs sm:grid-cols-3">
              {[
                ['Total al cliente', advice.example.total],
                ['IVA incluido', advice.example.iva],
                ['ISR estimado', advice.example.isr_estimate],
                ['Comisión', advice.example.commission + advice.example.commission_iva],
              ].map(([l, v]) => (
                <div key={l as string}>
                  <dt className="text-ink-subtle">{l}</dt>
                  <dd className="font-bold text-ink">{mxn(v as number)}</dd>
                </div>
              ))}
              <div>
                <dt className="text-ink-subtle">Te quedan (neto)</dt>
                <dd className="font-extrabold text-aceptado">{mxn(advice.example.net)}</dd>
              </div>
            </dl>
          </div>

          {advice.summary && <p className="text-xs text-ink-muted">{advice.summary}</p>}
        </div>
      )}

        </div>
      </div>
    </section>
  )
}
