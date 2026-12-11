import { AlertTriangle, Star } from 'lucide-react'
import { fechaCorta } from '../../api/provider'
import { useProviderReputation } from '../../hooks/useProviderReputation'
import { ProviderTierBadge } from './ProviderTierBadge'

export function ReputationCard() {
  const { data, error } = useProviderReputation()

  if (error && !data) {
    return (
      <p className="rounded-xl border border-error/30 bg-error/10 px-3 py-2 text-xs font-semibold text-error">
        {error}
      </p>
    )
  }
  if (!data) {
    return (
      <div className="rounded-2xl border border-line bg-surface-raised p-4 text-sm text-ink-subtle">
        Cargando tu reputación...
      </div>
    )
  }

  const pendientes = data.reports.pendiente
  return (
    <section
      aria-label="Tu reputación"
      className="space-y-3 rounded-2xl border border-line bg-surface-raised p-4 shadow-2xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="titulo-md text-ink">Tu reputación</h2>
        <div className="flex items-center gap-2">
          <ProviderTierBadge tier={data.is_new ? 'nuevo' : data.tier} />
          {!data.is_new && data.rating_avg !== null && (
            <span className="inline-flex items-center gap-1 text-sm font-bold text-ink">
              <Star className="h-4 w-4 fill-ambar-500 text-ambar-500" aria-hidden />
              {data.rating_avg.toFixed(1)}
              <span className="nota font-normal text-ink-subtle">({data.rating_count})</span>
            </span>
          )}
        </div>
      </div>

      {data.penalized && (
        <div
          role="alert"
          className="rounded-xl border-2 border-error/50 bg-error/10 p-3 text-sm text-ink"
        >
          <p className="flex items-center gap-2 font-extrabold text-error">
            <AlertTriangle className="h-5 w-5" aria-hidden />
            Tu pipa está en observación
            {data.penalty_until ? ` hasta el ${fechaCorta(data.penalty_until)}` : ''}
          </p>
          {data.penalty_reason && <p className="mt-1 text-xs">Motivo: {data.penalty_reason}</p>}
          <p className="mt-1 text-xs text-ink-muted">
            Para mejorar: llega puntual, entrega los litros completos, cuida la limpieza del agua y
            avisa al cliente si hay retraso. Con buenas calificaciones sales de observación al
            terminar el plazo.
            {data.strikes >= 3 && ' Mientras dure, no apareces en cotizaciones ni ofertas.'}
          </p>
        </div>
      )}

      {data.recent.length > 0 && (
        <div>
          <p className="nota font-bold text-ink-subtle">Comentarios recientes</p>
          <ul className="mt-1 space-y-1">
            {data.recent.slice(0, 5).map((r, i) => (
              <li key={i} className="rounded-lg bg-surface-sunken px-3 py-1.5 text-xs text-ink">
                <span className="font-bold">{'★'.repeat(r.stars)}</span>{' '}
                <span className="text-ink-muted">{r.comment || 'Sin comentario'}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="nota text-ink-muted">
        Reportes: {data.reports.verificado} verificados · {data.reports.descartado} descartados ·{' '}
        {pendientes} pendientes
        {pendientes > 0 && ' (no cuentan hasta que soporte los verifique)'}.
      </p>

      {data.advice.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-5 text-xs text-ink-muted">
          {data.advice.map((a, i) => (
            <li key={i}>{a}</li>
          ))}
        </ul>
      )}
    </section>
  )
}
