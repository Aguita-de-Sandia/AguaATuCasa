import { CalendarClock, Zap } from 'lucide-react'
import { daysOf, scheduleSlots } from '../../lib/schedule'
import { mxDayKey, scheduleLabel } from '../../lib/format'

/**
 * "¿Cuándo la quieres?": lo antes posible (hoy) o programar día (próximos 7 días) y hora (cada 30 min,
 * desde dentro de 1 h). Después, el paso de pipas solo muestra las que pueden a ese momento.
 */
export function SchedulePicker({
  value,
  onAsap,
  onSchedule,
  nowMs,
}: {
  /** ISO elegido, o null si es lo antes posible. */
  value: string | null
  onAsap: () => void
  onSchedule: (iso: string) => void
  nowMs: number
}) {
  const slots = scheduleSlots(nowMs)
  const days = daysOf(slots, nowMs)
  const asap = value === null
  const day = value ? mxDayKey(value) : (days[0]?.day ?? '')
  const hours = slots.filter((s) => s.day === day)
  const current = value ? slots.find((s) => Date.parse(s.iso) === Date.parse(value)) : undefined

  return (
    <fieldset className="space-y-2">
      <legend className="etiqueta text-ink-muted">¿Cuándo la necesitas?</legend>
      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Cuándo entregar">
        {(
          [
            [true, 'Lo antes posible (hoy)', Zap],
            [false, 'Programar', CalendarClock],
          ] as const
        ).map(([val, label, Icon]) => (
          <button
            key={String(val)}
            type="button"
            role="radio"
            aria-checked={asap === val}
            onClick={() => (val ? onAsap() : onSchedule((current ?? slots[0]).iso))}
            className={`flex min-h-11 items-center justify-center gap-1.5 rounded-xl border px-2 py-2 text-xs font-bold transition ${
              asap === val
                ? 'border-turquesa-600 bg-turquesa-100/60 text-ink ring-2 ring-turquesa-600/20'
                : 'border-line bg-surface-raised text-ink-muted hover:bg-surface-sunken'
            }`}
          >
            <Icon className="h-4 w-4 shrink-0 text-turquesa-600" aria-hidden />
            {label}
          </button>
        ))}
      </div>
      {!asap && (
        <div className="space-y-2 rounded-xl bg-surface-sunken px-3 py-2.5">
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Día de entrega">
            {days.map((d) => (
              <button
                key={d.day}
                type="button"
                role="radio"
                aria-checked={d.day === day}
                onClick={() => {
                  const sameHour = current?.hour
                  const pick = slots.find((s) => s.day === d.day && s.hour === sameHour) ?? slots.find((s) => s.day === d.day)
                  if (pick) onSchedule(pick.iso)
                }}
                className={`min-h-11 rounded-full px-3 py-1.5 text-xs font-bold transition ${
                  d.day === day
                    ? 'bg-turquesa-600 text-white'
                    : 'bg-surface-raised text-ink-muted ring-1 ring-line hover:bg-azul-cielo-100'
                }`}
              >
                {d.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor="pedir-hora" className="text-xs font-semibold text-ink-muted">
              Hora
            </label>
            <select
              id="pedir-hora"
              value={current?.iso ?? hours[0]?.iso ?? ''}
              onChange={(e) => onSchedule(e.target.value)}
              className="min-h-11 flex-1 rounded-xl border border-line-strong bg-surface-raised px-3 py-2 text-sm font-bold"
            >
              {hours.map((s) => (
                <option key={s.iso} value={s.iso}>
                  {s.hour}
                </option>
              ))}
            </select>
          </div>
          {value && (
            <p className="nota text-ink-muted">
              Entrega: <strong className="text-ink">{scheduleLabel(value, nowMs)}</strong> (hora de CDMX). Verás solo las
              pipas que pueden a esa hora.
            </p>
          )}
        </div>
      )}
    </fieldset>
  )
}
