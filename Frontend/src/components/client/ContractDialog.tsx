import { useEffect, useId, useState } from 'react'
import { useApi } from '../../api'
import type { ContractResponse } from '../../types'
import { CancelPolicyTable } from '../CancelPolicyTable'
import { Dialog } from '../Dialog'

const mxn = (n: number) => `$${n.toLocaleString('es-MX')} MXN`

function ContractBody({
  orderId,
  mode,
  accepting,
  onAccept,
  onClose,
}: {
  orderId: string
  mode: 'accept' | 'view'
  accepting: boolean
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

  return (
    <>
      {error && (
        <p role="alert" className="text-xs font-bold text-error">
          {error}
        </p>
      )}
      {!data && !error && <p className="text-sm text-ink-subtle">Cargando contrato...</p>}

      {data && (
        <div className="space-y-3">
          {c && (
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1 rounded-xl bg-surface p-3 text-xs">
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
          )}
          <div>
            <h3 className="etiqueta text-ink-muted">Cláusulas</h3>
            <ol className="mt-1 max-h-[30dvh] list-decimal space-y-1.5 overflow-y-auto pl-5 text-xs text-ink">
              {data.terms.map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ol>
          </div>
          {data.policy && <CancelPolicyTable policy={data.policy} side="client" />}
        </div>
      )}

      {mode === 'accept' && (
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
      )}
      {mode === 'accept' && (
        <p className="text-xs text-ink-muted">
          El contrato solo es válido cuando se completa el pago. Si no se paga, nadie queda comprometido.
        </p>
      )}

      <div className="flex flex-wrap justify-end gap-2 pt-1">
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
  )
}

/** Términos del contrato (GET /contract): para firmar (checkbox obligatorio) o consultar. */
export function ContractDialog({
  open,
  orderId,
  mode,
  accepting = false,
  onAccept,
  onClose,
}: {
  open: boolean
  orderId: string
  mode: 'accept' | 'view'
  accepting?: boolean
  onAccept?: () => void
  onClose: () => void
}) {
  return (
    <Dialog open={open} onClose={onClose} title="Contrato del pedido" wide>
      <ContractBody
        orderId={orderId}
        mode={mode}
        accepting={accepting}
        onAccept={() => onAccept?.()}
        onClose={onClose}
      />
    </Dialog>
  )
}
