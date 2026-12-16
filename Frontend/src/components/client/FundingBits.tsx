import { Ban, CalendarClock, CheckCircle2, Hourglass, Loader2, RotateCcw, Zap } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { fundingErrorMessage, setOrderSchedule, useApi } from '../../api'
import type { ContractStatus, Member, Order } from '../../types'
import { StatusBadge } from '../StatusBadge'
import { deliveryLabel, formatRemaining, secondsToFunding, toLocalInput, useNowMs } from '../../lib/funding'

const mxn = (n: number) => `$${n.toLocaleString('es-MX')} MXN`

/** Texto "Quedan 5 h 12 min para juntar el pago" con tono ámbar a menos de 1 h. */
export function FundingCountdown({ order, className = '' }: { order: Order; className?: string }) {
  const now = useNowMs()
  const secs = secondsToFunding(order, now)
  if (secs === null) return null
  const urgent = secs < 3600
  return (
    <span
      className={`inline-flex items-center gap-1.5 font-bold ${urgent ? 'text-pendiente' : 'text-ink-muted'} ${className}`}
    >
      <Hourglass className="h-3.5 w-3.5 shrink-0" aria-hidden />
      {secs === 0
        ? 'El plazo para juntar el pago venció'
        : `${secs < 60 ? 'Queda' : 'Quedan'} ${formatRemaining(secs)} para juntar el pago`}
    </span>
  )
}

/** Chip pequeño del estado del contrato. */
export function ContractStatusChip({ status }: { status?: ContractStatus | null }) {
  if (!status) return null
  const map: Record<ContractStatus, { text: string; tone: 'slate' | 'amber' | 'emerald' | 'rose' }> = {
    pendiente_firma: { text: 'Sin firmar', tone: 'slate' },
    firmado_pendiente_pago: { text: 'Firmado · falta pagar', tone: 'amber' },
    vigente: { text: 'Contrato vigente', tone: 'emerald' },
    cancelado: { text: 'Cancelado', tone: 'rose' },
  }
  const { text, tone } = map[status]
  return <StatusBadge tone={tone}>{text}</StatusBadge>
}

/**
 * ¿Cuándo la quieres? El organizador elige "en cuanto se complete el pago" o una fecha entre
 * dentro de 1 h y 7 días (PUT /schedule). Los demás solo ven lo elegido; con `locked` también el organizador.
 */
