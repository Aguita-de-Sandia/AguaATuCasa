import { Bot, RotateCcw, Send } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useProviderAgentChat } from '../../hooks/useProviderAgentChat'
import { SectionFrame } from '../SectionFrame'

export function AgenteSection() {
  const chat = useProviderAgentChat()
  const [text, setText] = useState('')
  const endRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' })
  }, [chat.turns.length, chat.sending])

  function submit(message: string) {
    if (!message.trim() || chat.sending) return
    setText('')
    void chat.send(message)
  }

  return (
    <SectionFrame
      title="Agente"
      subtitle="Te aconseja con tus cifras reales. No cambia nada por ti."
      actions={
        <button
          type="button"
          onClick={chat.reset}
          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-turquesa-700 hover:bg-turquesa-100"
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden />
          Nueva conversación
        </button>
      }
    >
      <div className="flex min-h-[28rem] flex-1 flex-col rounded-2xl border border-line bg-surface-raised shadow-2xs md:min-h-0">
        <div
          role="log"
          aria-live="polite"
          aria-label="Conversación con el agente"
          className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-4"
        >
          {chat.turns.map((m, i) => (
            <div key={i} className={`flex ${m.role === 'agent' ? 'justify-start' : 'justify-end'}`}>
              {m.role === 'agent' && (
                <span className="mr-2 mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-turquesa-600 text-white">
                  <Bot className="h-4 w-4" aria-hidden />
                </span>
              )}
              <p
                className={`max-w-[85%] whitespace-pre-line rounded-2xl px-3.5 py-2 text-sm @3xl:max-w-[70%] ${
                  m.role === 'agent'
                    ? 'rounded-tl-sm bg-surface-sunken text-ink'
                    : 'rounded-tr-sm bg-turquesa-600 text-white'
                }`}
              >
                {m.text}
              </p>
            </div>
          ))}
          {chat.sending && <p className="nota text-ink-subtle">El agente está escribiendo...</p>}
          <div ref={endRef} />
        </div>

        {chat.error && (
          <p role="alert" className="mx-4 mb-2 rounded-xl border border-error/30 bg-error/10 px-3 py-2 text-xs font-semibold text-error">
            {chat.error}
          </p>
        )}

        <div className="space-y-2 border-t border-line p-3">
          <div className="flex flex-wrap gap-1.5">
            {chat.suggestions.map((s) => (
              <button
                key={s}
                type="button"
                disabled={chat.sending}
                onClick={() => submit(s)}
                className="rounded-full bg-surface-sunken px-3 py-1 text-xs font-semibold text-ink-muted ring-1 ring-line hover:bg-azul-cielo-100 disabled:opacity-50"
              >
                {s}
              </button>
            ))}
          </div>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              submit(text)
            }}
          >
            <input
              type="text"
              value={text}
              maxLength={600}
              onChange={(e) => setText(e.target.value)}
              placeholder="Pregúntale al agente..."
              aria-label="Tu pregunta al agente"
              className="min-w-0 flex-1 rounded-xl border border-line-strong bg-surface-raised px-3 py-2"
            />
            <button
              type="submit"
              disabled={chat.sending || !text.trim()}
              aria-label="Enviar pregunta"
              className="inline-flex items-center gap-1.5 rounded-xl bg-turquesa-600 px-4 py-2 text-sm font-bold text-white hover:bg-turquesa-700 disabled:opacity-50"
            >
              <Send className="h-4 w-4" aria-hidden />
              <span className="hidden sm:inline">Enviar</span>
            </button>
          </form>
        </div>
      </div>
    </SectionFrame>
  )
}
