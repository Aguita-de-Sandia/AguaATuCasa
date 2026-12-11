import { Droplet, Recycle } from 'lucide-react'
import { WATER_TYPE_HELP, WATER_TYPE_LABEL, type WaterType } from '../../types'

/** Etiqueta pequeña con el tipo de agua de la pipa. No muestra nada si el servidor no lo manda. */
export function WaterTypeBadge({ type }: { type: WaterType | null | undefined }) {
  if (!type) return null
  const potable = type === 'potable'
  const Icon = potable ? Droplet : Recycle
  return (
    <span
      title={WATER_TYPE_HELP[type]}
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ring-1 ${
        potable
          ? 'bg-azul-cielo-100 text-en-entrega ring-azul-cielo-400/40'
          : 'bg-aceptado/10 text-aceptado ring-aceptado/30'
      }`}
    >
      <Icon className="h-3 w-3" aria-hidden />
      {WATER_TYPE_LABEL[type]}
    </span>
  )
}

/** Control segmentado "Consumo humano / Agua tratada". */
export function WaterTypeSelector({
  value,
  onChange,
  compact = false,
}: {
  value: WaterType
  onChange: (v: WaterType) => void
  compact?: boolean
}) {
  const options: [WaterType, typeof Droplet][] = [
    ['potable', Droplet],
    ['tratada', Recycle],
  ]
  return (
    <fieldset>
      <legend className="etiqueta text-ink-muted">¿Qué tipo de agua necesitas?</legend>
      <div className="mt-2 grid grid-cols-2 gap-1 rounded-xl bg-surface-sunken p-1 ring-1 ring-line" role="radiogroup" aria-label="Tipo de agua">
        {options.map(([val, Icon]) => (
          <button
            key={val}
            type="button"
            role="radio"
            aria-checked={value === val}
            onClick={() => onChange(val)}
            className={`flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-sm font-bold transition ${
              value === val ? 'bg-turquesa-600 text-white shadow-2xs' : 'text-ink-muted hover:bg-surface-raised'
            }`}
          >
            <Icon className="h-4 w-4 shrink-0" aria-hidden />
            {WATER_TYPE_LABEL[val]}
          </button>
        ))}
      </div>
      {!compact && <p className="mt-1.5 nota text-ink-subtle">{WATER_TYPE_HELP[value]}</p>}
    </fieldset>
  )
}
