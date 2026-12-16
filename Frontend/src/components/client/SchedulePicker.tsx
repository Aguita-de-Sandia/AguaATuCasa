import { CalendarClock, Zap } from 'lucide-react'
import { daysOf, type Slot } from '../../lib/schedule'
import { mxDayKey, scheduleLabel } from '../../lib/format'

/**
 * "¿Cuándo la quieres?": el cliente propone día y hora de entrega dentro del horario de la pipa
 * (próximos 7 días, cada 30 min). Si la pipa está abierta se puede elegir "Lo antes posible";
 * si aún no abre, la hora es obligatoria y arranca en cuando abre.
 */
export function SchedulePicker({
  slots,
  value,
  onChange,
  asap,
  onAsap,
  allowAsap,
  nowMs,
  providerName,
}: {
  slots: Slot[]
  /** ISO elegido, o null si es lo antes posible. */
  value: string | null
  onChange: (iso: string) => void
  asap: boolean
  onAsap: (asap: boolean) => void
  allowAsap: boolean
  nowMs: number
  providerName: string
}) {
  const days = daysOf(slots, nowMs)
  const day = value ? mxDayKey(value) : (days[0]?.day ?? '')
  const hours = slots.filter((s) => s.day === day)

  return (
    <fieldset className="space-y-2">
      <legend className="etiqueta text-ink-muted">¿Cuándo la quieres?</legend>
      {allowAsap && (
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Cuándo entregar">
          {(
            [
              [true, 'Lo antes posible', Zap],
              [false, 'Programar', CalendarClock],
            ] as const
          ).map(([val, label, Icon]) => (
            <button
              key={String(val)}
              type="button"
              role="radio"
              aria-checked={asap === val}
              disabled={!val && slots.length === 0}
              onClick={() => onAsap(val)}
              className={`flex min-h-11 items-center justify-center gap-1.5 rounded-xl border px-2 py-2 text-xs font-bold transition disabled:opacity-50 ${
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
      )}
      {!asap && (
        <div className="space-y-2 rounded-xl bg-surface-sunken px-3 py-2.5">
          {slots.length === 0 ? (
            <p className="text-xs text-ink-muted">
              {providerName} no tiene horas libres en los próximos 7 días. Elige otra pipa.
            </p>
          ) : (
            <>
              <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Día de entrega">
                {days.map((d) => (
                  <button
                    key={d.day}
                    type="button"
                    role="radio"
                    aria-checked={d.day === day}
                    onClick={() => {
                      const keep = slots.find((s) => s.day === d.day && s.hour === (value ? hourOf(slots, value) : ''))
                      onChange((keep ?? slots.find((s) => s.day === d.day))!.iso)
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
                  value={value && mxDayKey(value) === day ? value : (hours[0]?.iso ?? '')}
                  onChange={(e) => onChange(e.target.value)}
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
                  Propones: <strong className="text-ink">{scheduleLabel(value, nowMs)}</strong> (hora de CDMX). {providerName}{' '}
                  la acepta cuando se conecte; después firmas y pagas.
                </p>
              )}
            </>
          )}
        </div>
      )}
    </fieldset>
  )
}

function hourOf(slots: Slot[], iso: string): string {
  return slots.find((s) => s.iso === iso)?.hour ?? ''
}
