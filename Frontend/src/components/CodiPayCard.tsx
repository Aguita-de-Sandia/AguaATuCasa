import { AlertTriangle, BellRing, CheckCircle2, FlaskConical, Info, Loader2, QrCode, RefreshCw, Smartphone } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import peyCodiLogo from '../assets/pey-codi.svg'
import { useEffect, useState } from 'react'
import { useCodiCharge } from '../hooks/useCodiCharge'
import { usePaymentsConfig } from '../hooks/usePaymentsConfig'
import type { CodiCharge, Order } from '../types'

interface Props {
  orderId: string
  /** Mi parte ya está pagada (por el pedido). */
  paid: boolean
  /** Monto de mi parte según el pedido (referencia antes de generar el QR). */
  amountMxn: number
  disabled?: boolean
  onPaid: (order: Order) => void
  /** Pedido fresco en cada consulta del cobro (avance del grupo). */
  onOrder?: (order: Order) => void
}

const mxn = (n: number) =>
  n.toLocaleString('es-MX', { style: 'currency', currency: 'MXN', minimumFractionDigits: 2 })

function useSecondsLeft(expiresAt: string | null, active: boolean): number | null {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active || !expiresAt) return
    const t0 = window.setTimeout(() => setNow(Date.now()), 0)
    const t = window.setInterval(() => setNow(Date.now()), 1000)
    return () => {
      window.clearTimeout(t0)
      window.clearInterval(t)
    }
  }, [active, expiresAt])
  if (!expiresAt) return null
  return Math.max(0, Math.ceil((new Date(expiresAt).getTime() - now) / 1000))
}

function fmtClock(s: number): string {
  const m = Math.floor(s / 60)
  return `${m}:${String(s % 60).padStart(2, '0')}`
}

/** Datos del modo demo (cobro tope, destino y mensaje): salen del cobro o de /api/config/payments. */
function useDemoInfo(charge: CodiCharge | null, amountMxn: number) {
  const config = usePaymentsConfig()
  const demo =
    charge?.demo ??
    (config?.demo ? { cap: config.cap, receiver: config.receiver_label ?? '', message: config.message ?? undefined } : null)
  if (!demo) return null
  const amount = charge?.amount ?? amountMxn
  const cap = demo.cap
  const charged = charge?.charged_amount ?? (cap !== null && cap !== undefined ? Math.min(amount, cap) : amount)
  return { receiver: demo.receiver, amount, charged }
}

/** Aviso corto del modo demo; el texto completo está en DemoNotice y viene de /api/config/payments. */
function DemoNotice({ charge, amountMxn }: { charge: CodiCharge | null; amountMxn: number }) {
  const info = useDemoInfo(charge, amountMxn)
  if (!info) return null
  return (
    <p
      role="note"
      className="flex gap-2 rounded-xl border border-ambar-500/50 bg-ambar-50 p-2.5 text-xs text-ink"
    >
      <FlaskConical className="mt-0.5 h-4 w-4 shrink-0 text-pendiente" aria-hidden />
      <span>
        <strong>Demo:</strong> cobro real por CoDi a una única{' '}
        {info.receiver ? info.receiver.charAt(0).toLowerCase() + info.receiver.slice(1) : 'cuenta demo de pey (titular: Ramón)'}.
        En producción, cada pipa tiene su propia cuenta de pey.{' '}
        {info.charged < info.amount ? `Aunque el precio sea ${mxn(info.amount)}, solo se cobran ${mxn(info.charged)}.` : ''}
      </span>
    </p>
  )
}

/** Leyenda siempre visible en el paso de pago: cuánto se cobrará de verdad. */
function ChargeLegend({ charge, amountMxn }: { charge: CodiCharge | null; amountMxn: number }) {
  const info = useDemoInfo(charge, amountMxn)
  if (!info) return null
  return <p className="text-sm font-extrabold text-ink">Se cobrará {mxn(info.charged)} (demo)</p>
}

function fmtDateTime(iso: string | null | undefined): string {
  const d = iso ? new Date(iso) : new Date()
  return d.toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Mexico_City' })
}

type Method = 'qr' | 'push'

