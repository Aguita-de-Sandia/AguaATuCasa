import { Check } from 'lucide-react'

/**
 * Pasos de un flujo (lista ordenada accesible). `current` es el índice (0-based)
 * del paso en curso; los anteriores se marcan como hechos.
 */
export function StepIndicator({
  steps,
  current,
  label = 'Pasos',
}: {
  steps: string[]
  current: number
  label?: string
}) {
  return (
    <>
    {/* Móvil: texto corto + puntos (la lista completa queda solo para lectores de pantalla) */}
    <div aria-hidden className="flex items-center justify-between gap-3 sm:hidden">
      <p className="etiqueta min-w-0 truncate text-ink-muted">
        Paso {current + 1} de {steps.length} · <span className="text-ink">{steps[current]}</span>
      </p>
      <div className="flex shrink-0 items-center gap-1.5">
        {steps.map((name, i) => (
          <span
            key={name}
            className={`h-2 rounded-full ${i === current ? 'w-5 bg-ink' : i < current ? 'w-2 bg-turquesa-600' : 'w-2 bg-line-strong'}`}
          />
        ))}
      </div>
    </div>
    <div className="@container max-sm:sr-only">
    <ol aria-label={label} className="flex min-w-0 items-center gap-1">
      {steps.map((name, i) => {
        const done = i < current
        const active = i === current
        return (
          <li
            key={name}
            aria-current={active ? 'step' : undefined}
            className={`flex items-center gap-1.5 ${i < steps.length - 1 ? 'flex-1' : ''}`}
          >
            <span
              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                done
                  ? 'bg-turquesa-600 text-white'
                  : active
                    ? 'bg-ink text-white'
                    : 'bg-surface-sunken text-ink-subtle ring-1 ring-line'
              }`}
            >
              {done ? <Check className="h-3.5 w-3.5" aria-hidden /> : i + 1}
            </span>
            <span
              className={`etiqueta whitespace-nowrap ${active ? 'text-ink' : 'hidden text-ink-subtle @[34rem]:inline'}`}
            >
              {name}
              <span className="sr-only">{done ? ' (listo)' : active ? ' (paso actual)' : ''}</span>
            </span>
            {i < steps.length - 1 && (
              <span aria-hidden className={`h-0.5 min-w-3 flex-1 rounded ${done ? 'bg-turquesa-600' : 'bg-line'}`} />
            )}
          </li>
        )
      })}
    </ol>
    </div>
    </>
  )
}
