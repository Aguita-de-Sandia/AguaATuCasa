import { useCallback, useEffect, useRef, useState } from 'react'
import { useApi } from '../api'
import { chatWithAgent, type AgentTurn } from '../api/provider'

const KEY = 'aguaencasa_provider_agent_chat'

export const DEFAULT_SUGGESTIONS = [
  '¿Mi precio está bien?',
  '¿Cuánto IVA e ISR me toca?',
  '¿Cómo subo mi calificación?',
  '¿Qué pasa si cancelo?',
]

const GREETING: AgentTurn = {
  role: 'agent',
  text: 'Hola, soy tu agente. Puedo aconsejarte sobre tu tarifa, el clima, impuestos, tu reputación, tus pedidos y las cancelaciones. No cambio nada por ti: solo te oriento.',
}

interface Saved {
  turns: AgentTurn[]
  suggestions: string[]
}

function load(): Saved {
  try {
    const raw = sessionStorage.getItem(KEY)
    if (raw) {
      const s = JSON.parse(raw) as Saved
      if (Array.isArray(s.turns) && s.turns.length > 0) return s
    }
  } catch {
    // sessionStorage no disponible o dañado: se empieza de cero
  }
  return { turns: [GREETING], suggestions: DEFAULT_SUGGESTIONS }
}

/** Chat del pipero con el agente (POST /api/provider/agent/chat). Historial en estado + sessionStorage. */
export function useProviderAgentChat() {
  const { request } = useApi()
  const [saved, setSaved] = useState<Saved>(load)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const turnsRef = useRef(saved.turns)

  useEffect(() => {
    turnsRef.current = saved.turns
    try {
      sessionStorage.setItem(KEY, JSON.stringify(saved))
    } catch {
      // sin persistencia; el chat sigue funcionando
    }
  }, [saved])

  const send = useCallback(
    async (text: string) => {
      const message = text.trim().slice(0, 600)
      if (!message || sending) return
      const history = turnsRef.current.slice(1) // sin el saludo local
      const withUser = [...turnsRef.current, { role: 'user', text: message } as AgentTurn]
      setSaved((s) => ({ ...s, turns: withUser }))
      setSending(true)
      setError(null)
      try {
        const r = await chatWithAgent(request, message, history)
        setSaved({
          turns: [...withUser, { role: 'agent', text: r.reply }],
          suggestions: r.suggestions?.length ? r.suggestions : DEFAULT_SUGGESTIONS,
        })
      } catch (err) {
        setError(err instanceof Error ? err.message : 'El agente no pudo responder. Intenta de nuevo.')
      } finally {
        setSending(false)
      }
    },
    [request, sending],
  )

  const reset = useCallback(() => {
    setError(null)
    setSaved({ turns: [GREETING], suggestions: DEFAULT_SUGGESTIONS })
  }, [])

  return { turns: saved.turns, suggestions: saved.suggestions, sending, error, send, reset }
}
