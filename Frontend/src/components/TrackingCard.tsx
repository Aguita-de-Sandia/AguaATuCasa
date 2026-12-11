import { CalendarClock, Clock, Truck } from 'lucide-react'
import { useTracking } from '../hooks/useTracking'
import { TrackingMap } from './map/TrackingMap'
import { StarsDisplay, TierBadge } from './map/Stars'

function mmss(totalS: number): string {
  const s = Math.max(0, Math.round(totalS))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/**
 * Tarjeta de seguimiento tipo DiDi: solo aparece cuando la pipa está
 * programada, en camino o ya llegó.
 */
export function TrackingCard({ orderId }: { orderId: string }) {
  const { tracking, truck, remainingS } = useTracking(orderId)
  if (!tracking || !['programada', 'en_camino', 'llego'].includes(tracking.phase)) return null

  const dest: [number, number] = [tracking.destination.lat, tracking.destination.lng]
  const p = tracking.provider

  const headline =
    tracking.phase === 'en_camino'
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
      <div className="flex items-center justify-between gap-2 px-4 py-2.5">
        <div className="flex items-center gap-2">
          {tracking.phase === 'programada' ? (
            <CalendarClock className="h-4 w-4 text-turquesa-700" aria-hidden />
          ) : (
            <Truck className="h-4 w-4 text-turquesa-700" aria-hidden />
          )}
          <h2 className="titulo-md text-ink" aria-live="polite">
            {headline}
          </h2>
        </div>
        {tracking.phase === 'en_camino' && tracking.eta_min !== null && (
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-ink-muted">
            <Clock className="h-3.5 w-3.5" aria-hidden />~{tracking.eta_min} min
          </span>
        )}
      </div>

      <TrackingMap
        className="h-44 w-full lg:h-52"
        route={tracking.route}
        destination={dest}
        truck={truck}
        tier={p?.tier}
        truckLabel={p?.name}
      />

      {p && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2.5">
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
    </section>
  )
}
