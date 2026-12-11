import { Star } from 'lucide-react'
import { useState } from 'react'
import type { Tier } from '../../types'
import { TIER_COLOR, TIER_LABEL } from './icons'

export function StarsDisplay({
  rating,
  count,
  size = 14,
}: {
  rating: number
  count?: number
  size?: number
}) {
  if (!rating || (count !== undefined && count === 0)) {
    return <span className="etiqueta rounded-full bg-azul-cielo-100 px-2 py-0.5 text-ink">Nuevo</span>
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-bold text-ink">
      <Star width={size} height={size} className="fill-ambar-500 text-ambar-500" aria-hidden />
      {rating.toFixed(1)}
      {count !== undefined && <span className="font-medium text-ink-subtle">({count})</span>}
    </span>
  )
}

export function StarsInput({
  value,
  onChange,
  disabled,
}: {
  value: number
  onChange: (v: number) => void
  disabled?: boolean
}) {
  const [hover, setHover] = useState(0)
  const shown = hover || value
  return (
    <div role="radiogroup" aria-label="Calificación de 1 a 5 estrellas" className="flex gap-1.5">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          aria-label={`${n} ${n === 1 ? 'estrella' : 'estrellas'}`}
          disabled={disabled}
          onClick={() => onChange(n)}
          onMouseEnter={() => setHover(n)}
          onMouseLeave={() => setHover(0)}
          className="rounded-lg p-0.5 transition hover:scale-110 focus-visible:outline-2 focus-visible:outline-turquesa-600 disabled:opacity-50"
        >
          <Star
            className={`h-9 w-9 ${n <= shown ? 'fill-ambar-500 text-ambar-500' : 'text-line-strong'}`}
            aria-hidden
          />
        </button>
      ))}
    </div>
  )
}

export function TierBadge({ tier }: { tier: Tier }) {
  return (
    <span
      className="etiqueta inline-flex items-center gap-1 rounded-full border bg-surface-raised px-2 py-0.5 text-ink"
      style={{ borderColor: TIER_COLOR[tier] }}
    >
      <span
        className="inline-block h-2 w-2 rounded-full"
        style={{ backgroundColor: TIER_COLOR[tier] }}
        aria-hidden
      />
      {TIER_LABEL[tier]}
    </span>
  )
}
