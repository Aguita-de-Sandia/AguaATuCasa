import { ChevronDown } from 'lucide-react'
import type { ReactNode } from 'react'

/** Sección plegable (details/summary nativo): título siempre visible, detalle a demanda. */
export function Collapsible({
  title,
  icon,
  summary,
  defaultOpen = false,
  flush = false,
  children,
}: {
  title: string
  icon?: ReactNode
  /** Texto corto a la derecha del título (p. ej. "$1,200 · 2 hogares"). */
  summary?: ReactNode
  defaultOpen?: boolean
  /** Quita borde, sombra y relleno de las tarjetas hijas (para anidar tarjetas existentes). */
  flush?: boolean
  children: ReactNode
}) {
  return (
    <details open={defaultOpen} className="group rounded-2xl border border-line bg-surface-raised shadow-2xs">
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-2xl px-4 py-3 [&::-webkit-details-marker]:hidden">
        {icon && <span className="text-turquesa-700">{icon}</span>}
        <h2 className="titulo-md flex-1 text-ink">{title}</h2>
        {summary && <span className="text-xs font-semibold text-ink-muted">{summary}</span>}
        <ChevronDown className="h-4 w-4 shrink-0 text-ink-muted transition group-open:rotate-180" aria-hidden />
      </summary>
      <div
        className={`space-y-3 border-t border-line px-4 py-3 ${
          flush ? '[&>*]:border-0 [&>*]:bg-transparent [&>*]:p-0 [&>*]:shadow-none' : ''
        }`}
      >
        {children}
      </div>
    </details>
  )
}
