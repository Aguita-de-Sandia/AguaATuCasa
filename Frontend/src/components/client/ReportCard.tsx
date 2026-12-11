import { AlertTriangle, Mail } from 'lucide-react'
import { useState } from 'react'
import { ApiError, reportOrder, useApi } from '../../api'
import type { Order, ReportCategory, ReportResponse } from '../../types'
import { StatusBadge } from '../StatusBadge'

const REPORT_CATEGORIES: { value: ReportCategory; label: string }[] = [
  { value: 'calidad_agua', label: 'Calidad del agua' },
  { value: 'no_llego', label: 'La pipa no llegó' },
  { value: 'litros_incompletos', label: 'Litros incompletos' },
  { value: 'cobro_indebido', label: 'Cobro indebido' },
  { value: 'trato', label: 'Trato del conductor' },
  { value: 'otro', label: 'Otro' },
]

const STATUS_LABEL = {
  pendiente: 'Pendiente de verificación',
  verificado: 'Verificado por soporte',
  descartado: 'Descartado',
} as const

const SUPPORT_EMAIL = 'holahihola5@gmail.com'

/** Reportar un problema con la pipa (POST /api/orders/:id/report). */
export function ReportCard({ order, onReported }: { order: Order; onReported: () => void }) {
  const { request } = useApi()
  const [open, setOpen] = useState(false)
  const [category, setCategory] = useState<ReportCategory>('calidad_agua')
  const [description, setDescription] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<ReportResponse | null>(null)

  const mine = order.my_report
  if (!order.can_report && !mine && !result) return null

  async function submit() {
    setSending(true)
    setError(null)
    try {
      const res = await reportOrder(request, order.id, {
        category,
        description: description.trim() || undefined,
      })
      setResult(res)
      setOpen(false)
      onReported()
    } catch (err) {
      if (err instanceof ApiError && err.code === 'already_reported') {
        setError('Ya enviaste un reporte de este pedido.')
      } else if (err instanceof ApiError && err.code === 'payment_required') {
        setError('Solo puede reportar un hogar que ya pagó su parte.')
      } else {
        setError(err instanceof Error ? err.message : 'No se pudo enviar el reporte.')
      }
    } finally {
      setSending(false)
    }
  }

  if (result) {
    return (
      <section aria-live="polite" className="rounded-2xl border border-aceptado/30 bg-aceptado/10 p-4">
        <h2 className="titulo-md text-ink">Recibimos tu reporte</h2>
        <p className="mt-1 text-sm text-ink">
          Tu folio es <strong className="font-mono">{result.report.folio}</strong>.
        </p>
        <p className="mt-1 text-xs text-ink-muted">
          El equipo de soporte ({result.support.email}) lo va a verificar, a veces con una visita para medir
          el agua, antes de que cuente contra la pipa. Si quieres, mándanos fotos o más detalles por correo.
        </p>
        <a
          href={result.support.mailto}
          className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-turquesa-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-turquesa-700"
        >
          <Mail className="h-4 w-4" aria-hidden />
          Escribir a soporte
        </a>
      </section>
    )
  }

  if (mine) {
    const tone = mine.status === 'verificado' ? 'emerald' : mine.status === 'descartado' ? 'slate' : 'amber'
    return (
      <section className="rounded-2xl border border-line bg-surface-raised p-4 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="titulo-md text-ink">Tu reporte</h2>
          <StatusBadge tone={tone}>{STATUS_LABEL[mine.status]}</StatusBadge>
        </div>
        <p className="mt-1 text-xs text-ink-muted">
          Folio <strong className="font-mono">{mine.folio}</strong> ·{' '}
          {REPORT_CATEGORIES.find((c) => c.value === mine.category)?.label ?? mine.category}. Dudas:{' '}
          <a className="font-semibold text-turquesa-700 underline" href={`mailto:${SUPPORT_EMAIL}`}>
            {SUPPORT_EMAIL}
          </a>
        </p>
      </section>
    )
  }

  return (
    <section className="rounded-2xl border border-line bg-surface-raised p-4 shadow-2xs">
      {!open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-error/30 bg-surface-raised px-4 py-2.5 text-xs font-bold text-error hover:bg-error/10"
        >
          <AlertTriangle className="h-4 w-4" aria-hidden />
          Reportar un problema
        </button>
      ) : (
        <div className="space-y-3">
          <h2 className="titulo-md text-ink">Reportar un problema</h2>
          <div>
            <label htmlFor="rep-cat" className="etiqueta text-ink-muted">
              ¿Qué pasó?
            </label>
            <select
              id="rep-cat"
              value={category}
              onChange={(e) => setCategory(e.target.value as ReportCategory)}
              className="min-h-11 mt-1 w-full rounded-xl border border-line-strong bg-surface-raised px-3 py-2.5"
            >
              {REPORT_CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="rep-desc" className="etiqueta text-ink-muted">
              Cuéntanos qué pasó (opcional)
            </label>
            <textarea
              id="rep-desc"
              rows={3}
              maxLength={1000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="min-h-11 mt-1 w-full resize-none rounded-xl border border-line-strong bg-surface-raised px-3 py-2.5"
            />
          </div>
          <p className="nota text-ink-subtle">
            Soporte revisa cada reporte (a veces con una visita) antes de que afecte a la pipa.
          </p>
          {error && (
            <p role="alert" className="text-xs font-semibold text-error">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              disabled={sending}
              onClick={() => void submit()}
              className="rounded-xl bg-error px-4 py-2.5 text-xs font-bold text-white hover:bg-error/90 disabled:opacity-50"
            >
              {sending ? 'Enviando...' : 'Enviar reporte'}
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-xl border border-line px-4 py-2.5 text-xs font-bold text-ink-muted hover:bg-surface-sunken"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}
    </section>
  )
}
