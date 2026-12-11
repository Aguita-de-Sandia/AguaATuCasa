import { useEffect, useId, useRef, type ReactNode } from 'react'

/**
 * Diálogo modal con el elemento nativo <dialog>: foco atrapado, Esc para cerrar
 * y clic en el fondo (cierre ligero). Los hijos solo se montan mientras está abierto,
 * así su estado (checkbox, textos) se reinicia en cada apertura.
 */
export function Dialog({
  open,
  onClose,
  title,
  children,
  wide = false,
}: {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      className={`m-auto max-h-[88dvh] ${wide ? 'w-[min(94vw,40rem)]' : 'w-[min(94vw,28rem)]'} overflow-y-auto rounded-2xl border border-line bg-surface-raised p-0 text-ink shadow-2xl backdrop:bg-ink/50`}
    >
      {open && (
        <div className="space-y-3 p-5">
          <h2 id={titleId} className="titulo-lg text-ink">
            {title}
          </h2>
          {children}
        </div>
      )}
    </dialog>
  )
}
