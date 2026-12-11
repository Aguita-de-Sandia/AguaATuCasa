export const inputCls =
  'mt-1 w-full min-h-11 rounded-xl border border-line-strong bg-surface-raised px-3 py-2 text-base text-ink placeholder:text-ink-subtle focus:border-turquesa-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-turquesa-400/50 aria-[invalid=true]:border-error'

export const primaryBtn =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-turquesa-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-turquesa-700 disabled:opacity-60'

export const ghostBtn =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-line-strong px-4 py-2.5 text-sm font-bold text-ink-muted hover:bg-surface-sunken disabled:opacity-60'

export const describedBy = (id: string, hint?: string, error?: string) =>
  error ? `${id}-err` : hint ? `${id}-help` : undefined

