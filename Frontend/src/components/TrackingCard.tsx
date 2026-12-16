import { CalendarClock, Clock, MapPin, Route, Truck } from 'lucide-react'
import type { LiveTracking } from '../hooks/useTracking'
import { TrackingMap } from './map/TrackingMap'
import { StarsDisplay, TierBadge } from './map/Stars'

function mmss(totalS: number): string {
  const s = Math.max(0, Math.round(totalS))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/**
 * Seguimiento tipo DiDi: la pipa se mueve desde donde salió hasta tu casa
 * (la posición viene de /api/orders/:id/tracking y se interpola entre consultas).
 * Solo aparece con la pipa programada, en camino o ya llegó.
 */
export function TrackingCard({ live, arrived = false }: { live: LiveTracking; arrived?: boolean }) {
  const { tracking, truck, remainingS, progress } = live
  if (!tracking || !['programada', 'en_camino', 'llego'].includes(tracking.phase)) return null

  const dest: [number, number] = [tracking.destination.lat, tracking.destination.lng]
  const p = tracking.provider
  const remainingKm =
    tracking.distance_km != null ? Math.max(0, tracking.distance_km * (1 - progress)) : null

  const headline =
    arrived && tracking.phase === 'en_camino'
      ? 'Llegó la pipa'
      : tracking.phase === 'en_camino'
      ? remainingS !== null && remainingS > 1
        ? `Llega en ${mmss(remainingS)}`
        : 'Llegando'
      : tracking.phase === 'llego'
        ? 'La pipa llegó a tu domicilio'
        : tracking.scheduled_at
          ? `Programada: ${new Date(tracking.scheduled_at).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' })}`
          : 'Pipa programada'

  return (
    <section className="overflow-hidden rounded-2xl border border-line bg-surface-raised shadow-2xs" aria-label="Seguimiento de la pipa">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 lg:py-2">
        <div className="flex items-center gap-2">
          {tracking.phase === 'programada' ? (
            <CalendarClock className="h-5 w-5 text-turquesa-700" aria-hidden />
          ) : (
            <Truck className="h-5 w-5 text-turquesa-700" aria-hidden />
          )}
          <h2 className="titulo-lg text-ink" aria-live="polite">
            {headline}
          </h2>
        </div>
        {tracking.phase === 'en_camino' && !arrived && (
          <div className="flex items-center gap-3 text-xs font-semibold text-ink-muted">
            {tracking.eta_min !== null && (
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3.5 w-3.5" aria-hidden />~{tracking.eta_min} min
              </span>
            )}
            {remainingKm !== null && (
              <span className="inline-flex items-center gap-1">
                <Route className="h-3.5 w-3.5" aria-hidden />
                {remainingKm.toLocaleString('es-MX', { maximumFractionDigits: 1 })} km
              </span>
            )}
          </div>
        )}
      </div>

      <TrackingMap
        className="h-56 w-full sm:h-64 lg:h-48 2xl:h-64"
        route={tracking.route}
        destination={dest}
        truck={truck}
        tier={p?.tier}
        truckLabel={p?.name}
      />

      <div className="space-y-1.5 px-4 py-2.5">
        {tracking.destination.address && (
          <p className="flex items-start gap-1.5 text-xs text-ink-muted">
            <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-azul-cielo-400" aria-hidden />
            <span>
              Entrega en <strong className="text-ink">{tracking.destination.address}</strong>
            </span>
          </p>
        )}
        {p && (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <div>
              <p className="text-sm font-extrabold text-ink">{p.name}</p>
              <p className="nota text-ink-subtle">
                {p.driver} · Placa {p.plate}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <StarsDisplay rating={p.rating} />
              <TierBadge tier={p.tier} />
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
