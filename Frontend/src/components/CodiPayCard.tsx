import { AlertTriangle, CheckCircle2, Info, Loader2, QrCode, RefreshCw, Smartphone } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { useEffect, useState } from 'react'
import { useCodiCharge } from '../hooks/useCodiCharge'
import type { Order } from '../types'

interface Props {
  orderId: string
  /** Mi parte ya está pagada (por el pedido). */
  paid: boolean
  /** Monto de mi parte según el pedido (referencia antes de generar el QR). */
  amountMxn: number
  disabled?: boolean
  onPaid: (order: Order) => void
}

const mxn = (n: number) =>
  n.toLocaleString('es-MX', { style: 'currency', currency: 'MXN', minimumFractionDigits: 2 })

function useSecondsLeft(expiresAt: string | null, active: boolean): number | null {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active || !expiresAt) return
    const t = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(t)
  }, [active, expiresAt])
  if (!expiresAt) return null
  return Math.max(0, Math.ceil((new Date(expiresAt).getTime() - now) / 1000))
}

function fmtClock(s: number): string {
  const m = Math.floor(s / 60)
  return `${m}:${String(s % 60).padStart(2, '0')}`
}

export function CodiPayCard({ orderId, paid, amountMxn, disabled, onPaid }: Props) {
  const { charge, phase, error, start, markExpired } = useCodiCharge(orderId, onPaid)
  const left = useSecondsLeft(charge?.expires_at ?? null, phase === 'pending')

  useEffect(() => {
    if (phase === 'pending' && left === 0) void markExpired()
  }, [phase, left, markExpired])

  const done = paid || phase === 'paid'

  if (done) {
    return (
      <div role="status" className="w-full rounded-2xl border border-aceptado/30 bg-aceptado/10 p-4">
        <p className="flex items-center gap-2 text-sm font-bold text-aceptado">
          <CheckCircle2 className="h-5 w-5" aria-hidden />
          Pago recibido por CoDi
        </p>
        <p className="mt-1 text-xs text-ink-muted">
          Tu parte ({mxn(charge?.paid_amount || charge?.amount || amountMxn)}) quedó en resguardo hasta que confirmes la
          entrega.
        </p>
      </div>
    )
  }

  const busy = phase === 'creating'

  return (
    <div className="w-full rounded-2xl border border-line bg-surface-raised p-4 shadow-2xs">
      <div className="flex items-center gap-2">
        <QrCode className="h-5 w-5 text-turquesa-600" aria-hidden />
        <h3 className="titulo-md text-ink">Paga tu parte con CoDi</h3>
      </div>

      {(phase === 'idle' || phase === 'creating') && (
        <>
          <p className="mt-1 text-xs text-ink-muted">
            Generamos un QR de cobro CoDi por tu parte ({mxn(amountMxn)}). Pagas desde la app de tu banco, sin comisión y
            al instante.
          </p>
          <button
            type="button"
            onClick={() => void start()}
            disabled={disabled || busy}
            className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-turquesa-600 px-4 py-3 text-sm font-bold text-white hover:bg-turquesa-700 active:bg-turquesa-800 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <QrCode className="h-4 w-4" aria-hidden />}
            {busy ? 'Generando QR…' : 'Pagar con CoDi'}
          </button>
        </>
      )}

      {(phase === 'pending' || phase === 'expired') && charge && (
        <div className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-start">
          <div className="mx-auto shrink-0 sm:mx-0">
            <div className={`rounded-xl border border-line bg-white p-3 ${phase === 'expired' ? 'opacity-30' : ''}`}>
              <QRCodeSVG
                value={charge.qr_string}
                level="M"
                bgColor="#FFFFFF"
                fgColor="#000000"
                marginSize={4}
                size={224}
                className="h-auto w-full max-w-56"
                role="img"
                aria-label={`Código QR CoDi por ${mxn(charge.amount)}`}
              />
            </div>
          </div>

          <div className="min-w-0 flex-1 space-y-3">
            <div>
              <p className="cifra-lg text-ink">{mxn(charge.amount)}</p>
              <p className="text-xs text-ink-muted">
                Recibe: <span className="font-semibold text-ink">{charge.payee.name}</span>
              </p>
              <p className="text-xs text-ink-muted">Concepto: {charge.concept}</p>
            </div>

            {charge.payee.kind === 'platform_test' && (
              <p className="flex gap-2 rounded-xl border border-ambar-500/50 bg-ambar-50 p-2.5 text-xs text-ink">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-pendiente" aria-hidden />
                <span>
                  Este cobro llega a la cuenta de prueba de pey (demo). Los pagos hechos aquí no son reembolsables.
                </span>
              </p>
            )}

            <div aria-live="polite" className="text-xs">
              {phase === 'pending' ? (
                <p className="flex items-center gap-2 font-semibold text-en-entrega">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                  Esperando tu pago…
                  {left !== null && (
                    <span className="font-normal text-ink-muted">
                      · vence en <span className="tabular-nums" aria-hidden>{fmtClock(left)}</span>
                      <span className="sr-only">{Math.ceil(left / 60)} minutos</span>
                    </span>
                  )}
                </p>
              ) : (
                <p className="font-semibold text-error">Este QR expiró. Genera uno nuevo para pagar.</p>
              )}
            </div>

            {phase === 'expired' ? (
              <button
                type="button"
                onClick={() => void start()}
                disabled={busy}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-turquesa-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-turquesa-700 disabled:opacity-60 sm:w-auto"
              >
                <RefreshCw className="h-4 w-4" aria-hidden />
                Generar nuevo QR
              </button>
            ) : (
              <>
                <ol className="list-decimal space-y-0.5 pl-4 text-xs text-ink-muted">
                  <li>Abre la app de tu banco</li>
                  <li>Entra a CoDi</li>
                  <li>Escanear QR</li>
                  <li>Confirma el pago</li>
                </ol>
                <p className="flex gap-2 text-xs text-ink-subtle">
                  <Smartphone className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                  <span>
                    ¿Estás en tu celular? Muestra este QR en otra pantalla o toma una captura y escanéala desde la app de
                    tu banco.
                  </span>
                </p>
              </>
            )}
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-3 flex gap-2 text-xs font-semibold text-error">
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          {error}
        </p>
      )}
    </div>
  )
}
