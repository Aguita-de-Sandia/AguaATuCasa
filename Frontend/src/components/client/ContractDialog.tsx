import { useCallback, useEffect, useId, useRef, useState, type MouseEvent } from 'react'
import { ArrowDown, X } from 'lucide-react'
import { useApi } from '../../api'
import type { ContractResponse } from '../../types'
import { CancelPolicyTable } from '../CancelPolicyTable'

const mxn = (n: number) => `$${n.toLocaleString('es-MX')} MXN`

interface ScrollState {
  overflow: boolean
  atEnd: boolean
  pct: number
}

function ContractBody({
  orderId,
  mode,
  accepting,
  myShareMxn,
  myLiters,
  fallback,
  onAccept,
  onClose,
}: {
  orderId: string
  mode: 'accept' | 'view'
  accepting: boolean
  myShareMxn: number | null
  myLiters: number | null
  fallback: { provider: string; liters: number; total: number } | null
  onAccept: () => void
  onClose: () => void
}) {
  const { request } = useApi()
  const [data, setData] = useState<ContractResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [agreed, setAgreed] = useState(false)
  const [scroll, setScroll] = useState<ScrollState>({ overflow: false, atEnd: true, pct: 0 })
  const checkId = useId()
  const bodyRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let cancelled = false
    request<ContractResponse>(`/api/orders/${orderId}/contract`)
      .then((r) => {
        if (!cancelled) setData(r)
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'No se pudo cargar el contrato.')
      })
    return () => {
      cancelled = true
    }
  }, [orderId, request])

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
  }, [measure, data, error])

  const c = data?.contract

  return (
    <div className="flex max-h-[85dvh] min-h-0 flex-col">
      <HeaderSlot c={c} fallback={fallback} myShareMxn={myShareMxn} myLiters={myLiters} onClose={onClose} />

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
            {error && (
              <p role="alert" className="text-xs font-bold text-error">
                {error}
              </p>
            )}
            {!data && !error && <p className="text-sm text-ink-subtle">Cargando contrato...</p>}

            {data && (
              <>
                {c && (
                  <section aria-labelledby={`${checkId}-res`} className="space-y-2">
                    <h2 id={`${checkId}-res`} className="etiqueta text-ink-muted">
                      Resumen
                    </h2>
                    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-xl bg-surface p-3 text-xs">
                      <dt className="text-ink-subtle">Folio</dt>
                      <dd className="font-bold">{c.folio}</dd>
                      <dt className="text-ink-subtle">Total</dt>
                      <dd className="font-bold">{mxn(c.total)}</dd>
                      <dt className="text-ink-subtle">Litros</dt>
                      <dd className="font-bold">{c.liters_total.toLocaleString('es-MX')} L</dd>
                      <dt className="text-ink-subtle">Pipa</dt>
                      <dd className="font-bold">
                        {c.provider.name}
                        {c.provider.plate ? ` · ${c.provider.plate}` : ''}
                      </dd>
                      {c.address && (
                        <>
                          <dt className="text-ink-subtle">Entrega</dt>
                          <dd className="font-bold">{c.address}</dd>
                        </>
                      )}
                    </dl>
                  </section>
                )}

                <section aria-labelledby={`${checkId}-cla`} className="space-y-2">
                  <h2 id={`${checkId}-cla`} className="etiqueta text-ink-muted">
                    Cláusulas
                  </h2>
                  <ol className="max-w-[70ch] list-decimal space-y-3 pl-6 text-sm leading-relaxed text-ink marker:font-bold marker:text-ink-muted">
                    {data.terms.map((t, i) => (
                      <li key={i} className="pl-1">
                        {t}
                      </li>
                    ))}
                  </ol>
                </section>

                {data.policy && <CancelPolicyTable policy={data.policy} side="client" headingAs="h2" />}
              </>
            )}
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
        {mode === 'accept' && (
          <>
            <div className="flex items-start gap-2 rounded-xl border border-line bg-surface p-3">
              <input
                id={checkId}
                type="checkbox"
                required
                checked={agreed}
                onChange={(e) => setAgreed(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-turquesa-600"
              />
              <label htmlFor={checkId} className="text-xs font-semibold text-ink">
                Leí y acepto el contrato
              </label>
            </div>
            <p className="text-xs text-ink-muted">
              El contrato solo es válido cuando se completa el pago. Si no se paga, nadie queda comprometido.
            </p>
          </>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-line px-4 py-2 text-xs font-bold text-ink-muted hover:bg-surface"
          >
            {mode === 'accept' ? 'Cancelar' : 'Cerrar'}
          </button>
          {mode === 'accept' && (
            <button
              type="button"
              disabled={!agreed || !data || accepting}
              onClick={onAccept}
              className="rounded-xl bg-aceptado px-4 py-2 text-xs font-bold text-white hover:bg-aceptado/90 disabled:opacity-50"
            >
              {accepting ? 'Firmando...' : 'Firmar contrato y pagar'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

/** Encabezado fijo: título, resumen corto y cierre. El id del título lo toma el <dialog>. */
function HeaderSlot({
  c,
  fallback,
  myShareMxn,
  myLiters,
  onClose,
}: {
  c: ContractResponse['contract'] | undefined
  fallback: { provider: string; liters: number; total: number } | null
  myShareMxn: number | null
  myLiters: number | null
  onClose: () => void
}) {
  return (
    <header className="flex items-start justify-between gap-3 border-b border-line px-5 py-3">
      <div className="min-w-0 space-y-1">
        <h1 id={TITLE_ID} className="titulo-md text-ink">
          Contrato del pedido
        </h1>
        {(c || fallback) && (
          <p className="text-xs text-ink-muted">
            {c ? c.provider.name : fallback?.provider} ·{' '}
            {(c ? c.liters_total : (fallback?.liters ?? 0)).toLocaleString('es-MX')} L · Total{' '}
            <strong className="text-ink">{mxn(c ? c.total : (fallback?.total ?? 0))}</strong>
            {myShareMxn !== null && (
              <>
                {' '}
                · Tu parte{' '}
                <strong className="text-ink">
                  {mxn(myShareMxn)}
                  {myLiters !== null ? ` (${myLiters.toLocaleString('es-MX')} L)` : ''}
                </strong>
              </>
            )}
          </p>
        )}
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
  )
}

const TITLE_ID = 'contract-dialog-title'

/** Términos del contrato (GET /contract): para firmar (checkbox obligatorio) o consultar. */
export function ContractDialog({
  open,
  orderId,
  mode,
  accepting = false,
  myShareMxn = null,
  myLiters = null,
  fallback = null,
  onAccept,
  onClose,
}: {
  open: boolean
  orderId: string
  mode: 'accept' | 'view'
  accepting?: boolean
  myShareMxn?: number | null
  myLiters?: number | null
  fallback?: { provider: string; liters: number; total: number } | null
  onAccept?: () => void
  onClose: () => void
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
      {open && (
        <ContractBody
          orderId={orderId}
          mode={mode}
          accepting={accepting}
          myShareMxn={myShareMxn}
          myLiters={myLiters}
          fallback={fallback}
          onAccept={() => onAccept?.()}
          onClose={onClose}
        />
      )}
    </dialog>
  )
}
