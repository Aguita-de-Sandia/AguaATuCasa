import { Bot, CheckCircle2, Send, Sparkles } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useApi } from '../api'
import type { InterviewState } from '../types'

const HINTS: Record<string, string[]> = {
  price_per_liter: ['$0.22 por litro', 'Como 200 pesos la de mil', '$0.25 por litro'],
  price_per_km: ['$10 por km', '12 pesos por kilómetro', 'No cobro por distancia'],
  years_active: ['2 años', '5 años', 'Más de 10 años'],
  work_days: ['De lunes a sábado', 'Lunes a viernes', 'Todos los días'],
  work_hours: ['De 7 a 7', 'De 8 a 6', '24 horas'],
  capacity_l: ['10,000 litros, zona Iztapalapa', '5,000 litros, zona Coyoacán'],
  zone: ['10,000 litros, zona Iztapalapa', '5,000 litros, zona Coyoacán'],
}

const mxn = (n: number) => n.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function ProviderInterviewPage() {
  const { request } = useApi()
  const [state, setState] = useState<InterviewState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const endRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let cancelled = false
    async function init() {
      try {
        let s = await request<InterviewState>('/api/provider/interview')
        // Sin mensajes todavía: el primer POST vacío trae la primera pregunta.
        if (s.status !== 'done' && (s.messages ?? []).length === 0) {
          s = await request<InterviewState>('/api/provider/interview', { method: 'POST', body: {} })
        }
        if (!cancelled) setState(s)
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'No se pudo abrir la entrevista.')
      }
    }
    void init()
    return () => {
      cancelled = true
    }
  }, [request])

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [state?.messages.length, sending])

  async function send(message: string) {
    const clean = message.trim()
    if (!clean || sending || !state || state.status === 'done') return
    setSending(true)
    setError(null)
    // Se muestra de inmediato; la respuesta del servidor reemplaza el historial.
    setState({ ...state, messages: [...state.messages, { role: 'provider', text: clean }] })
    setText('')
    try {
      const next = await request<InterviewState>('/api/provider/interview', {
        method: 'POST',
        body: { message: clean },
      })
      setState(next)
    } catch (err) {
      setState(state)
      setText(clean)
      setError(err instanceof Error ? err.message : 'No se pudo enviar tu respuesta.')
    } finally {
      setSending(false)
    }
  }

  async function restart() {
    setError(null)
    try {
      setState(
        await request<InterviewState>('/api/provider/interview', { method: 'POST', body: { reset: true } }),
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo reiniciar la entrevista.')
    }
  }

  const done = state?.status === 'done'
  const hints = (state?.next_key && HINTS[state.next_key]) || []

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-3 pb-4 lg:h-full">
      <div>
        <h1 className="titulo-xl text-ink">Define tu tarifa con el agente</h1>
        <p className="mt-1 text-sm text-ink-muted">
          Contéstale como le hablarías a un cliente. El agente ajusta tu precio al mercado de tu zona y a tu
          nivel.
        </p>
      </div>

      <section
        className="flex h-[52dvh] flex-col rounded-2xl border border-line bg-surface-raised shadow-2xs lg:h-auto lg:min-h-0 lg:flex-1"
        aria-label="Conversación con el agente"
      >
        <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-4" aria-live="polite">
          {!state && !error && <p className="text-sm text-ink-subtle">Conectando con el agente...</p>}
          {state?.messages.map((m, i) => (
            <div key={i} className={`flex ${m.role === 'agent' ? 'justify-start' : 'justify-end'}`}>
              {m.role === 'agent' && (
                <span className="mr-2 mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-turquesa-600 text-white">
                  <Bot className="h-4 w-4" aria-hidden />
                </span>
              )}
              <p
                className={`max-w-[80%] rounded-2xl px-3.5 py-2 text-sm ${
                  m.role === 'agent'
                    ? 'rounded-tl-sm bg-surface-sunken text-ink'
                    : 'rounded-tr-sm bg-turquesa-600 text-white'
                }`}
              >
                {m.text}
              </p>
            </div>
          ))}
          {sending && <p className="nota text-ink-subtle">El agente está escribiendo...</p>}
          <div ref={endRef} />
        </div>

        {state?.pricing && done && (
          <div className="mx-4 mb-3 rounded-2xl border border-turquesa-400/40 bg-turquesa-100/70 p-4">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-turquesa-700" aria-hidden />
              <h2 className="titulo-md text-ink">Tu tarifa quedó así</h2>
            </div>
            <dl className="mt-2 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
              {[
                ['Por 1,000 L', state.pricing.price_per_1000],
                ['Por km', state.pricing.price_per_km],
                ['Servicio fijo', state.pricing.fixed_fee],
                ['Mínimo', state.pricing.min_total],
              ].map(([label, v]) => (
                <div key={label as string} className="rounded-xl bg-surface-raised p-2.5">
                  <dt className="nota text-ink-subtle">{label}</dt>
                  <dd className="cifra-md text-ink">${mxn(v as number)}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-2 text-xs text-ink-muted">{state.pricing.explanation}</p>
            <Link
              to="/proveedor"
              className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-turquesa-600 px-4 py-2 text-xs font-bold text-white hover:bg-turquesa-700"
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden />
              Ver mis pedidos
            </Link>
            <button
              type="button"
              onClick={() => void restart()}
              className="mt-3 ml-2 inline-flex items-center gap-1.5 rounded-xl border border-turquesa-400/60 bg-surface-raised px-4 py-2 text-xs font-bold text-turquesa-800 hover:bg-turquesa-100"
            >
              Rehacer entrevista
            </button>
          </div>
        )}

        {error && (
          <p className="mx-4 mb-2 rounded-xl border border-error/30 bg-error/10 px-3 py-2 text-xs font-semibold text-error">
            {error}
          </p>
        )}

        {!done && (
          <div className="space-y-2 border-t border-line p-3">
            {hints.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {hints.map((h) => (
                  <button
                    key={h}
                    type="button"
                    disabled={sending}
                    onClick={() => void send(h)}
                    className="rounded-full bg-surface-sunken px-3 py-1 text-xs font-semibold text-ink-muted ring-1 ring-line hover:bg-azul-cielo-100 disabled:opacity-50"
                  >
                    {h}
                  </button>
                ))}
              </div>
            )}
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                void send(text)
              }}
            >
              <input
                type="text"
                value={text}
                onChange={(e) => setText(e.target.value)}
                disabled={sending || !state}
                placeholder="Escribe tu respuesta..."
                aria-label="Tu respuesta"
                className="min-w-0 flex-1 rounded-xl border border-line-strong bg-surface-raised px-3 py-2"
              />
              <button
                type="submit"
                disabled={sending || !text.trim()}
                aria-label="Enviar respuesta"
                className="inline-flex items-center gap-1.5 rounded-xl bg-turquesa-600 px-4 py-2 text-sm font-bold text-white hover:bg-turquesa-700 disabled:opacity-50"
              >
                <Send className="h-4 w-4" aria-hidden />
                <span className="hidden sm:inline">Enviar</span>
              </button>
            </form>
            <Link to="/proveedor" className="inline-block nota font-semibold text-turquesa-700 hover:underline">
              Hacerlo más tarde
            </Link>
          </div>
        )}
      </section>
    </div>
  )
}
