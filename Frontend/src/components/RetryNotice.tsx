interface Props {
  message?: string
  onRetry: () => void
  className?: string
}

/** Aviso chico y amable con botón "Reintentar" (no reemplaza el contenido de la página). */
export function RetryNotice({ message = 'No pudimos actualizar. Mostramos lo último que tenemos.', onRetry, className = '' }: Props) {
  return (
    <div
      role="status"
      className={`flex items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 ${className}`}
    >
      <span>{message}</span>
      <button
        type="button"
        onClick={onRetry}
        className="shrink-0 rounded-lg bg-amber-900 px-3 py-1 text-xs font-semibold text-white hover:bg-amber-800"
      >
        Reintentar
      </button>
    </div>
  )
}
