import { Check } from 'lucide-react'

export interface TimelineStep {
  key: string
  /** Texto como acción mientras el paso está pendiente ("Firmar contrato"). */
  label: string
  /** Texto cuando el paso ya se cumplió ("Contrato firmado"); si falta, se usa `label`. */
  doneLabel?: string
  reached: boolean
}

/**
 * Línea de tiempo del pedido: Elegir pipa → Firmar contrato → Pagar → En camino → Llegada → Confirmar entrega.
 * Los pendientes se escriben como acción; al cumplirse se marcan con palomita y su texto en pasado.
 * El primer paso sin alcanzar es el actual.
 */
export function OrderTimeline({ steps, cancelled = false }: { steps: TimelineStep[]; cancelled?: boolean }) {
  const currentIdx = cancelled ? -1 : steps.findIndex((s) => !s.reached)
  return (
    <ol aria-label="Avance del pedido" className="grid grid-flow-col auto-cols-fr gap-1">
      {steps.map((s, i) => {
        const current = i === currentIdx
        return (
          <li key={s.key} aria-current={current ? 'step' : undefined} className="flex flex-col items-center gap-1 text-center">
            <div className="flex w-full items-center">
              <span aria-hidden className={`h-0.5 flex-1 ${i === 0 ? 'opacity-0' : s.reached || current ? 'bg-turquesa-600' : 'bg-line'}`} />
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                  s.reached
                    ? 'bg-turquesa-600 text-white'
                    : current
                      ? 'bg-ink text-white ring-4 ring-turquesa-100'
                      : 'bg-surface-sunken text-ink-subtle ring-1 ring-line'
                }`}
              >
                {s.reached ? <Check className="h-3.5 w-3.5" aria-hidden /> : i + 1}
              </span>
              <span aria-hidden className={`h-0.5 flex-1 ${i === steps.length - 1 ? 'opacity-0' : s.reached ? 'bg-turquesa-600' : 'bg-line'}`} />
            </div>
            <span className={`text-[11px] leading-tight ${current ? 'font-bold text-ink' : s.reached ? 'font-semibold text-ink-muted' : 'text-ink-subtle'}`}>
              {s.reached ? (s.doneLabel ?? s.label) : s.label}
              <span className="sr-only">{s.reached ? ' (listo)' : current ? ' (ahora)' : ''}</span>
            </span>
          </li>
        )
      })}
    </ol>
  )
}
