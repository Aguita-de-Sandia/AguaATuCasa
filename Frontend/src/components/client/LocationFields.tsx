import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, CheckCircle2, Crosshair, MapPin, Pencil } from 'lucide-react'
import { useId } from 'react'
import { MAX_REFS, MAX_STREET } from '../../lib/location'

/**
 * Campos de la dirección de entrega: calle y número + referencias (color de
 * portón, entre calles…), "usar mi ubicación" y ajuste fino del pin con botones
 * (alternativa accesible a arrastrar).
 */
export function LocationFields({
  street,
  refs,
  onStreet,
  onRefs,
  onLocate,
  onNudge,
  note,
}: {
  street: string
  refs: string
  onStreet: (v: string) => void
  onRefs: (v: string) => void
  onLocate: () => void
  onNudge: (northM: number, eastM: number) => void
  note?: string | null
}) {
  const id = useId()
  const NUDGE = 15
  const btn =
    'inline-flex h-9 w-9 items-center justify-center rounded-lg border border-line-strong bg-surface-raised text-ink-muted hover:bg-surface-sunken'
  return (
    <div className="space-y-3">
      <p className="nota text-ink-subtle" aria-live="polite">
        {note ?? 'Toca el mapa o arrastra el pin azul hasta tu puerta.'}
      </p>
      <div>
        <label htmlFor={`${id}-calle`} className="etiqueta text-ink-muted">
          Calle y número
        </label>
        <div className="mt-1 flex gap-2">
          <div className="relative flex-1">
            <MapPin className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle" aria-hidden />
            <input
              id={`${id}-calle`}
              type="text"
              autoComplete="street-address"
              maxLength={MAX_STREET}
              value={street}
              onChange={(e) => onStreet(e.target.value)}
              placeholder="Calle Cedro 12, Iztapalapa"
              className="w-full rounded-xl border border-line-strong bg-surface-raised py-2.5 pr-3 pl-9"
            />
          </div>
          <button
            type="button"
            onClick={onLocate}
            aria-label="Usar mi ubicación"
            title="Usar mi ubicación"
            className="inline-flex shrink-0 items-center justify-center rounded-xl border border-line-strong bg-surface-raised px-3 text-turquesa-700 hover:bg-surface-sunken"
          >
            <Crosshair className="h-5 w-5" aria-hidden />
          </button>
        </div>
      </div>
      <div>
        <label htmlFor={`${id}-refs`} className="etiqueta text-ink-muted">
          Referencias <span className="font-normal text-ink-subtle">(opcional)</span>
        </label>
        <input
          id={`${id}-refs`}
          type="text"
          maxLength={MAX_REFS}
          value={refs}
          onChange={(e) => onRefs(e.target.value)}
          placeholder="Portón verde, entre Av. 5 y Calle 7"
          className="mt-1 w-full rounded-xl border border-line-strong bg-surface-raised px-3 py-2.5"
        />
        <p className="mt-1 nota text-ink-subtle">Ayuda al chofer a encontrarte: color del portón, entre qué calles, cisterna a la vista…</p>
      </div>
      <details className="rounded-xl border border-line bg-surface px-3 py-2">
        <summary className="cursor-pointer text-xs font-semibold text-ink-muted">Ajustar el pin con botones</summary>
        <div className="mt-2 grid w-fit grid-cols-3 gap-1" role="group" aria-label="Mover el pin 15 metros">
          <span />
          <button type="button" className={btn} aria-label="Mover al norte" onClick={() => onNudge(NUDGE, 0)}>
            <ArrowUp className="h-4 w-4" aria-hidden />
          </button>
          <span />
          <button type="button" className={btn} aria-label="Mover al oeste" onClick={() => onNudge(0, -NUDGE)}>
            <ArrowLeft className="h-4 w-4" aria-hidden />
          </button>
          <button type="button" className={btn} aria-label="Mover al sur" onClick={() => onNudge(-NUDGE, 0)}>
            <ArrowDown className="h-4 w-4" aria-hidden />
          </button>
          <button type="button" className={btn} aria-label="Mover al este" onClick={() => onNudge(0, NUDGE)}>
            <ArrowRight className="h-4 w-4" aria-hidden />
          </button>
        </div>
      </details>
    </div>
  )
}

/** Resumen de la ubicación ya confirmada, con la opción de cambiarla. */
export function ConfirmedLocationCard({
  address,
  onChange,
  compact = false,
}: {
  address: string
  /** Sin esto no se ofrece cambiar la ubicación (p. ej. el pedido ya se creó). */
  onChange?: () => void
  compact?: boolean
}) {
  return (
    <div className="flex items-start gap-2.5 rounded-2xl border border-aceptado/30 bg-aceptado/10 p-3">
      <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-aceptado" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="etiqueta text-aceptado">Ubicación confirmada</p>
        <p className={`text-sm font-bold text-ink ${compact ? 'truncate' : ''}`}>{address}</p>
      </div>
      {onChange && (
        <button
          type="button"
          onClick={onChange}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-xs font-bold text-turquesa-700 hover:bg-aceptado/10"
        >
          <Pencil className="h-3.5 w-3.5" aria-hidden />
          Cambiar
        </button>
      )}
    </div>
  )
}
