import { Eye, Sparkles } from 'lucide-react'
import { StarsDisplay } from './map/Stars'
import { TIER_COLOR, TIER_LABEL } from './map/icons'
import type { Tier } from '../types'

export const OBSERVACION_HINT =
  'Esta pipa está en observación por calificaciones recientes bajas o reportes verificados. Puedes pedirla, pero revisa bien su historial.'

interface TierBadgeProps {
  tier: Tier
  /** rating_count == 0: solo se muestra "Nuevo". */
  isNew?: boolean
  /** Castigo vigente: se muestra "Observación" con su explicación. */
  penalized?: boolean
  /** Motivo concreto (si el backend lo manda); si no, el texto genérico. */
  reason?: string | null
}

/**
 * Insignia de nivel de una pipa:
 * - penalizada u observación -> "Observación" (con tooltip del motivo)
 * - sin calificaciones -> "Nuevo"
 * - si no, Oro / Plata / Bronce.
 */
export function TierBadge({ tier, isNew, penalized, reason }: TierBadgeProps) {
  if (penalized || tier === 'observacion') {
    const text = reason || OBSERVACION_HINT
    return (
      <span
        title={text}
        tabIndex={0}
        aria-label={`Observación. ${text}`}
        className="etiqueta inline-flex cursor-help items-center gap-1 rounded-full border border-error/40 bg-error/10 px-2 py-0.5 text-error"
      >
        <Eye className="h-3 w-3" aria-hidden />
        Observación
      </span>
    )
  }
  if (isNew || tier === 'nuevo') {
    return (
      <span
        title="Pipa nueva en la plataforma: aún no tiene calificaciones."
        className="etiqueta inline-flex items-center gap-1 rounded-full border border-azul-cielo-400/50 bg-azul-cielo-100 px-2 py-0.5 text-ink"
      >
        <Sparkles className="h-3 w-3" aria-hidden />
        Nuevo
      </span>
    )
  }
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

/** Estrellas + insignia; las pipas nuevas solo muestran "Nuevo". */
export function ProviderReputation({
  rating,
  count,
  tier,
  isNew,
  penalized,
}: {
  rating?: number | null
  count?: number | null
  tier?: Tier | null
  isNew?: boolean
  penalized?: boolean
}) {
  const nuevo = isNew ?? count === 0
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
      {!nuevo && rating ? <StarsDisplay rating={rating} count={count ?? undefined} /> : null}
      <TierBadge tier={tier ?? (nuevo ? 'nuevo' : 'bronce')} isNew={nuevo} penalized={penalized} />
    </span>
  )
}
