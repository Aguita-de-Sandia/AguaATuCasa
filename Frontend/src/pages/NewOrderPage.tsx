import { Bot, CheckCircle2, Send } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useApi } from '../api'
import { ConfirmedLocationCard } from '../components/client/LocationFields'
import { LocationPicker } from '../components/client/LocationPicker'
import { StepIndicator } from '../components/client/StepIndicator'
import type { ConfirmedLocation } from '../lib/location'
import type { Order } from '../types'

const STEPS = ['Ubicación', 'Tu pedido', 'Revisar']

export function NewOrderPage() {
  const { request } = useApi()
  const navigate = useNavigate()

  const [loc, setLoc] = useState<ConfirmedLocation | null>(null)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [draftOrder, setDraftOrder] = useState<Order | null>(null)
  const [liters, setLiters] = useState(5000)
  const [zone, setZone] = useState('')
  const [schedule, setSchedule] = useState('')
  const [maxBudget, setMaxBudget] = useState(1000)

  async function handleSendPrompt(promptText: string) {
    const clean = promptText.trim()
    if (!clean || !loc) return
    setSending(true)
    setError(null)
    try {
      const created = await request<Order>('/api/orders', {
        method: 'POST',
        body: { text: clean, lat: loc?.lat, lng: loc?.lng, address: loc?.address },
      })
      setDraftOrder(created)
      setLiters(created.liters)
      setZone(created.zone)
      setSchedule(created.schedule)
      setMaxBudget(created.max_budget)
      setText('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo interpretar tu solicitud.')
    } finally {
      setSending(false)
    }
  }

  async function handleConfirm(e: React.FormEvent) {
    e.preventDefault()
    if (!draftOrder) return
    setConfirming(true)
    setError(null)
    try {
      const updated = await request<Order>(`/api/orders/${draftOrder.id}`, {
        method: 'PATCH',
        body: {
          liters,
          zone,
          schedule,
          max_budget: maxBudget,
        },
      })
      navigate(`/pedido/${updated.id}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al confirmar la ficha.')
    } finally {
      setConfirming(false)
    }
  }

  const step = !loc ? 0 : draftOrder ? 2 : 1

  return (
    <div className="mx-auto w-full min-w-0 max-w-2xl space-y-5">
      <div>
        <h1 className="titulo-xl text-ink">Pedido con el agente</h1>
        <p className="mt-1 text-sm text-ink-muted">
          Confirma dónde te entregamos, cuéntale al agente qué necesitas y revisa la ficha antes de seguir.
        </p>
      </div>

      <StepIndicator steps={STEPS} current={step} label="Pasos del pedido con el agente" />

      {error && (
        <div role="alert" className="rounded-xl border border-error/30 bg-error/10 px-4 py-3 text-xs font-semibold text-error">
          {error}
        </div>
      )}

      {/* Paso 1: ubicación confirmada (con el pedido ya creado ya no se puede mover) */}
      <section aria-labelledby="nuevo-ubicacion" className="space-y-3 rounded-2xl border border-line bg-surface-raised p-4 shadow-2xs">
        <h2 id="nuevo-ubicacion" className="titulo-md text-ink">
          1. ¿Dónde te entregamos?
        </h2>
        {draftOrder && loc ? (
          <ConfirmedLocationCard address={loc.address} />
        ) : (
          <LocationPicker value={loc} onChange={setLoc} />
        )}
      </section>

      {/* Paso 2: caja de chat (solo con la ubicación confirmada) */}
      {loc && !draftOrder && (
        <section aria-labelledby="nuevo-pedido" className="rounded-2xl border border-line bg-surface-raised p-4 shadow-2xs">
          <h2 id="nuevo-pedido" className="titulo-md mb-3 text-ink">
            2. Cuéntale al agente
          </h2>
          <div className="mb-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() =>
                void handleSendPrompt(
                  'Necesito 2,500 litros hoy en Iztapalapa de 4 a 7pm, máximo $1,000 entre las dos casas.',
                )
              }
              className="min-h-11 rounded-lg bg-turquesa-100 px-3 py-1.5 text-left text-xs font-semibold text-turquesa-700 hover:bg-turquesa-100"
            >
              Ejemplo: 2,500 L · máx $1,000 entre dos
            </button>
            <button
              type="button"
              onClick={() =>
                void handleSendPrompt('Necesito 5,000 litros hoy en Iztapalapa con presupuesto máximo de $450.')
              }
              className="min-h-11 rounded-lg bg-ambar-50 px-3 py-1.5 text-left text-xs font-semibold text-pendiente hover:bg-ambar-50"
            >
              Probar presupuesto bajo ($450)
            </button>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault()
              void handleSendPrompt(text)
            }}
            className="flex flex-col gap-2 min-[420px]:flex-row"
          >
            <label htmlFor="nuevo-texto" className="sr-only">
              Describe tu pedido
            </label>
            <input
              id="nuevo-texto"
              type="text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Ej. Necesito 2,500 litros hoy, máximo $1,000..."
              className="min-w-0 flex-1 rounded-xl border border-line bg-surface px-3.5 py-2.5 text-sm outline-none focus:border-turquesa-600 focus:bg-surface-raised"
            />
            <button
              type="submit"
              disabled={sending || !text.trim()}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-turquesa-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-turquesa-700 active:bg-turquesa-800 disabled:opacity-50"
            >
              <Send className="h-4 w-4" aria-hidden />
              {sending ? 'Leyendo...' : 'Enviar'}
            </button>
          </form>
        </section>
      )}

      {/* Paso 3: ficha interpretada, editable */}
      {draftOrder && (
        <section aria-labelledby="nuevo-ficha" className="rounded-2xl border border-turquesa-400/40 bg-surface-raised p-5 shadow-2xs">
          <div className="flex items-start gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-turquesa-100 text-turquesa-700">
              <Bot className="h-5 w-5" aria-hidden />
            </div>
            <div className="min-w-0 flex-1">
              <h2 id="nuevo-ficha" className="text-sm font-bold text-ink">
                3. Esto es lo que entendí de tu mensaje
              </h2>
              <p className="mt-0.5 break-words text-xs text-ink-subtle">
                “{draftOrder.raw_text}” — Revisa y corrige cualquier campo antes de confirmar.
              </p>
            </div>
          </div>

          <form onSubmit={(e) => void handleConfirm(e)} className="mt-4 space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="ficha-litros" className="block text-xs font-semibold text-ink-muted">
                  Litros totales
                </label>
                <input
                  id="ficha-litros"
                  type="number"
                  min={500}
                  step={500}
                  value={liters}
                  onChange={(e) => setLiters(Number(e.target.value) || 0)}
                  className="min-h-11 mt-1 w-full rounded-xl border border-line px-3 py-2.5 text-sm font-bold"
                />
              </div>

              <div>
                <label htmlFor="ficha-presupuesto" className="block text-xs font-semibold text-ink-muted">
                  Presupuesto máximo (MXN)
                </label>
                <input
                  id="ficha-presupuesto"
                  type="number"
                  min={100}
                  step={50}
                  value={maxBudget}
                  onChange={(e) => setMaxBudget(Number(e.target.value) || 0)}
                  className="min-h-11 mt-1 w-full rounded-xl border border-line px-3 py-2.5 text-sm font-bold text-aceptado"
                />
              </div>

              <div>
                <label htmlFor="ficha-zona" className="block text-xs font-semibold text-ink-muted">
                  Zona / Colonia
                </label>
                <input
                  id="ficha-zona"
                  type="text"
                  value={zone}
                  onChange={(e) => setZone(e.target.value)}
                  className="min-h-11 mt-1 w-full rounded-xl border border-line px-3 py-2.5 text-sm"
                />
              </div>

              <div>
                <label htmlFor="ficha-horario" className="block text-xs font-semibold text-ink-muted">
                  Horario
                </label>
                <input
                  id="ficha-horario"
                  type="text"
                  value={schedule}
                  onChange={(e) => setSchedule(e.target.value)}
                  className="min-h-11 mt-1 w-full rounded-xl border border-line px-3 py-2.5 text-sm"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={confirming}
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-turquesa-600 py-3 text-sm font-bold text-white hover:bg-turquesa-700 active:bg-turquesa-800 disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden />
              {confirming ? 'Confirmando...' : 'Confirmar ficha e ir al pedido'}
            </button>
          </form>
        </section>
      )}
    </div>
  )
}
