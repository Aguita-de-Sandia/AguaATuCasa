import type { ReactNode } from 'react'

/** Campo con etiqueta visible, ayuda y error enlazados (aria-describedby). */
export function Field({
  id,
  label,
  hint,
  error,
  required = true,
  children,
}: {
  id: string
  label: string
  hint?: string
  error?: string
  required?: boolean
  children: ReactNode
}) {
  return (
    <div>
      <label htmlFor={id} className="text-sm font-semibold text-ink">
        {label}
        {required && <span aria-hidden="true"> *</span>}
      </label>
      {children}
      {hint && !error && (
        <p id={`${id}-help`} className="mt-1 text-xs text-ink-subtle">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-err`} role="alert" className="mt-1 text-xs font-semibold text-error">
          {error}
        </p>
      )}
    </div>
  )
}

export function FormError({ message }: { message: string | null }) {
  if (!message) return null
  return (
    <p role="alert" className="rounded-xl border border-error/30 bg-error/10 px-3 py-2 text-sm font-semibold text-error">
      {message}
    </p>
  )
}

/** Opción de casilla o radio con área táctil de 44 px. */
export function Choice({
  type,
  name,
  checked,
  onChange,
  children,
  description,
}: {
  type: 'radio' | 'checkbox'
  name: string
  checked: boolean
  onChange: (checked: boolean) => void
  children: ReactNode
  description?: string
}) {
  return (
    <label
      className={`flex min-h-11 cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2 text-sm ${
        checked ? 'border-turquesa-600 bg-turquesa-100' : 'border-line bg-surface-raised hover:bg-surface-sunken'
      }`}
    >
      <input
        type={type}
        name={name}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-4 w-4 shrink-0 accent-turquesa-600"
      />
      <span>
        <span className="font-semibold text-ink">{children}</span>
        {description && <span className="block text-xs text-ink-muted">{description}</span>}
      </span>
    </label>
  )
}

/** Pie fijo con los botones del paso: siempre a la vista dentro del scroll del asistente. */
export function StepFooter({ children }: { children: ReactNode }) {
  return (
    <div className="sticky bottom-0 -mx-4 mt-6 flex items-center justify-between gap-2 border-t border-line bg-surface-raised/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
      {children}
    </div>
  )
}
