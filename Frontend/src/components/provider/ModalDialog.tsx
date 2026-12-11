import { useEffect, useId, useRef, type MouseEvent, type ReactNode } from 'react'
import { X } from 'lucide-react'

interface Props {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
}

/** <dialog> modal nativo: foco, Esc, inerte y capa superior los da el navegador. */
export function ModalDialog({ open, onClose, title, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])

  // Respaldo de cierre al tocar fuera para navegadores sin `closedby` (Safari).
  function onClick(e: MouseEvent<HTMLDialogElement>) {
    const d = ref.current
    if (!d || 'closedBy' in HTMLDialogElement.prototype || e.target !== d) return
    const r = d.getBoundingClientRect()
    const inside =
      r.top <= e.clientY && e.clientY <= r.bottom && r.left <= e.clientX && e.clientX <= r.right
    if (!inside) d.close()
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={onClick}
      {...({ closedby: 'any' } as object)}
      className="m-auto max-h-[88dvh] w-[min(34rem,calc(100vw-1.5rem))] overscroll-contain rounded-2xl border border-line bg-surface-raised p-0 text-ink shadow-xl backdrop:overflow-hidden backdrop:overscroll-contain backdrop:bg-ink/50"
    >
      {open && (
        <div className="flex max-h-[88dvh] flex-col">
          <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-3">
            <h1 id={titleId} className="titulo-md text-ink">
              {title}
            </h1>
            <button
              type="button"
              aria-label="Cerrar"
              onClick={() => ref.current?.close()}
              className="rounded-lg p-1 text-ink-muted hover:bg-surface-sunken"
            >
              <X className="h-5 w-5" aria-hidden />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        </div>
      )}
    </dialog>
  )
}
