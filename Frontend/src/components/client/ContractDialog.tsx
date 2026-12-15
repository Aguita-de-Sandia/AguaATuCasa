import { useEffect, useId, useState } from 'react'
import { useApi } from '../../api'
import type { ContractResponse } from '../../types'
import { CancelPolicyTable } from '../CancelPolicyTable'
import { ContractSheet, ContractSheetLayout } from '../ContractSheet'

const mxn = (n: number) => `$${n.toLocaleString('es-MX')} MXN`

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
  const checkId = useId()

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

  const c = data?.contract

  const summary =
    c || fallback ? (
      <>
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
      </>
    ) : undefined

  return (
    <ContractSheetLayout
      title="Contrato del pedido"
      summary={summary}
      onClose={onClose}
      footer={
        <>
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
        </>
      }
    >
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
    </ContractSheetLayout>
  )
}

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
  return (
    <ContractSheet open={open} onClose={onClose}>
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
    </ContractSheet>
  )
}
