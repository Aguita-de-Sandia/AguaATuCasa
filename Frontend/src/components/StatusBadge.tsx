import type { ReactNode } from 'react'

type BadgeTone = 'slate' | 'sky' | 'emerald' | 'amber' | 'rose' | 'indigo'

// Los tonos se mapean a los estados de marca (texto AA + fondo suave).
const TONE_CLASSES: Record<BadgeTone, string> = {
  slate: 'bg-estado-neutro/10 text-estado-neutro border-estado-neutro/25',
  sky: 'bg-en-entrega/10 text-en-entrega border-en-entrega/25',
  emerald: 'bg-aceptado/10 text-aceptado border-aceptado/25',
  amber: 'bg-pendiente/10 text-pendiente border-pendiente/25',
  rose: 'bg-error/10 text-error border-error/25',
  indigo: 'bg-disputa/10 text-disputa border-disputa/25',
}

export function StatusBadge({
  tone = 'slate',
  children,
}: {
  tone?: BadgeTone
  children: ReactNode
}) {
  return (
    <span
      className={`etiqueta inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 ${TONE_CLASSES[tone]}`}
    >
      {children}
    </span>
  )
}
