import { useEffect, useId, useState } from 'react'
import { useApi } from '../../api'
import { acceptOrder, getContract, mxn, type ContractInfo, type ProviderOrderRow } from '../../api/provider'
import { providerErrorMessage } from '../../provider/errors'
import { CancelPolicyTable } from '../CancelPolicyTable'
import { ContractSheet, ContractSheetLayout } from '../ContractSheet'

interface Props {
  order: ProviderOrderRow | null
  onClose: () => void
  /** Se llama tras aceptar con éxito (para recargar la lista y avisar). */
  onAccepted: (order: ProviderOrderRow) => void
  onError: (message: string, order: ProviderOrderRow) => void
}

/** Cuerpo con estado propio: solo se monta con el modal abierto, así cada apertura empieza limpia. */
function AcceptContractBody({
  order,
  onClose,
  onAccepted,
  onError,
}: {
  order: ProviderOrderRow
  onClose: () => void
  onAccepted: Props['onAccepted']
  onError: Props['onError']
}) {
  const { request } = useApi()
  const [info, setInfo] = useState<ContractInfo | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [checked, setChecked] = useState(false)
  const [busy, setBusy] = useState(false)
  const checkId = useId()
  const orderId = order.id

  useEffect(() => {
    if (!orderId) return
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled) return
      setInfo(null)
      setLoadError(null)
      setChecked(false)
      getContract(request, orderId)
        .then((r) => !cancelled && setInfo(r))
        .catch((e) => !cancelled && setLoadError(e instanceof Error ? e.message : 'No se pudo cargar el contrato.'))
    })
    return () => {
      cancelled = true
    }
  }, [orderId, request])

  async function confirm() {
    if (!checked || busy) return
    setBusy(true)
    try {
      await acceptOrder(request, order.id, order.version)
      onAccepted(order)
      onClose()
    } catch (err) {
      onError(providerErrorMessage(err, 'No se pudo aceptar el pedido.'), order)
      onClose()
    } finally {
      setBusy(false)
    }
  }

  const c = info?.contract
  return (
    <ContractSheetLayout
      title="Contrato del pedido"
      summary={
        <>
          {order.zone} · v{order.version} · {order.liters.toLocaleString('es-MX')} L ·{' '}
          <strong className="text-ink">{mxn(order.total_mxn)} MXN</strong> · {order.members_count} casa(s)
        </>
      }
      onClose={onClose}
      footer={
        <>
          <label htmlFor={checkId} className="flex items-start gap-2 text-sm font-semibold text-ink">
            <input
              id={checkId}
              type="checkbox"
              required
              checked={checked}
              onChange={(e) => setChecked(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-turquesa-600"
            />
            He leído y acepto los términos del contrato.
          </label>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              autoFocus
              onClick={onClose}
              className="rounded-xl border border-line px-4 py-2 text-xs font-bold text-ink-muted hover:bg-surface-sunken"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={!checked || busy || !info}
              onClick={() => void confirm()}
              className="rounded-xl bg-aceptado px-4 py-2 text-xs font-bold text-white hover:bg-aceptado/90 disabled:opacity-50"
            >
              {busy ? 'Aceptando...' : 'Aceptar y firmar'}
            </button>
          </div>
        </>
      }
    >
      {!info && !loadError && <p className="text-sm text-ink-subtle">Cargando cláusulas...</p>}
      {loadError && (
        <p role="alert" className="text-xs font-semibold text-error">
          {loadError}
        </p>
      )}
      {c && (
        <p className="text-xs text-ink-muted">
          Folio {c.folio}
          {c.address ? ` · ${c.address}` : ''}
        </p>
      )}
      {info && info.terms.length > 0 && (
        <ol className="list-decimal space-y-1.5 pl-5 text-xs text-ink">
          {info.terms.map((t, i) => (
            <li key={i}>{t}</li>
          ))}
        </ol>
      )}
      {info?.policy && <CancelPolicyTable policy={info.policy} side="provider" headingAs="h2" />}
      {info && (
        <p className="rounded-xl bg-ambar-50 px-3 py-2 text-xs text-pendiente">
          Al aceptar, el cliente firma el contrato y paga; entonces el precio y los litros quedan fijos. Si cancelas antes de que el pedido esté pagado completo,
          es sin costo y sin sanción para nadie. Si cancelas con el pedido ya pagado, la amonestación se suma a tu
          liquidación semanal con la plataforma (línea &quot;Amonestaciones&quot;) y recibes un strike.
        </p>
      )}
    </ContractSheetLayout>
  )
}

/** Muestra las cláusulas del contrato y exige marcar la casilla antes de aceptar. */
export function AcceptContractDialog({ order, onClose, onAccepted, onError }: Props) {
  return (
    <ContractSheet open={order !== null} onClose={onClose}>
      {order && <AcceptContractBody order={order} onClose={onClose} onAccepted={onAccepted} onError={onError} />}
    </ContractSheet>
  )
}
