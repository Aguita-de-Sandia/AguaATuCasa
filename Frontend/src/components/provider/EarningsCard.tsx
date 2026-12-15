import { useState } from 'react'
import { fechaCorta, mxn, type EarningsPeriod } from '../../api/provider'
import { useProviderEarnings } from '../../hooks/useProviderEarnings'

export function EarningsCard() {
  const [period, setPeriod] = useState<EarningsPeriod>('week')
  const { data, error, loading } = useProviderEarnings(period)

  const rows: [string, string][] = data
    ? [
        ['Cobrado (bruto)', mxn(data.gross)],
        ['IVA incluido', mxn(data.iva)],
        ['Comisión de la plataforma', '$0 (sin comisión por ahora)'],
        [`ISR RESICO (${(data.isr_rate * 100).toFixed(1)} %, estimado)`, `-${mxn(data.isr_estimate)}`],
        ...(data.penalties !== undefined
          ? ([['Amonestaciones (liquidación semanal)', `-${mxn(data.penalties)}`]] as [string, string][])
          : []),
      ]
    : []

  return (
    <section
      aria-label="Tus ganancias"
      className="space-y-3 rounded-2xl border border-line bg-surface-raised p-4 shadow-2xs"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="titulo-md text-ink">Tus ganancias</h2>
        <div role="group" aria-label="Periodo" className="flex rounded-xl bg-surface-sunken p-0.5">
          {(['week', 'month'] as const).map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={period === p}
              onClick={() => setPeriod(p)}
              className={`rounded-lg px-3 py-1 text-xs font-bold ${
                period === p ? 'bg-turquesa-600 text-white' : 'text-ink-muted hover:text-ink'
              }`}
            >
              {p === 'week' ? 'Semana' : 'Mes'}
            </button>
          ))}
        </div>
      </div>

      {error && !data && (
        <p className="rounded-xl border border-error/30 bg-error/10 px-3 py-2 text-xs font-semibold text-error">
          {error}
        </p>
      )}
      {loading && !data && <p className="text-sm text-ink-subtle">Calculando...</p>}

      {data && (
        <>
          <p className="nota text-ink-subtle">
            {fechaCorta(data.from)} a {fechaCorta(data.to)} · {data.orders} pedido(s) cobrado(s)
          </p>
          <dl className="space-y-1.5 text-sm">
            {rows.map(([label, value]) => (
              <div key={label} className="flex items-center justify-between gap-2">
                <dt className="text-ink-muted">{label}</dt>
                <dd className="font-bold text-ink">
                  {value}
                </dd>
              </div>
            ))}
            <div className="flex items-center justify-between gap-2 border-t border-line pt-2">
              <dt className="font-bold text-ink">Neto estimado</dt>
              <dd className="cifra-md text-aceptado">{mxn(data.net_estimate)}</dd>
            </div>
          </dl>
          <p className="nota text-ink-subtle">{data.note || 'Cálculo orientativo. Confirma con tu contador.'}</p>
        </>
      )}
      <p className="nota text-ink-muted">
        Los hogares no pagan nada extra. La plataforma no cobra comisión por ahora; solo se descuentan las
        amonestaciones, si las hay.
      </p>
    </section>
  )
}
