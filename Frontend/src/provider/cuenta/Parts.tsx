import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

/** Tarjeta de la sección Cuenta: título con icono, acción opcional y contenido. */
export function InfoCard({
  title,
  icon: Icon,
  action,
  children,
  id,
}: {
  title: string
  icon: LucideIcon
  action?: ReactNode
  children: ReactNode
  id: string
}) {
  return (
    <section aria-labelledby={id} className="min-w-0 rounded-2xl border border-line bg-surface-raised p-4 shadow-2xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={id} className="titulo-md flex items-center gap-2 text-ink">
          <Icon className="h-5 w-5 text-turquesa-600" aria-hidden />
          {title}
        </h2>
        {action}
      </div>
      <div className="mt-3">{children}</div>
    </section>
  )
}

/** Lista de datos etiqueta/valor; los valores vacíos se muestran como "Sin dato". */
export function DataList({ rows }: { rows: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
      {rows.map((r) => (
        <div key={r.label} className="col-span-2 grid grid-cols-subgrid items-baseline">
          <dt className="text-xs font-bold text-ink-muted">{r.label}</dt>
          <dd className="min-w-0 break-words text-right font-semibold text-ink">
            {r.value === null || r.value === undefined || r.value === '' ? (
              <span className="font-normal text-ink-subtle">Sin dato</span>
            ) : (
              r.value
            )}
          </dd>
        </div>
      ))}
    </dl>
  )
}

export function Chips({ items }: { items: string[] }) {
  if (items.length === 0) return <span className="font-normal text-ink-subtle">Sin dato</span>
  return (
    <ul className="flex flex-wrap justify-end gap-1">
      {items.map((i) => (
        <li key={i} className="rounded-full bg-surface-sunken px-2 py-0.5 text-xs font-semibold text-ink ring-1 ring-line">
          {i}
        </li>
      ))}
    </ul>
  )
}

export const editBtn =
  'inline-flex min-h-8 items-center gap-1 rounded-lg border border-line-strong px-2.5 py-1 text-xs font-bold text-turquesa-700 hover:bg-turquesa-100'
