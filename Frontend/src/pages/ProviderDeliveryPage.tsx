import { ArrowLeft, Camera, CheckCircle2, ExternalLink, Lock, Navigation, Truck } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useApi } from '../api'
import { TrackingMap } from '../components/map/TrackingMap'
import { StatusBadge } from '../components/StatusBadge'
import { useTracking } from '../hooks/useTracking'
import { useOrder } from '../hooks/useOrder'
import type { Order } from '../types'

async function compressImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('No se pudo leer la imagen'))
    reader.onload = () => {
      const img = new Image()
      img.onerror = () => reject(new Error('Imagen inválida'))
      img.onload = () => {
        const maxWidth = 640
        const scale = img.width > maxWidth ? maxWidth / img.width : 1
        const canvas = document.createElement('canvas')
        canvas.width = Math.round(img.width * scale)
        canvas.height = Math.round(img.height * scale)
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          resolve(typeof reader.result === 'string' ? reader.result : '')
          return
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
        resolve(canvas.toDataURL('image/jpeg', 0.65))
      }
      img.src = typeof reader.result === 'string' ? reader.result : ''
    }
    reader.readAsDataURL(file)
  })
}

export function ProviderDeliveryPage() {
  const { id } = useParams<{ id: string }>()
  const { request } = useApi()
  const { order, setOrder, loading, error } = useOrder(id)
  const { tracking, truck } = useTracking(id)

  const [drafts, setDrafts] = useState<
    Record<string, { liters: number; photoDataUrl: string | null; notes: string }>
  >({})
  const [savingMemberId, setSavingMemberId] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<string | null>(null)

  if (loading && !order) {
    return (
      <div className="rounded-2xl border border-line bg-surface-raised p-6 text-center text-sm text-ink-subtle">
        Cargando ruta de entregas...
      </div>
    )
  }

  if (error || !order) {
    return (
      <div className="rounded-2xl border border-error/30 bg-error/10 p-6 text-sm text-error">
        {error ?? 'Pedido no encontrado.'}
      </div>
    )
  }

  const isFunded =
    order.funding.total > 0 && order.funding.confirmed >= order.funding.total

  function getDraft(memberId: string, defaultLiters: number) {
    return (
      drafts[memberId] ?? {
        liters: defaultLiters,
        photoDataUrl: null,
        notes: 'Descarga completa en parada.',
      }
    )
  }

  async function handleFileChange(memberId: string, defaultLiters: number, file?: File) {
    if (!file) return
    try {
      const smallUrl = await compressImageToDataUrl(file)
      const current = getDraft(memberId, defaultLiters)
      setDrafts((prev) => ({
        ...prev,
        [memberId]: { ...current, photoDataUrl: smallUrl },
      }))
    } catch {
      setFeedback('No se pudo procesar la foto seleccionada.')
    }
  }

  async function handleRegisterDelivery(memberId: string, defaultLiters: number) {
    if (!order) return
    const draft = getDraft(memberId, defaultLiters)
    setSavingMemberId(memberId)
    setFeedback(null)
    try {
      const updated = await request<Order>(`/api/provider/orders/${order.id}/deliver`, {
        method: 'POST',
        body: {
          member_id: memberId,
          liters: draft.liters,
          photo_data_url: draft.photoDataUrl,
          notes: draft.notes,
        },
      })
      setOrder(updated)
      setFeedback('Entrega registrada correctamente para esta casa.')
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Error al registrar entrega.')
    } finally {
      setSavingMemberId(null)
    }
  }

  const destLat = tracking?.destination.lat ?? order.lat ?? null
  const destLng = tracking?.destination.lng ?? order.lng ?? null
  const hasDest = destLat !== null && destLng !== null
  const PHASE_LABEL: Record<string, string> = {
    esperando_fondeo: 'Esperando fondeo',
    programada: 'Programada',
    en_camino: 'En camino',
    llego: 'Llegaste al destino',
    entregada: 'Entregada',
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <Link
            to="/proveedor"
            className="inline-flex items-center gap-1 text-xs font-semibold text-turquesa-700 hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Volver a pedidos
          </Link>
          <h1 className="mt-1 titulo-xl text-ink">
            Entregas por casa · {order.zone} (P06)
          </h1>
          <p className="text-xs text-ink-muted">
            Total acordado: {order.liters.toLocaleString('es-MX')} L ·{' '}
            {order.offer ? `$${order.offer.total_mxn.toLocaleString('es-MX')} MXN` : 'Sin oferta'}
          </p>
        </div>

        <StatusBadge tone={isFunded ? 'emerald' : 'amber'}>
          {isFunded ? 'Fondeado · Listo para entregar' : 'Fondeo incompleto'}
        </StatusBadge>
      </div>

      {hasDest && (
        <section className="overflow-hidden rounded-2xl border border-line bg-surface-raised shadow-2xs" aria-label="Navegación a la entrega">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
            <div className="flex items-center gap-2">
              <Navigation className="h-4 w-4 text-turquesa-700" aria-hidden />
              <h2 className="titulo-md text-ink">Ruta a la entrega</h2>
              {tracking && <StatusBadge tone="sky">{PHASE_LABEL[tracking.phase] ?? tracking.phase}</StatusBadge>}
            </div>
            <a
              href={`https://www.google.com/maps/dir/?api=1&destination=${destLat},${destLng}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl bg-turquesa-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-turquesa-700 active:bg-turquesa-800"
            >
              <ExternalLink className="h-4 w-4" aria-hidden />
              Abrir en Google Maps
            </a>
          </div>
          <TrackingMap
            className="h-56 w-full lg:h-64"
            route={tracking?.route ?? []}
            destination={[destLat, destLng]}
            truck={truck}
            tier={tracking?.provider?.tier}
            truckLabel="Tu pipa"
          />
          <p className="px-4 py-2 nota text-ink-subtle">
            Destino: {tracking?.destination.address || order.address || order.zone}
            {tracking?.phase === 'en_camino' && tracking.eta_min !== null && ` · Llegada estimada en ~${tracking.eta_min} min`}
          </p>
        </section>
      )}

      <div className="flex items-center gap-2 rounded-xl border border-turquesa-400/40 bg-turquesa-100 px-3.5 py-2.5 text-xs text-ink">
        <Lock className="h-4 w-4 shrink-0 text-turquesa-700" />
        <span>
          Vista repartidor: registra litros y foto por cada parada. Una casa no da por entregada
          toda la ruta y el precio no se modifica aquí.
        </span>
      </div>

      {feedback && (
        <div className="rounded-xl border border-aceptado/30 bg-aceptado/10 px-4 py-2.5 text-xs font-bold text-aceptado">
          {feedback}
        </div>
      )}

      <div className="space-y-3">
        {order.members.map((member, index) => {
          const draft = getDraft(member.id, member.liters)
          const preview = draft.photoDataUrl ?? member.driver_photo_url
          const alreadyDelivered = member.driver_delivered_liters !== null

          return (
            <div
              key={member.id}
              className="rounded-2xl border border-line bg-surface-raised p-4 shadow-2xs"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-xs font-bold text-turquesa-700">
                    Parada #{index + 1} · {member.liters.toLocaleString('es-MX')} L acordados
                  </p>
                  <h2 className="text-base font-extrabold text-ink">{member.name}</h2>
                  <p className="text-xs text-ink-subtle">{member.address}</p>
                </div>

                <StatusBadge
                  tone={
                    member.buyer_confirmed === true
                      ? 'emerald'
                      : member.buyer_confirmed === false
                        ? 'rose'
                        : alreadyDelivered
                          ? 'sky'
                          : 'slate'
                  }
                >
                  {member.buyer_confirmed === true
                    ? 'Confirmado por hogar'
                    : member.buyer_confirmed === false
                      ? 'Con reporte del hogar'
                      : alreadyDelivered
                        ? `Entregado (${member.driver_delivered_liters} L)`
                        : 'Pendiente'}
                </StatusBadge>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-ink-muted">
                    Litros entregados en esta casa
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={100}
                    value={draft.liters}
                    onChange={(e) =>
                      setDrafts((prev) => ({
                        ...prev,
                        [member.id]: { ...draft, liters: Number(e.target.value) || 0 },
                      }))
                    }
                    className="mt-1 w-full rounded-xl border border-line px-3 py-2 text-sm font-bold"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-ink-muted">
                    Foto de evidencia (cámara o galería)
                  </label>
                  <label className="mt-1 flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-line-strong bg-surface px-3 py-2 text-xs font-semibold text-ink-muted hover:border-turquesa-400 hover:text-turquesa-700">
                    <Camera className="h-4 w-4" />
                    <span>{preview ? 'Cambiar foto' : 'Tomar / subir foto'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      className="hidden"
                      onChange={(e) =>
                        void handleFileChange(member.id, member.liters, e.target.files?.[0])
                      }
                    />
                  </label>
                </div>
              </div>

              {preview && (
                <img
                  src={preview}
                  alt={`Evidencia ${member.name}`}
                  className="mt-3 max-h-44 rounded-xl border border-line object-cover"
                />
              )}

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <input
                  type="text"
                  value={draft.notes}
                  onChange={(e) =>
                    setDrafts((prev) => ({
                      ...prev,
                      [member.id]: { ...draft, notes: e.target.value },
                    }))
                  }
                  placeholder="Nota de descarga..."
                  className="flex-1 rounded-xl border border-line px-3 py-2 text-xs"
                />

                <button
                  type="button"
                  disabled={!isFunded || savingMemberId === member.id}
                  onClick={() => void handleRegisterDelivery(member.id, member.liters)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-turquesa-600 px-4 py-2 text-xs font-bold text-white hover:bg-turquesa-700 active:bg-turquesa-800 disabled:opacity-45"
                >
                  {alreadyDelivered ? (
                    <CheckCircle2 className="h-4 w-4" />
                  ) : (
                    <Truck className="h-4 w-4" />
                  )}
                  {savingMemberId === member.id ? 'Guardando...' : 'Registrar entrega'}
                </button>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
