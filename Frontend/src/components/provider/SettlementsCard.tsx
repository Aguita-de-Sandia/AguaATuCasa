import { useId, useState } from 'react'
import { fechaCorta, mxn, type Settlement, type SettlementStatus } from '../../api/provider'
import { useProviderSettlements } from '../../hooks/useProviderSettlements'
import { StatusBadge } from '../StatusBadge'

type Tone = 'slate' | 'emerald' | 'amber' | 'rose'

const STATUS: Record<SettlementStatus, { label: string; tone: Tone }> = {
  pendiente: { label: 'Pendiente', tone: 'amber' },
  reportada: { label: 'Reportada, en revisión', tone: 'slate' },
  pagada: { label: 'Pagada', tone: 'emerald' },
  condonada: { label: 'Condonada', tone: 'slate' },
}

function ReportForm({ s, onReport }: { s: Settlement; onReport: (id: number, ref: string) => Promise<void> }) {
  const [open, setOpen] = useState(false)
  const [ref, setRef] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const id = useId()

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-lg bg-turquesa-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-turquesa-700"
      >
        {s.status === 'reportada' ? 'Corregir mi folio' : 'Ya pagué'}
      </button>
    )
  }
  async function submit() {
    setBusy(true)
    setError(null)
    try {
      await onReport(s.id, ref.trim())
      setOpen(false)
      setRef('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo enviar tu reporte.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <form
      className="space-y-1.5"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <label htmlFor={id} className="block text-[11px] font-bold text-ink-muted">
        Folio o clave de rastreo de tu pago
      </label>
      <div className="flex flex-wrap gap-2">
        <input
          id={id}
          type="text"
          required
          minLength={4}
          maxLength={80}
          value={ref}
          onChange={(e) => setRef(e.target.value)}
          className="min-w-0 flex-1 rounded-lg border border-line-strong bg-surface-raised px-2.5 py-1.5 text-xs"
        />
        <button
          type="submit"
          disabled={busy || ref.trim().length < 4}
          className="rounded-lg bg-turquesa-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-turquesa-700 disabled:opacity-50"
        >
          {busy ? 'Enviando...' : 'Enviar'}
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="rounded-lg border border-line px-3 py-1.5 text-xs font-bold text-ink-muted hover:bg-surface-sunken"
        >
          Cancelar
        </button>
      </div>
      {error && (
        <p role="alert" className="text-[11px] font-semibold text-error">
          {error}
        </p>
      )}
    </form>
  )
}

/** Liquidación semanal con la plataforma: comisión + amonestaciones, estado, cómo pagar y "Ya pagué". */
export function SettlementsCard() {
  const { data, error, loading, report } = useProviderSettlements()

  return (
    <section
      aria-label="Liquidaciones"
      className="space-y-3 rounded-2xl border border-line bg-surface-raised p-4 shadow-2xs"
    >
      <h2 className="titulo-md text-ink">Liquidaciones</h2>
      {error && !data && (
        <p className="rounded-xl border border-error/30 bg-error/10 px-3 py-2 text-xs font-semibold text-error">{error}</p>
      )}
      {loading && !data && <p className="text-sm text-ink-subtle">Cargando...</p>}

      {data && (
        <>
          {data.suspension && (
            <p role="alert" className="rounded-xl border border-error/40 bg-error/10 px-3 py-2 text-xs font-semibold text-error">
              {data.suspension.message}
            </p>
          )}
          <div className="rounded-xl bg-surface p-3 text-xs text-ink">
            <p className="font-bold">Cómo pagar</p>
            <p className="mt-0.5 text-ink-muted">
              {data.payment.clabe ? (
                <>
                  Transfiere por SPEI o CoDi a la CLABE <strong className="text-ink">{data.payment.clabe}</strong> y
                  reporta aquí tu folio o clave de rastreo. Soporte lo verifica.
                </>
              ) : (
                data.payment.instructions
              )}
            </p>
            <p className="mt-1 text-ink-subtle">
              Cada semana (lunes a domingo) pagas tu comisión de 6 % + IVA y tus amonestaciones. Tienes 7 días para
              pagar; si vence sin pagarse, no recibes solicitudes nuevas.
            </p>
          </div>

          {data.settlements.length === 0 ? (
            <p className="text-sm text-ink-muted">Aún no tienes liquidaciones. Se generan al cerrar cada semana.</p>
          ) : (
            <ul className="space-y-2">
              {data.settlements.map((s) => {
                const st = STATUS[s.status]
                const open = s.status === 'pendiente' || s.status === 'reportada'
                return (
                  <li key={s.id} className="space-y-1.5 rounded-xl border border-line p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-bold text-ink">
                        {fechaCorta(s.period_start)} a {fechaCorta(s.period_end)}
                      </p>
                      <StatusBadge tone={s.overdue ? 'rose' : st.tone}>{s.overdue ? 'Vencida' : st.label}</StatusBadge>
                    </div>
                    <p className="cifra-md text-ink">{mxn(s.total)}</p>
                    <p className="text-ink-muted">
                      Comisión {mxn(s.commission + s.commission_iva)}
                      {s.penalties > 0 ? ` · Amonestaciones ${mxn(s.penalties)}` : ''}
                    </p>
                    {open && (
                      <p className={s.overdue ? 'font-bold text-error' : 'text-ink-muted'}>
                        Vence el {fechaCorta(s.due_at)}
                        {!s.overdue && s.days_left !== null && s.days_left <= 2 ? ' (muy pronto)' : ''}
                      </p>
                    )}
                    {s.reference && <p className="text-ink-subtle">Folio reportado: {s.reference}</p>}
                    {s.status === 'pagada' && s.paid_at && <p className="text-aceptado">Pagada el {fechaCorta(s.paid_at)}</p>}
                    {open && <ReportForm s={s} onReport={report} />}
                  </li>
                )
              })}
            </ul>
          )}
        </>
      )}
    </section>
  )
}
