import { Info } from 'lucide-react'
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import peyCodiLogo from '../assets/pey-codi.svg'
import {
  DemoNoticeContext,
  isDemoNoticeHidden,
  setDemoNoticeHidden,
  useDemoNotice,
  type DemoNoticeApi,
} from '../context/demoNoticeState'
import { DEMO_FALLBACK_MESSAGE, usePaymentsConfig } from '../hooks/usePaymentsConfig'

function DemoNoticeDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  const checkId = useId()
  const [dontShow, setDontShow] = useState(isDemoNoticeHidden)
  const config = usePaymentsConfig()
  const cap = config?.cap ?? 0.01

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) {
      d.showModal()
      buttonRef.current?.focus()
    }
    if (!open && d.open) d.close()
    document.body.style.overflow = open ? 'hidden' : ''
    return () => {
      document.body.style.overflow = ''
    }
  }, [open])

  function handleClose() {
    setDemoNoticeHidden(dontShow)
    onClose()
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={handleClose}
      className="m-0 mt-auto max-h-[92dvh] w-full max-w-none overflow-y-auto overscroll-contain rounded-b-none rounded-t-2xl border border-line bg-surface-raised p-0 pb-[env(safe-area-inset-bottom)] text-ink shadow-2xl backdrop:bg-ink/60 sm:m-auto sm:max-h-[88dvh] sm:w-[min(94vw,32rem)] sm:rounded-2xl sm:pb-0"
    >
      {open && (
        <div className="space-y-3 break-words p-5">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-turquesa-100 text-turquesa-700">
              <Info className="h-5 w-5" aria-hidden />
            </span>
            <h2 id={titleId} className="titulo-lg text-ink">
              Esto es una demostración
            </h2>
          </div>
          <p className="text-sm text-ink-muted">Agua en tu Casa es un proyecto de hackatón. Antes de probar, ten en cuenta:</p>
          <ul className="list-disc space-y-1.5 pl-5 text-sm text-ink">
            <li>
              Todo lo que tengas que pagar se cobra como <strong>${cap.toFixed(2)} MXN</strong>
              {cap === 0.01 && ' (un centavo)'}, sin importar el precio que veas.
            </li>
            <li>{config?.message ?? DEMO_FALLBACK_MESSAGE}</li>
            <li>La plataforma nunca tiene tu dinero ni cobra comisión por ahora.</li>
            <li>Las pipas y los piperos que ves son de demostración, no son reales.</li>
            <li>Si pides una pipa, solo se simula el recorrido hasta tu casa: nadie va a ir.</li>
            <li>Puedes probar todo con confianza.</li>
          </ul>
          <p className="text-xs text-ink-muted">
            Consulta el{' '}
            <Link to="/privacidad" onClick={() => ref.current?.close()} className="font-bold text-turquesa-700 underline">
              Aviso de privacidad
            </Link>
            .
          </p>
          <p className="flex items-center gap-2 text-xs text-ink-muted">
            Pagos con <img src={peyCodiLogo} alt="pey | CoDi" className="h-5 w-auto" />
          </p>
          <div className="flex items-center gap-2">
            <input
              id={checkId}
              type="checkbox"
              checked={dontShow}
              onChange={(e) => setDontShow(e.target.checked)}
              className="h-5 w-5 shrink-0 accent-turquesa-600"
            />
            <label htmlFor={checkId} className="min-h-6 text-sm text-ink">
              No volver a mostrar este aviso
            </label>
          </div>
          <button
            ref={buttonRef}
            type="button"
            onClick={() => ref.current?.close()}
            className="min-h-11 w-full rounded-xl bg-turquesa-600 py-3 text-sm font-bold text-white hover:bg-turquesa-700"
          >
            Entendido
          </button>
        </div>
      )}
    </dialog>
  )
}

/**
 * Aviso de demostración. Se muestra al cargar la página (y en cada recarga, no al cambiar de ruta)
 * salvo que la persona haya marcado "No volver a mostrar". Cualquier pantalla puede reabrirlo.
 */
export function DemoNoticeProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(() => !isDemoNoticeHidden())
  const openDemoNotice = useCallback(() => setOpen(true), [])
  const value = useMemo<DemoNoticeApi>(() => ({ openDemoNotice }), [openDemoNotice])

  return (
    <DemoNoticeContext.Provider value={value}>
      {children}
      <DemoNoticeDialog open={open} onClose={() => setOpen(false)} />
    </DemoNoticeContext.Provider>
  )
}

/** Chip discreto para reabrir el aviso. */
export function DemoNoticeChip({ className = '' }: { className?: string }) {
  const { openDemoNotice } = useDemoNotice()
  return (
    <button
      type="button"
      onClick={openDemoNotice}
      aria-label="Aviso de demostración"
      className={`inline-flex min-h-11 items-center gap-1 rounded-full bg-ambar-50 px-2.5 text-[11px] font-bold text-ink ring-1 ring-ambar-500/50 hover:bg-ambar-50/70 ${className}`}
    >
      <Info className="h-3.5 w-3.5" aria-hidden />
      Demo
    </button>
  )
}
