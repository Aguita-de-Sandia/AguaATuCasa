import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { ArrowDown, X } from 'lucide-react'

const TITLE_ID = 'contract-sheet-title'

interface ScrollState {
  overflow: boolean
  atEnd: boolean
  pct: number
}

/**
 * Contenedor <dialog> del contrato: hoja inferior en móvil, tarjeta de 44rem desde sm.
 * Esc, X y tocar fuera cierran (con respaldo para Safari). Los hijos solo se montan abierto.
 */
export function ContractSheet({
  open,
  onClose,
  children,
}: {
  open: boolean
  onClose: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])

  // Respaldo de cierre al tocar fuera para navegadores sin `closedby` (Safari).
  function onBackdropClick(e: MouseEvent<HTMLDialogElement>) {
    const d = ref.current
    if (!d || 'closedBy' in HTMLDialogElement.prototype || e.target !== d) return
    const r = d.getBoundingClientRect()
    const inside = r.top <= e.clientY && e.clientY <= r.bottom && r.left <= e.clientX && e.clientX <= r.right
    if (!inside) onClose()
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={TITLE_ID}
      onClose={onClose}
      onClick={onBackdropClick}
      {...({ closedby: 'any' } as object)}
      className="m-0 mt-auto max-h-[85dvh] w-full max-w-none overflow-hidden rounded-b-none rounded-t-2xl border border-line bg-surface-raised p-0 pb-[env(safe-area-inset-bottom)] text-ink shadow-2xl backdrop:bg-ink/50 sm:m-auto sm:w-[min(94vw,44rem)] sm:rounded-2xl sm:pb-0"
    >
      {open && children}
    </dialog>
  )
}

/**
 * Estructura interna: encabezado fijo (título, resumen, X), un solo cuerpo con scroll visible,
 * degradado con "Ver todo" y pie fijo con progreso de lectura más el contenido de `footer`.
 */
export function ContractSheetLayout({
  title,
  summary,
  onClose,
  footer,
  children,
}: {
  title: string
  summary?: ReactNode
  onClose: () => void
  footer: ReactNode
  children: ReactNode
}) {
  const [scroll, setScroll] = useState<ScrollState>({ overflow: false, atEnd: true, pct: 0 })
  const bodyRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)

  const measure = useCallback(() => {
    const el = bodyRef.current
    if (!el) return
    const max = el.scrollHeight - el.clientHeight
    const overflow = max > 4
    const atEnd = !overflow || el.scrollTop >= max - 4
    const pct = overflow ? Math.min(100, Math.round((el.scrollTop / max) * 100)) : 100
    setScroll((p) => (p.overflow === overflow && p.atEnd === atEnd && p.pct === pct ? p : { overflow, atEnd, pct }))
  }, [])

  // Recalcula al cambiar el tamaño del cuerpo o del contenido (carga, rotación, teclado).
  useEffect(() => {
    const body = bodyRef.current
    const content = contentRef.current
    if (!body || !content) return
    const ro = new ResizeObserver(measure)
    ro.observe(body)
    ro.observe(content)
    measure()
    return () => ro.disconnect()
  }, [measure])

  return (
    <div className="flex max-h-[85dvh] min-h-0 flex-col">
      <header className="flex items-start justify-between gap-3 border-b border-line px-5 py-3">
        <div className="min-w-0 space-y-1">
          <h1 id={TITLE_ID} className="titulo-md text-ink">
            {title}
          </h1>
          {summary && <p className="text-xs text-ink-muted">{summary}</p>}
        </div>
        <button
          type="button"
          aria-label="Cerrar"
          onClick={onClose}
          className="shrink-0 rounded-lg p-1 text-ink-muted hover:bg-surface-sunken"
        >
          <X className="h-5 w-5" aria-hidden />
        </button>
      </header>

      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={bodyRef}
          onScroll={measure}
          tabIndex={0}
          role="region"
          aria-label="Texto del contrato"
          className="scroll-visible min-h-0 flex-1 overflow-y-scroll px-5 py-4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-turquesa-600"
        >
          <div ref={contentRef} className="space-y-6">
            {children}
          </div>
        </div>

        {scroll.overflow && !scroll.atEnd && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 flex h-16 items-end justify-center bg-linear-to-t from-surface-raised via-surface-raised/80 to-transparent pb-2">
            <button
              type="button"
              onClick={() => bodyRef.current?.scrollTo({ top: bodyRef.current.scrollHeight, behavior: 'smooth' })}
              className="pointer-events-auto inline-flex items-center gap-1 rounded-full border border-line bg-surface-raised px-3 py-1 text-xs font-bold text-ink shadow-md hover:bg-surface"
            >
              Ver todo
              <ArrowDown className="h-3.5 w-3.5" aria-hidden />
            </button>
          </div>
        )}
      </div>

      <div className="space-y-3 border-t border-line bg-surface-raised px-5 py-3">
        {scroll.overflow && (
          <div className="flex items-center gap-2 text-[11px] font-semibold text-ink-subtle" aria-hidden>
            <div className="h-1 flex-1 overflow-hidden rounded-full bg-surface-sunken">
              <div className="h-full rounded-full bg-turquesa-600 transition-[width]" style={{ width: `${scroll.pct}%` }} />
            </div>
            <span>Leído {scroll.pct} %</span>
          </div>
        )}
        {footer}
      </div>
    </div>
  )
}
