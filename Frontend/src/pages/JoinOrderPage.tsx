import { CheckCircle2, Droplets, MapPin, ShieldCheck, XCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useApi } from '../api'
import { ShareEstimate } from '../components/client/ShareEstimate'
import { StepIndicator } from '../components/client/StepIndicator'
import { MapBase } from '../components/map/MapBase'
import { PinLayer } from '../components/map/PinLayer'
import type { Order } from '../types'

const STEPS = ['Punto de entrega', 'Tus litros']

export function JoinOrderPage() {
  const { code } = useParams<{ code: string }>()
  const { request } = useApi()
  const navigate = useNavigate()

  const [preview, setPreview] = useState<Order | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [liters, setLiters] = useState(2500)
  const [placeOk, setPlaceOk] = useState(false)
  const [joining, setJoining] = useState(false)
  const [declined, setDeclined] = useState(false)

  useEffect(() => {
    async function loadPreview() {
      if (!code) return
      setLoading(true)
      try {
        const data = await request<Order>(`/api/orders/invite/${encodeURIComponent(code)}`)
        setPreview(data)
        setError(null)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'No encontramos esa invitación.')
      } finally {
        setLoading(false)
      }
    }
    void loadPreview()
  }, [code, request])

  async function handleJoin(e: React.FormEvent) {
    e.preventDefault()
    if (!code) return
    setJoining(true)
    setError(null)
    try {
      const updated = await request<Order>('/api/orders/join', {
        method: 'POST',
        body: {
          invite_code: code,
          liters,
        },
      })
      navigate(`/pedido/${updated.id}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo unir al grupo.')
    } finally {
      setJoining(false)
    }
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-md rounded-2xl border border-line bg-surface-raised p-6 text-center text-sm text-ink-muted">
        Cargando invitación...
      </div>
    )
  }

  if (declined) {
    return (
      <div className="mx-auto max-w-md rounded-2xl border border-line bg-surface-raised p-6 text-center shadow-2xs">
        <ShieldCheck className="mx-auto h-10 w-10 text-aceptado" aria-hidden />
        <h1 className="mt-3 cifra-lg text-ink">Invitación rechazada</h1>
        <p className="mt-1 text-sm text-ink-muted">
          No se creó ninguna reserva ni deuda. Tu dirección y datos siguen protegidos.
        </p>
        <Link to="/" className="mt-4 inline-block rounded-xl bg-ink px-5 py-2.5 text-xs font-bold text-white">
          Volver al inicio
        </Link>
      </div>
    )
  }

  if (!preview) {
    return (
      <div role="alert" className="mx-auto max-w-md rounded-2xl border border-error/30 bg-error/10 p-6 text-center text-sm text-error">
        <p className="font-bold">{error ?? 'Invitación inválida'}</p>
        <Link to="/" className="mt-3 inline-block text-xs font-bold underline">
          Ir al inicio
        </Link>
      </div>
    )
  }

  const hasPoint = preview.lat != null && preview.lng != null
  const hasPlace = hasPoint || Boolean(preview.address)
  // Sin punto en el pedido no hay nada que confirmar: se pasa directo a los litros.
  const step = hasPlace && !placeOk ? 0 : 1

  return (
    <div className="mx-auto max-w-lg space-y-4">
      <div className="rounded-2xl border border-turquesa-400/40 bg-surface-raised p-5 shadow-2xs">
        <div className="flex items-center gap-2 text-xs font-bold text-turquesa-700">
          <Droplets className="h-4 w-4" aria-hidden />
          Invitación a compra colectiva
        </div>
        <h1 className="mt-2 titulo-xl break-words text-ink">Te invitó {preview.organizer_name}</h1>
        <p className="mt-1 flex items-center gap-1.5 break-words text-sm text-ink-muted">
          <MapPin className="h-4 w-4 text-ink-subtle" aria-hidden />
          Zona: <strong>{preview.zone}</strong> · {preview.schedule}
        </p>

        <div className="mt-3 rounded-xl bg-surface p-3 text-xs text-ink-muted">
          Recibir este link <strong>no te inscribe ni te obliga a nada</strong>. Si te conviene, declara los litros
          que caben en tu cisterna.
        </div>

        {hasPlace && (
          <div className="mt-4">
            <StepIndicator steps={STEPS} current={step} label="Pasos para unirte" />
          </div>
        )}

        {error && (
          <p role="alert" className="mt-3 rounded-xl border border-error/30 bg-error/10 px-3 py-2 text-xs font-semibold text-error">
            {error}
          </p>
        )}

        {/* Paso 1: confirmar el punto de entrega del grupo */}
        {step === 0 && (
          <div className="mt-4 space-y-3">
            <h2 className="titulo-md text-ink">¿La pipa descargará aquí?</h2>
            {hasPoint && (
              <div className="isolate h-[28dvh] max-h-72 min-h-44 overflow-hidden rounded-2xl border border-line">
                <MapBase center={[preview.lat as number, preview.lng as number]} zoom={16} label="Punto de entrega del pedido">
                  <PinLayer pos={[preview.lat as number, preview.lng as number]} draggable={false} />
                </MapBase>
              </div>
            )}
            {preview.address && (
              <p className="flex items-start gap-1.5 rounded-xl bg-surface p-3 text-sm font-bold text-ink">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-azul-cielo-400" aria-hidden />
                <span className="min-w-0 break-words">{preview.address}</span>
              </p>
            )}
            <p className="nota text-ink-subtle">
              Las casas del grupo reciben el agua en este punto (o en la cisterna de tu vecino). Si no te queda bien,
              no te unas.
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                onClick={() => setPlaceOk(true)}
                className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-turquesa-600 px-4 py-3 text-sm font-bold text-white hover:bg-turquesa-700 active:bg-turquesa-800"
              >
                <CheckCircle2 className="h-4 w-4" aria-hidden />
                Confirmar ubicación
              </button>
              <button
                type="button"
                onClick={() => setDeclined(true)}
                className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-line bg-surface-raised px-4 py-3 text-sm font-bold text-ink-muted hover:bg-error/10 hover:text-error"
              >
                <XCircle className="h-4 w-4" aria-hidden />
                No me interesa
              </button>
            </div>
          </div>
        )}

        {/* Paso 2: mis litros */}
        {step === 1 && (
          <form onSubmit={(e) => void handleJoin(e)} className="mt-4 space-y-3">
            {hasPlace && preview.address && (
              <p className="flex items-start gap-1.5 rounded-xl border border-aceptado/30 bg-aceptado/10 p-3 text-xs font-bold text-ink">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-aceptado" aria-hidden />
                <span className="min-w-0 flex-1">Ubicación confirmada: {preview.address}</span>
                <button type="button" onClick={() => setPlaceOk(false)} className="inline-flex min-h-11 shrink-0 items-center px-1 text-turquesa-700 underline">
                  Ver
                </button>
              </p>
            )}
            <div>
              <label htmlFor="join-litros" className="block text-xs font-semibold text-ink-muted">
                Mis litros a reservar
              </label>
              <input
                id="join-litros"
                type="number"
                min={500}
                step={250}
                value={liters}
                onChange={(e) => setLiters(Number(e.target.value) || 0)}
                className="mt-1 w-full min-h-11 rounded-xl border border-line px-3.5 py-2.5 text-base font-extrabold text-ink"
              />
            </div>

            <ShareEstimate
              total={preview.max_budget > 0 ? (preview.max_budget * (preview.liters + liters)) / Math.max(1, preview.liters) : 0}
              myLiters={liters}
              groupLiters={preview.liters + liters}
            />

            <div className="flex flex-col gap-2 pt-2 sm:flex-row">
              <button
                type="submit"
                disabled={joining || liters < 500}
                className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-turquesa-600 px-4 py-3 text-sm font-bold text-white hover:bg-turquesa-700 active:bg-turquesa-800 disabled:opacity-50"
              >
                <CheckCircle2 className="h-4 w-4" aria-hidden />
                {joining ? 'Uniéndome...' : 'Unirme con mis litros'}
              </button>

              <button
                type="button"
                onClick={() => setDeclined(true)}
                className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-line bg-surface-raised px-4 py-3 text-sm font-bold text-ink-muted hover:bg-error/10 hover:text-error"
              >
                <XCircle className="h-4 w-4" aria-hidden />
                No me interesa
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
