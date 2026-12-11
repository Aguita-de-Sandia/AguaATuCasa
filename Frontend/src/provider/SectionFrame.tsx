import type { ReactNode } from 'react'

/** Marco de una sección: título fijo arriba y contenido que llena el resto sin scroll de página. */
export function SectionFrame({
  title,
  subtitle,
  actions,
  children,
}: {
  title: string
  subtitle?: string
  actions?: ReactNode
  children: ReactNode
}) {
  return (
    <section aria-label={title} className="flex min-h-0 flex-col gap-3 p-3 md:h-full md:p-4">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="titulo-lg text-ink">{title}</h1>
          {subtitle && <p className="text-xs text-ink-muted">{subtitle}</p>}
        </div>
        {actions}
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-3">{children}</div>
    </section>
  )
}

export function Notice({ children }: { children: ReactNode }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="rounded-xl border border-turquesa-400/40 bg-turquesa-100 px-4 py-2 text-xs font-bold text-ink"
    >
      {children}
    </div>
  )
}