export function CodiPayCard({ orderId, paid, amountMxn, disabled, onPaid, onOrder }: Props) {
  const { charge, phase, error, start, startPush, markExpired, lastPhone4, retryAt } = useCodiCharge(orderId, onPaid, onOrder)
  const cooldown = useSecondsLeft(retryAt ? new Date(retryAt).toISOString() : null, retryAt !== null) ?? 0
  const left = useSecondsLeft(charge?.expires_at ?? null, phase === 'pending')
  const [pick, setPick] = useState<Method>('qr')
  const [phone, setPhone] = useState('')
  // Lo que de verdad se cobra (tope demo): nunca anunciar la parte completa como cobro.
  const pay = useDemoInfo(charge, amountMxn)
  const chargeText = !pay
    ? mxn(charge?.charged_amount ?? charge?.amount ?? amountMxn)
    : pay.charged < pay.amount
      ? `${mxn(pay.charged)} (demo; tu parte es ${mxn(pay.amount)})`
      : mxn(pay.charged)

  useEffect(() => {
    if (phase === 'pending' && left === 0) void markExpired()
  }, [phase, left, markExpired])

  const done = paid || phase === 'paid'

  if (done) {
    const real = charge?.paid_amount || charge?.charged_amount || charge?.amount || amountMxn
    const rows: [string, string][] = [
      ['Folio', charge?.folio ?? `Pedido #${orderId}`],
      ['Monto cobrado', mxn(charge?.charged_amount ?? real)],
      ['Fecha y hora', fmtDateTime(charge?.paid_at)],
    ]
    return (
      <div role="status" className="w-full rounded-2xl border border-aceptado/30 bg-aceptado/10 p-4">
        <p className="flex items-center gap-2 text-sm font-bold text-aceptado">
          <CheckCircle2 className="h-5 w-5" aria-hidden />
          Pago recibido por CoDi
        </p>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
          {rows.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-ink-muted">{k}</dt>
              <dd className="font-semibold tabular-nums text-ink">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-2 text-xs text-ink-muted">
          Tu parte ({mxn(charge?.amount ?? amountMxn)}) ya se pagó. El dinero no pasa por la plataforma; confirma la entrega para cerrar el pedido.
        </p>
      </div>
    )
  }

  const busy = phase === 'creating'
  // Con un cobro en curso manda su tipo; si no, lo que el cliente elija.
  const hasCharge = (phase === 'pending' || phase === 'expired') && charge !== null
  const method: Method = hasCharge ? (charge.kind === 'push' ? 'push' : 'qr') : pick
  const phoneOk = /^\d{10}$/.test(phone)

  const countdown =
    left !== null ? (
      <span className="font-semibold text-ink">
        · vence en <span className="tabular-nums" aria-hidden>{fmtClock(left)}</span>
        <span className="sr-only">{Math.ceil(left / 60)} minutos</span>
      </span>
    ) : null

  const pushForm = (
    <div className="mt-3 space-y-2.5">
      <p className="text-xs text-ink-muted">
        Te mandamos un cobro CoDi de {chargeText} a tu celular. Lo aceptas desde la app de tu banco,
        sin escanear nada.
      </p>
      <div>
        <label htmlFor="codi-phone" className="block etiqueta text-ink-muted">
          Celular (10 dígitos)
        </label>
        <input
          id="codi-phone"
          type="tel"
          inputMode="numeric"
          autoComplete="tel-national"
          maxLength={10}
          value={phone}
          onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
          placeholder="5512345678"
          aria-describedby="codi-phone-ayuda"
          className="mt-1 min-h-11 w-full rounded-xl border border-line-strong bg-surface-raised px-3 py-2.5 text-base font-extrabold tabular-nums sm:max-w-xs"
        />
        <p id="codi-phone-ayuda" className="mt-1 nota text-ink-subtle">
          {lastPhone4
            ? `Último número que usaste: ******${lastPhone4}. Escríbelo completo para confirmarlo.`
            : 'El número que tienes registrado en tu banco para CoDi.'}
        </p>
      </div>
      <button
        type="button"
        onClick={() => void startPush(phone)}
        disabled={disabled || busy || !phoneOk || cooldown > 0}
        className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-turquesa-600 px-4 py-3 text-sm font-bold text-white hover:bg-turquesa-700 active:bg-turquesa-800 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <BellRing className="h-4 w-4" aria-hidden />}
        {busy ? 'Enviando…' : cooldown > 0 ? `Espera ${cooldown} s` : 'Enviarme la notificación'}
      </button>
    </div>
  )

  return (
    <div className="w-full rounded-2xl border border-line bg-surface-raised p-4 shadow-2xs">
      <div className="flex items-center justify-between gap-3">
        <h3 className="titulo-md text-ink">Elige cómo pagar tu parte</h3>
        <img src={peyCodiLogo} alt="pey | CoDi" className="h-6 w-auto shrink-0" />
      </div>
      <ChargeLegend charge={charge} amountMxn={amountMxn} />

      <div className="mt-2 space-y-3">
        <DemoNotice charge={charge} amountMxn={amountMxn} />

        {!hasCharge && (
          <div role="radiogroup" aria-label="Forma de pago" className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {(
              [
                ['qr', 'Pagar con QR', 'Escanea el código desde tu banco', QrCode],
                ['push', 'Recibir cobro en mi celular', 'Notificación CoDi en tu app del banco', BellRing],
              ] as const
            ).map(([val, title, desc, Icon]) => (
              <button
                key={val}
                type="button"
                role="radio"
                aria-checked={pick === val}
                onClick={() => setPick(val)}
                disabled={busy}
                className={`flex min-h-11 items-start gap-2.5 rounded-xl border p-2.5 text-left transition ${
                  pick === val
                    ? 'border-turquesa-600 bg-turquesa-100/60 ring-2 ring-turquesa-600/20'
                    : 'border-line bg-surface-raised hover:bg-surface-sunken'
                }`}
              >
                <Icon className="mt-0.5 h-5 w-5 shrink-0 text-turquesa-600" aria-hidden />
                <span className="min-w-0">
                  <span className="block text-sm font-extrabold text-ink">{title}</span>
                  <span className="block nota text-ink-subtle">{desc}</span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* ---------------------------------------------- QR */}
      {method === 'qr' && !hasCharge && (
        <>
          <p className="mt-3 text-xs text-ink-muted">
            Generamos un QR de cobro CoDi por {chargeText}. Pagas desde la app de tu banco, sin comisión y
            al instante.
          </p>
          <button
            type="button"
            onClick={() => void start()}
            disabled={disabled || busy || cooldown > 0}
            className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-turquesa-600 px-4 py-3 text-sm font-bold text-white hover:bg-turquesa-700 active:bg-turquesa-800 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <QrCode className="h-4 w-4" aria-hidden />}
            {busy ? 'Generando QR…' : cooldown > 0 ? `Espera ${cooldown} s` : 'Pagar con CoDi'}
          </button>
        </>
      )}

      {method === 'qr' && hasCharge && (
        <div className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-start">
          <div className="mx-auto shrink-0 sm:mx-0">
            <div className={`rounded-xl border border-line bg-white p-3 ${phase === 'expired' ? 'opacity-30' : ''}`}>
              <QRCodeSVG
                value={charge.qr_string ?? ''}
                level="M"
                bgColor="#FFFFFF"
                fgColor="#000000"
                marginSize={4}
                size={224}
                className="h-auto w-full max-w-48"
                role="img"
                aria-label={`Código QR CoDi por ${mxn(charge.charged_amount ?? charge.amount)} para ${charge.payee.name}, referencia ${charge.concept}`}
                aria-describedby="codi-qr-text"
              />
            </div>
          </div>

          <div className="min-w-0 flex-1 space-y-3">
            <div id="codi-qr-text">
              <p className="cifra-lg text-ink">{mxn(charge.charged_amount ?? charge.amount)}</p>
              {charge.charged_amount != null && charge.charged_amount < charge.amount && (
                <p className="text-xs text-ink-muted">de tu parte de {mxn(charge.amount)} (demo)</p>
              )}
              <p className="text-xs text-ink-muted">
                Recibe: <span className="font-semibold text-ink">{charge.payee.name}</span>
              </p>
              <p className="text-xs text-ink-muted">Concepto: {charge.concept}</p>
              {charge.folio && <p className="text-xs text-ink-muted">Referencia: {charge.folio}</p>}
            </div>

            {charge.payee.kind === 'platform_test' && !charge.demo && (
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
                  {countdown}
                </p>
              ) : (
                <p className="font-semibold text-error">Este QR expiró. Genera uno nuevo para pagar.</p>
              )}
            </div>

            {phase === 'expired' ? (
              <button
                type="button"
                onClick={() => void start()}
                disabled={busy || cooldown > 0}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-turquesa-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-turquesa-700 disabled:opacity-60 sm:w-auto"
              >
                <RefreshCw className="h-4 w-4" aria-hidden />
                {cooldown > 0 ? `Espera ${cooldown} s` : 'Generar nuevo QR'}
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

      {/* ---------------------------------------------- Notificación al celular */}
      {method === 'push' && !hasCharge && pushForm}

      {method === 'push' && hasCharge && phase === 'pending' && (
        <div aria-live="polite" className="mt-3 space-y-2 rounded-xl bg-turquesa-100/50 p-3">
          <p className="flex items-center gap-2 text-sm font-bold text-en-entrega">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Revisa tu app del banco y acepta el cobro
          </p>
          <p className="cifra-lg text-ink">{mxn(charge.charged_amount ?? charge.amount)}</p>
          {charge.charged_amount != null && charge.charged_amount < charge.amount && (
            <p className="text-xs text-ink-muted">de tu parte de {mxn(charge.amount)} (demo)</p>
          )}
          <p className="text-xs text-ink-muted">
            Te lo mandamos al celular {charge.phone_last4 ? `terminación ${charge.phone_last4}` : 'que escribiste'}.
            Esperando tu pago… {countdown}
          </p>
          <p className="text-xs text-ink-subtle">Concepto: {charge.concept}</p>
        </div>
      )}

      {method === 'push' && hasCharge && phase === 'expired' && (
        <>
          <p className="mt-3 text-xs font-semibold text-error">El cobro expiró. Envía otra notificación para pagar.</p>
          {pushForm}
        </>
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