export function ScheduleChooser({
  order,
  isOrganizer,
  locked,
  onChanged,
  onError,
}: {
  order: Order
  isOrganizer: boolean
  locked: boolean
  onChanged: (o: Order) => void
  onError: (msg: string) => void
}) {
  const { request } = useApi()
  const scheduled = order.delivery_mode === 'scheduled'
  const [pick, setPick] = useState<'asap' | 'scheduled'>(scheduled ? 'scheduled' : 'asap')
  const [value, setValue] = useState(() =>
    order.scheduled_at ? toLocalInput(new Date(order.scheduled_at)) : '',
  )
  const [saving, setSaving] = useState(false)
  // Rango válido: ahora + 1 h … ahora + 7 d.
  const tick = useNowMs(30000)
  const range = { min: toLocalInput(new Date(tick + 3600_000)), max: toLocalInput(new Date(tick + 7 * 86400_000)) }

  if (!isOrganizer || locked) {
    return (
      <p className="flex items-center gap-2 text-xs text-ink-muted">
        <CalendarClock className="h-4 w-4 shrink-0 text-turquesa-600" aria-hidden />
        <span>
          Entrega: <strong className="text-ink">{deliveryLabel(order)}</strong>
        </span>
      </p>
    )
  }

  async function save(body: Parameters<typeof setOrderSchedule>[2]) {
    setSaving(true)
    try {
      onChanged(await setOrderSchedule(request, order.id, body))
    } catch (err) {
      onError(fundingErrorMessage(err, 'No se pudo cambiar el horario.'))
    } finally {
      setSaving(false)
    }
  }

  const valueOk = value !== '' && value >= range.min && value <= range.max
  const unchanged =
    scheduled && order.scheduled_at != null && value === toLocalInput(new Date(order.scheduled_at))

  return (
    <fieldset className="space-y-1.5">
      <legend className="etiqueta text-ink-muted">¿Cuándo la quieres?</legend>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Cuándo entregar">
        {(
          [
            ['asap', 'En cuanto se complete el pago', Zap],
            ['scheduled', 'Programar', CalendarClock],
          ] as const
        ).map(([val, label, Icon]) => (
          <button
            key={val}
            type="button"
            role="radio"
            aria-checked={pick === val}
            disabled={saving}
            onClick={() => {
              setPick(val)
              if (val === 'asap' && scheduled) void save({ mode: 'asap' })
            }}
            className={`flex min-h-11 items-center gap-2 rounded-xl border px-3 py-2 text-left text-sm font-bold lg:min-h-9 lg:py-1.5 ${
              pick === val
                ? 'border-turquesa-600 bg-turquesa-100/60 text-ink ring-2 ring-turquesa-600/20'
                : 'border-line bg-surface-raised text-ink-muted'
            }`}
          >
            <Icon className="h-4 w-4 shrink-0 text-turquesa-600" aria-hidden />
            {label}
          </button>
        ))}
      </div>
      {pick === 'scheduled' && (
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <label htmlFor="sched-dt" className="block text-xs font-semibold text-ink-muted">
              Fecha y hora de entrega
            </label>
            <input
              id="sched-dt"
              type="datetime-local"
              min={range.min}
              max={range.max}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              className="mt-1 min-h-11 rounded-xl border border-line-strong bg-surface-raised px-3 py-2 text-sm font-bold"
            />
          </div>
          <button
            type="button"
            disabled={saving || !valueOk || unchanged}
            onClick={() => void save({ mode: 'scheduled', scheduled_at: new Date(value).toISOString() })}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-turquesa-600 px-3 py-2 text-xs font-bold text-turquesa-700 hover:bg-turquesa-100 disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <CheckCircle2 className="h-4 w-4" aria-hidden />}
            {unchanged ? 'Horario guardado' : 'Guardar horario'}
          </button>
          <p className="basis-full nota text-ink-subtle">Entre dentro de 1 hora y 7 días. Puedes cambiarlo hasta que la pipa salga.</p>
        </div>
      )}
    </fieldset>
  )
}

/** Pedido cancelado porque no se juntó el pago a tiempo: sin sanciones y con reembolso. */
export function FundingExpiredCard({ me }: { me?: Member }) {
  const refunded = me?.payment_status === 'refunded' || me?.refund_status === 'hecho'
  const paidMine = me?.payment_status === 'confirmed' || (me?.refund_due ?? 0) > 0
  return (
    <section className="rounded-2xl border border-line bg-surface-raised p-4">
      <div className="flex items-center gap-2">
        <Ban className="h-4 w-4 text-ink-muted" aria-hidden />
        <h2 className="titulo-md text-ink">Pedido cancelado</h2>
      </div>
      <p className="mt-2 text-sm text-ink-muted">
        No se juntó el pago a tiempo. Nadie fue sancionado y se devuelve lo pagado.
      </p>
      {(refunded || paidMine) && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-surface p-2.5 text-xs">
          <span>
            Tu reembolso
            {me?.refund_due ? (
              <>
                : <strong>{mxn(me.refund_due)}</strong>
              </>
            ) : null}
          </span>
          <StatusBadge tone={refunded ? 'emerald' : 'amber'}>{refunded ? 'Reembolsado' : 'Pendiente de devolución'}</StatusBadge>
        </div>
      )}
      {!refunded && !paidMine && <p className="mt-2 text-xs text-ink-subtle">No pagaste nada, así que no hay nada que devolver.</p>}
      <Link
        to="/pedir"
        className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-turquesa-600 px-4 py-3 text-sm font-bold text-white hover:bg-turquesa-700 sm:w-auto"
      >
        <RotateCcw className="h-4 w-4" aria-hidden />
        Pedir de nuevo
      </Link>
    </section>
  )
}
