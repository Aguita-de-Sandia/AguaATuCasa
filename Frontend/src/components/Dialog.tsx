import { useEffect, useId, useRef, type ReactNode } from 'react'

/**
 * Diálogo modal con el elemento nativo <dialog>: hoja inferior a todo el ancho en móvil,
 * tarjeta centrada desde 640 px. Foco atrapado, Esc para cerrar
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
      className={`m-0 mt-auto max-h-[92dvh] w-full max-w-none overflow-y-auto overscroll-contain rounded-b-none rounded-t-2xl border border-line bg-surface-raised p-0 pb-[env(safe-area-inset-bottom)] text-ink shadow-2xl backdrop:bg-ink/50 sm:m-auto sm:max-h-[88dvh] sm:rounded-2xl sm:pb-0 ${
        wide ? 'sm:w-[min(94vw,40rem)]' : 'sm:w-[min(94vw,28rem)]'
      }`}
    >
      {open && (
        <div className="space-y-3 break-words p-5">
          <h2 id={titleId} className="titulo-lg text-ink">
            {title}
          </h2>
          {children}
        </div>
      )}
    </dialog>
  )
}
