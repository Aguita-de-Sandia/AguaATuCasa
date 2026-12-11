import { ChevronDown, CloudSun, Receipt } from 'lucide-react'
import { useId, useState } from 'react'
import { mxn } from '../../lib/format'
import type { Taxes, Weather } from '../../types'

/** Chip con el ajuste por clima, p. ej. "Ola de calor · +8 %". */
export function WeatherChip({
  label,
  weather,
}: {
  label?: string | null
  weather?: Pick<Weather, 'label' | 'temp_max' | 'reasons'> | null
}) {
  const text = label ?? weather?.label
  if (!text) return null
  const title = weather?.reasons?.length ? weather.reasons.join(' · ') : undefined
  return (
    <span
      title={title}
      className="inline-flex items-center gap-1 rounded-full bg-ambar-50 px-2 py-0.5 text-xs font-semibold text-ink ring-1 ring-ambar-500/40"
    >
      <CloudSun className="h-3.5 w-3.5 text-ambar-500" aria-hidden />
      {text}
      {weather?.temp_max != null && <span className="font-normal text-ink-muted">· {Math.round(weather.temp_max)} °C</span>}
    </span>
  )
}

/** Desglose de impuestos colapsable (orientativo). */
export function TaxBreakdown({ taxes, weatherAdj }: { taxes: Taxes; weatherAdj?: number }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <div className="text-xs">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={id}
        className="inline-flex items-center gap-1 font-semibold text-turquesa-700 hover:underline"
      >
        <Receipt className="h-3.5 w-3.5" aria-hidden />
        Ver impuestos
        <ChevronDown className={`h-3.5 w-3.5 transition ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      {open && (
        <div id={id} className="mt-1.5 rounded-xl bg-surface p-2.5 text-ink-muted">
          <dl className="space-y-0.5">
            <div className="flex justify-between gap-2">
              <dt>Agua (IVA 0 %)</dt>
              <dd className="font-semibold text-ink">${mxn(taxes.water)}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt>Traslado y servicio (IVA 16 % incluido: ${mxn(taxes.iva)})</dt>
              <dd className="font-semibold text-ink">${mxn(taxes.service)}</dd>
            </div>
            {weatherAdj ? (
              <div className="flex justify-between gap-2">
                <dt>Ajuste por clima (ya incluido en el agua)</dt>
                <dd className="font-semibold text-ink">
                  {weatherAdj > 0 ? '+' : '-'}${mxn(Math.abs(weatherAdj))}
                </dd>
              </div>
            ) : null}
            <div className="flex justify-between gap-2 border-t border-line pt-0.5 font-bold text-ink">
              <dt>Total (IVA incluido)</dt>
              <dd>${mxn(taxes.total)}</dd>
            </div>
          </dl>
          <p className="mt-1.5 nota text-ink-subtle">{taxes.note} Es orientativo, no es asesoría fiscal.</p>
        </div>
      )}
    </div>
  )
}
