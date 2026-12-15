import { Droplets } from 'lucide-react'
import { useState } from 'react'
import { updateMyLiters, useApi } from '../../api'
import type { Member, Order } from '../../types'
import { mxn } from '../../lib/format'

const CHIPS = [500, 1000, 2500, 5000, 10000]

/** "¿Cuántos litros necesitas?": edita MIS litros (PATCH /members/me). */
export function MyLitersCard({
  order,
  member,
  onSaved,
}: {
  order: Order
  member: Member
  onSaved: (o: Order) => void
}) {
  const { request } = useApi()
  const [draft, setDraft] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [ok, setOk] = useState(false)

  const editable = ['confirmed', 'offer_ready', 'no_offer'].includes(order.status)
  const paid = member.payment_status === 'confirmed'
  const locked = Boolean(order.contract_signed)
  const canEdit = editable && !paid && !locked

  const value = draft ?? member.liters
  const dirty = value !== member.liters
  // Monto real: solo cuando el servidor ya lo calculó (con pipa elegida y tus litros guardados).
  const realShare = order.offer && member.amount_mxn > 0 ? member.amount_mxn : null

  async function save() {
    setSaving(true)
    setError(null)
    setOk(false)
    try {
      onSaved(await updateMyLiters(request, order.id, Math.round(value)))
      setDraft(null)
      setOk(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudieron guardar tus litros.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="rounded-2xl border border-line bg-surface-raised p-4 shadow-2xs">
      <div className="flex items-center gap-2">
        <Droplets className="h-4 w-4 text-turquesa-600" aria-hidden />
        <h2 className="titulo-md text-ink">¿Cuántos litros necesitas?</h2>
      </div>

      {canEdit ? (
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Litros sugeridos">
            {CHIPS.map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={value === n}
                onClick={() => setDraft(n)}
                className={`min-h-11 rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
                  value === n
                    ? 'bg-turquesa-600 text-white'
                    : 'bg-surface-sunken text-ink-muted ring-1 ring-line hover:bg-azul-cielo-100'
                }`}
              >
                {n.toLocaleString('es-MX')}
              </button>
            ))}
          </div>
          <div>
            <label htmlFor="mis-litros" className="etiqueta text-ink-muted">
              Mis litros
            </label>
            <input
              id="mis-litros"
              type="number"
              min={100}
              step={100}
              value={value || ''}
              onChange={(e) => setDraft(Math.max(0, Number(e.target.value) || 0))}
              className="min-h-11 mt-1 w-full rounded-xl border border-line-strong bg-surface-raised px-3 py-2.5 text-base font-extrabold"
            />
          </div>

          {realShare !== null && !dirty && (
            <p className="rounded-xl bg-turquesa-100 px-3 py-2 text-sm text-ink">
              Tu parte: <strong className="cifra-md">${mxn(realShare)}</strong>
              <span className="text-ink-muted"> por {member.liters.toLocaleString('es-MX')} L</span>
            </p>
          )}

          {error && (
            <p role="alert" className="text-xs font-semibold text-error">
              {error}
            </p>
          )}
          {ok && !dirty && (
            <p role="status" className="text-xs font-semibold text-aceptado">
              Listo, actualizamos tus litros.
            </p>
          )}
          <button
            type="button"
            disabled={!dirty || value < 100 || saving}
            onClick={() => void save()}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-turquesa-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-turquesa-700 disabled:opacity-50"
          >
            {saving ? 'Guardando...' : 'Guardar mis litros'}
          </button>
          {dirty && order.offer && (
            <p className="nota text-ink-subtle">
              Al guardar tus litros el servidor recalcula tu parte y la pipa debe volver a aceptar.
            </p>
          )}
        </div>
      ) : (
        <p className="mt-2 text-sm text-ink-muted">
          Tus litros: <strong>{member.liters.toLocaleString('es-MX')} L</strong>
          {realShare !== null && (
            <>
              {' '}
              · Tu parte: <strong>${mxn(realShare)}</strong>
            </>
          )}
          .{' '}
          {order.status === 'cancelled'
            ? 'El pedido se canceló, así que ya no se puede editar.'
            : locked
            ? 'Ya hay un contrato firmado: el precio y los litros no se pueden cambiar.'
            : paid
              ? 'Ya pagaste, así que ya no se pueden cambiar.'
              : 'El pedido ya no se puede editar.'}
        </p>
      )}
    </section>
  )
}
