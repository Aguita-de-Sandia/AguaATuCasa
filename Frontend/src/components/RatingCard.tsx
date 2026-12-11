import { Star } from 'lucide-react'
import { useState } from 'react'
import { useApi } from '../api'
import { StarsInput } from './map/Stars'

/** Calificación estilo DiDi al terminar el pedido (POST /api/orders/:id/rate). */
export function RatingCard({
  orderId,
  providerName,
  myRating,
  canRate,
  onRated,
}: {
  orderId: string
  providerName: string
  myRating: number | null | undefined
  canRate: boolean
  onRated: () => Promise<void> | void
}) {
  const { request } = useApi()
  const [stars, setStars] = useState(0)
  const [comment, setComment] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (myRating) {
    return (
      <section className="flex items-center gap-2 rounded-2xl border border-line bg-surface-raised px-4 py-3 shadow-2xs">
        <Star className="h-5 w-5 fill-ambar-500 text-ambar-500" aria-hidden />
        <p className="text-sm text-ink">
          Tu calificación para <strong>{providerName}</strong>: <strong>{myRating} de 5</strong>. ¡Gracias!
        </p>
      </section>
    )
  }
  if (!canRate) return null

  async function submit() {
    if (stars < 1) return
    setSending(true)
    setError(null)
    try {
      await request(`/api/orders/${orderId}/rate`, {
        method: 'POST',
        body: { stars, comment: comment.trim() || undefined },
      })
      await onRated()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo enviar tu calificación.')
    } finally {
      setSending(false)
    }
  }

  return (
    <section className="rounded-2xl border border-ambar-500/50 bg-ambar-50 p-4 shadow-2xs">
      <h2 className="titulo-md text-ink">¿Cómo te fue con {providerName}?</h2>
      <div className="mt-2">
        <StarsInput value={stars} onChange={setStars} disabled={sending} />
      </div>
      <label htmlFor="rate-comment" className="sr-only">
        Comentario (opcional)
      </label>
      <textarea
        id="rate-comment"
        rows={2}
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        placeholder="Cuéntanos más (opcional)"
        className="mt-3 w-full resize-none rounded-xl border border-line-strong bg-surface-raised px-3 py-2"
      />
      {error && <p className="mt-2 text-xs font-semibold text-error">{error}</p>}
      <button
        type="button"
        disabled={stars < 1 || sending}
        onClick={() => void submit()}
        className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-turquesa-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-turquesa-700 disabled:opacity-50"
      >
        {sending ? 'Enviando...' : 'Enviar calificación'}
      </button>
    </section>
  )
}
