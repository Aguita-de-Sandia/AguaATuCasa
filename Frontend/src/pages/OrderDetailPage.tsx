import {
  AlertTriangle,
  Bot,
  Check,
  Ban,
  CheckCircle2,
  Copy,
  FileText,
  Link2,
  Receipt,
  Search,
  ShieldAlert,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { ApiError, useApi } from '../api'
import { OfertaCard } from '../components/OfertaCard'
import { RatingCard } from '../components/RatingCard'
import { TrackingCard } from '../components/TrackingCard'
import { StatusBadge } from '../components/StatusBadge'
import { TablaReparto } from '../components/TablaReparto'
import { CodiPayCard } from '../components/CodiPayCard'
import { BidsPanel } from '../components/client/BidsPanel'
import { MyLitersCard } from '../components/client/MyLitersCard'
import { CancelOrderDialog } from '../components/client/CancelOrderDialog'
import { CancellationCard } from '../components/client/CancellationCard'
import { ContractDialog } from '../components/client/ContractDialog'
import { ReportCard } from '../components/client/ReportCard'
import { useAppAuth } from '../context/authState'
import { useOrder } from '../hooks/useOrder'
import type { Order, Settlement } from '../types'

const STATUS_LABEL: Record<Order['status'], string> = {
  draft: 'Borrador',
  confirmed: 'Esperando búsqueda',
  negotiating: 'Negociando',
  no_offer: 'Sin oferta válida',
  offer_ready: 'Oferta lista',
  funding: 'Fondeando',
  funded: 'Fondeado',
  delivering: 'En entrega',
  completed: 'Completado',
  disputed: 'Con reporte',
  cancelled: 'Cancelado',
}

export function OrderDetailPage() {
  const { id } = useParams<{ id: string }>()
  const { user } = useAppAuth()
  const { request } = useApi()
  const { order, setOrder, loading, error, refresh } = useOrder(id)

  const [toast, setToast] = useState<{ tone: 'info' | 'warn' | 'ok'; text: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const [showFullLog, setShowFullLog] = useState(false)
  const [negotiating, setNegotiating] = useState(false)
  const [accepting, setAccepting] = useState(false)
  const [contractDialog, setContractDialog] = useState<'accept' | 'view' | null>(null)
  const [cancelOpen, setCancelOpen] = useState(false)

  // Pago idempotente: se genera crypto.randomUUID() UNA sola vez por (pedido, versión)
  // Entrega / Reporte de problema
  const [showIssueForm, setShowIssueForm] = useState(false)
  const [receivedLitersInput, setReceivedLitersInput] = useState<number | null>(null)
  const [issueNote, setIssueNote] = useState('')
  const [confirmingDelivery, setConfirmingDelivery] = useState(false)

  // Liquidación
  const [settlement, setSettlement] = useState<Settlement | null>(null)

  // Cada miembro trae su id ("hh-N" o el del usuario actual).
  const myMember = order?.members.find((m) => m.user_id === user?.id)

  const receivedLiters = receivedLitersInput ?? myMember?.liters ?? 0

  const isOrganizer = Boolean(order && user && order.organizer_id === user.id)
  const isBid = order?.mode === 'bid'
  const contractSigned = Boolean(order?.contract_signed)
  const isCancelled = order?.status === 'cancelled'
  const biddingOpen = Boolean(isBid && order && order.status === 'confirmed')

  // Si nadie toma el pedido en 2 minutos se sugiere subir el máximo.
  const WAIT_MS = 2 * 60 * 1000
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [newBudget, setNewBudget] = useState<number | null>(null)
  const [raising, setRaising] = useState(false)
  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 5000)
    return () => window.clearInterval(t)
  }, [])
  const waitingForPipa = Boolean(
    order &&
      !order.contract_signed &&
      (order.status === 'no_offer' ||
        order.status === 'draft' ||
        order.status === 'confirmed' ||
        (order.mode === 'direct' && order.status === 'offer_ready' && !order.offer?.provider_accepted)),
  ) && order?.mode !== 'bid'
  const sinceMs = order ? Date.parse(order.updated_at || order.created_at) : NaN
  const waitedLong = waitingForPipa && Number.isFinite(sinceMs) && nowMs - sinceMs >= WAIT_MS
  // Sugerencia: el precio más bajo que cotizó alguna pipa (o +15 % si no hay cotizaciones).
  const quoted = (order?.negotiation_log ?? [])
    .map((l) => l.price_mxn ?? 0)
    .filter((p) => order && p > order.max_budget)
  const suggestedBudget = order
    ? Math.ceil((quoted.length ? Math.min(...quoted) : order.max_budget * 1.15) / 10) * 10
    : 0

  async function handleRaiseBudget() {
    if (!order) return
    const value = newBudget ?? suggestedBudget
    if (!(value > order.max_budget)) {
      showToast('warn', 'El nuevo máximo debe ser mayor al actual.')
      return
    }
    setRaising(true)
    try {
      const updated = await request<Order>(`/api/orders/${order.id}`, {
        method: 'PATCH',
        body: { max_budget: value },
      })
      setOrder(updated)
      setNewBudget(null)
      if (updated.mode !== 'direct') {
        // El agente vuelve a buscar con el nuevo máximo; mientras, las pipas
        // cercanas también ven la solicitud en su mapa.
        await handleNegotiate()
      } else {
        showToast('ok', `Subiste tu máximo a $${value.toLocaleString('es-MX')} MXN.`)
      }
    } catch (err) {
      showToast('warn', err instanceof Error ? err.message : 'No se pudo subir el máximo.')
    } finally {
      setRaising(false)
    }
  }

  useEffect(() => {
    async function loadSettlement() {
      if (!order?.id) return
      try {
        const s = await request<Settlement>(`/api/orders/${order.id}/settlement`)
        setSettlement(s)
      } catch {
        // ignore if not available yet
      }
    }
    void loadSettlement()
  }, [order?.id, order?.status, myMember?.payment_status, myMember?.buyer_confirmed, request])

  function showToast(tone: 'info' | 'warn' | 'ok', text: string) {
    setToast({ tone, text })
    window.setTimeout(() => setToast(null), 4000)
  }

  async function handleCopyInvite() {
    if (!order) return
    const url = `${window.location.origin}/#/unirse/${order.invite_code}`
    try {
      await navigator.clipboard.writeText(url)
    } catch {
      // fallback
    }
    setCopied(true)
    window.setTimeout(() => setCopied(false), 2000)
  }

  async function handleNegotiate() {
    if (!order) return
    setNegotiating(true)
    try {
      const updated = await request<Order>(`/api/orders/${order.id}/negotiate`, {
        method: 'POST',
      })
      setOrder(updated)
      if (updated.status === 'no_offer') {
        showToast('warn', 'Nadie aceptó tus condiciones, no se cobró nada.')
      } else {
        showToast('ok', `Oferta v${updated.offer?.version ?? 1} lista para revisión.`)
      }
    } catch (err) {
      showToast('warn', err instanceof Error ? err.message : 'Error al negociar.')
    } finally {
      setNegotiating(false)
    }
  }

  async function handleAcceptMyShare() {
    if (!order?.offer) return
    setAccepting(true)
    try {
      const updated = await request<Order>(`/api/orders/${order.id}/accept`, {
        method: 'POST',
        body: { version: order.offer.version, accept_contract: true },
      })
      setOrder(updated)
      setContractDialog(null)
      showToast('ok', `Aceptaste tu parte en la versión v${order.offer.version}.`)
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        showToast('warn', 'La oferta cambió. Recargando la versión vigente...')
        setContractDialog(null)
        await refresh()
      } else {
        showToast('warn', err instanceof Error ? err.message : 'No se pudo aceptar.')
      }
    } finally {
      setAccepting(false)
    }
  }

  async function handleConfirmDelivery(ok: boolean) {
    if (!order || !myMember) return
    setConfirmingDelivery(true)
    try {
      const updated = await request<Order>(`/api/orders/${order.id}/confirm`, {
        method: 'POST',
        body: {
          ok,
          liters_received: ok ? myMember.liters : receivedLiters,
          note: ok ? undefined : issueNote || 'Faltante reportado en entrega.',
        },
      })
      setOrder(updated)
      setShowIssueForm(false)
      showToast(
        ok ? 'ok' : 'warn',
        ok
          ? 'Entrega confirmada para tu hogar.'
          : 'Problema reportado: lo controvertido queda retenido bajo revisión.',
      )
    } catch (err) {
      showToast('warn', err instanceof Error ? err.message : 'Error al registrar confirmación.')
    } finally {
      setConfirmingDelivery(false)
    }
  }

  if (loading && !order) {
    return (
      <div className="rounded-2xl border border-line bg-surface-raised p-8 text-center text-sm text-ink-subtle">
        Cargando pedido...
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

  const inviteUrl = `${window.location.origin}/#/unirse/${order.invite_code}`
  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(
    `¡Vamos a juntarnos para una pipa de agua en ${order.zone}! ` +
      `Únete al pedido en Agua en tu Casa, aparta tus litros y paga solo tu parte: ${inviteUrl}`,
  )}`
  const fundingPercent =
    order.funding.total > 0
      ? Math.min(100, Math.round((order.funding.confirmed / order.funding.total) * 100))
      : 0
  const allMembersAccepted =
    order.offer !== null &&
    order.members.length > 0 &&
    order.members.every((m) => m.accepted && m.accepted_version === order.offer?.version)
  const canPayNow =
    Boolean(order.offer?.provider_accepted) &&
    allMembersAccepted &&
    Boolean(myMember) &&
    myMember!.payment_status !== 'confirmed'

  return (
    <div className="flex flex-col gap-4 lg:h-full">
      {toast && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs font-bold ${
            toast.tone === 'ok'
              ? 'border-aceptado/30 bg-aceptado/10 text-aceptado'
              : toast.tone === 'warn'
                ? 'border-ambar-500/50 bg-ambar-50 text-ink'
                : 'border-turquesa-400/40 bg-turquesa-100 text-ink'
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* Cabecera del pedido */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="titulo-xl text-ink">{order.zone || order.address}</h1>
            <StatusBadge
              tone={
                order.status === 'funded' || order.status === 'completed'
                  ? 'emerald'
                  : order.status === 'no_offer' || order.status === 'disputed'
                    ? 'rose'
                    : 'sky'
              }
            >
              {biddingOpen ? 'Recibiendo ofertas' : STATUS_LABEL[order.status]}
            </StatusBadge>
            {contractSigned && (
              <StatusBadge tone="emerald">Contrato firmado · {order.contract_folio}</StatusBadge>
            )}
          </div>
          <p className="mt-1 text-xs text-ink-muted">
            Organiza: <strong>{order.organizer_name}</strong> · {order.schedule} ·{' '}
            {isBid ? 'Tu oferta' : 'Máximo total'}:{' '}
            <strong>${order.max_budget.toLocaleString('es-MX')} MXN</strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {contractSigned && (
            <button
              type="button"
              onClick={() => setContractDialog('view')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-surface-raised px-3 py-2 text-xs font-bold text-ink hover:bg-surface-sunken"
            >
              <FileText className="h-4 w-4" aria-hidden />
              Ver contrato
            </button>
          )}
          {isOrganizer && !isCancelled && !['completed', 'disputed'].includes(order.status) && (
            <button
              type="button"
              onClick={() => setCancelOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-error/30 bg-surface-raised px-3 py-2 text-xs font-bold text-error hover:bg-error/10"
            >
              <Ban className="h-4 w-4" aria-hidden />
              Cancelar pedido
            </button>
          )}
        {isOrganizer &&
          !contractSigned &&
          order.mode !== 'direct' &&
          order.mode !== 'bid' &&
          ['draft', 'confirmed', 'no_offer', 'offer_ready'].includes(order.status) && (
          <button
            type="button"
            disabled={negotiating}
            onClick={() => void handleNegotiate()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-turquesa-600 px-4 py-2.5 text-xs font-bold text-white shadow-2xs hover:bg-turquesa-700 active:bg-turquesa-800 disabled:opacity-50"
          >
            <Search className="h-4 w-4" />
            {negotiating
              ? 'Negociando...'
              : order.offer
                ? 'Volver a buscar pipa'
                : 'Buscar pipa'}
          </button>
        )}
        </div>
      </div>

      <div
        className={`grid gap-4 lg:min-h-0 lg:flex-1 ${order.offer || order.can_report || order.my_report ? 'lg:grid-cols-2' : ''}`}
      >
      <div className="space-y-3 lg:min-h-0 lg:overflow-y-auto lg:pr-1">
      {/* Tarjeta Invita a tus vecinos (con contrato o cancelado ya nadie puede unirse) */}
      {!contractSigned && !isCancelled && (
      <section className="rounded-2xl border border-turquesa-400/40 bg-turquesa-100/70 p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5">
            <Link2 className="mt-0.5 h-5 w-5 shrink-0 text-turquesa-700" />
            <div>
              <h2 className="titulo-md text-ink">Invita a tus vecinos</h2>
              <p className="text-xs text-ink-muted lg:hidden">
                Comparte este link para que reserven sus propios litros y el reparto se calcule solo:
              </p>
              <p className="mt-1 truncate rounded-lg bg-surface-raised px-2.5 py-1 font-mono text-xs text-turquesa-800 ring-1 ring-turquesa-400/40">
                {inviteUrl}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#25D366] px-4 py-2 text-xs font-bold text-white hover:brightness-95"
            >
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor" aria-hidden>
                <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8s-.4-.1-.6.1-.7.8-.8 1-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3a.4.4 0 0 0 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6a2.7 2.7 0 0 0 1.8-1.2 2.2 2.2 0 0 0 .1-1.2c0-.1-.2-.2-.5-.3Z" />
              </svg>
              Enviar por WhatsApp
            </a>
            <button
              type="button"
              onClick={() => void handleCopyInvite()}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-turquesa-600 px-4 py-2 text-xs font-bold text-white hover:bg-turquesa-700 active:bg-turquesa-800"
            >
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {copied ? 'Copiado' : 'Copiar link'}
            </button>
          </div>
        </div>
      </section>
      )}

      {isCancelled && <CancellationCard order={order} me={myMember} />}

      {/* Tabla de reparto */}
      <TablaReparto
        members={order.members}
        currentUserId={user?.id}
        currentUserRole={user?.role}
        totalMxn={order.offer?.total_mxn ?? 0}
        totalLiters={order.liters}
      />

      {/* Ofertas de pipas en vivo (Propón tu precio) */}
      {biddingOpen && (
        <BidsPanel
          order={order}
          isOrganizer={isOrganizer}
          onChosen={(o) => {
            setOrder(o)
            showToast('ok', 'Elegiste tu pipa. Ahora acepten y paguen su parte.')
          }}
        />
      )}

      {/* Mis litros */}
      {myMember && (
        <MyLitersCard
          key={`${order.id}-${myMember.liters}`}
          order={order}
          member={myMember}
          onSaved={(o) => {
            setOrder(o)
            showToast('ok', 'Actualizamos tus litros.')
          }}
        />
      )}

      {/* Nadie lo toma en 2 min: sugerir subir el máximo */}
      {isOrganizer && waitedLong && !contractSigned && (
        <section
          aria-live="polite"
          className="rounded-2xl border border-ambar-500/50 bg-ambar-50 p-4 text-ink"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-ambar-500" aria-hidden />
            <div className="space-y-2 text-xs">
              {order.mode === 'direct' ? (
                <p className="font-semibold">
                  La pipa lleva más de 2 minutos sin aceptar tu pedido. Puede que esté ocupada:
                  prueba con otra pipa en el mapa.
                </p>
              ) : (
                <>
                  <p className="font-semibold">
                    Nadie ha tomado tu pedido en más de 2 minutos. Puede que tengas que subir tu
                    máximo: con ${order.max_budget.toLocaleString('es-MX')} MXN ninguna pipa
                    acepta.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="flex items-center gap-1 font-semibold">
                      Nuevo máximo $
                      <input
                        type="number"
                        min={order.max_budget + 1}
                        step={10}
                        value={newBudget ?? suggestedBudget}
                        onChange={(e) => setNewBudget(Number(e.target.value) || null)}
                        className="w-24 rounded-lg border border-line bg-surface-raised px-2 py-1 text-xs"
                      />
                    </label>
                    <button
                      type="button"
                      disabled={raising || negotiating}
                      onClick={() => void handleRaiseBudget()}
                      className="rounded-xl bg-turquesa-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-turquesa-700 disabled:opacity-50"
                    >
                      {raising || negotiating ? 'Buscando...' : 'Subir y volver a buscar'}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Log de negociación del agente + Estado no_offer */}
      {order.negotiation_log.length > 0 && (
        <section className="rounded-2xl border border-line bg-surface-raised p-4 shadow-2xs">
          <div className="mb-3 flex items-center gap-2">
            <Bot className="h-4 w-4 text-turquesa-600" />
            <h2 className="titulo-md text-ink">Negociación del agente</h2>
            {order.negotiation_log.length > 2 && (
              <button
                type="button"
                onClick={() => setShowFullLog((v) => !v)}
                className="ml-auto text-xs font-semibold text-turquesa-700 hover:underline"
              >
                {showFullLog ? 'Ver menos' : `Ver las ${order.negotiation_log.length} entradas`}
              </button>
            )}
          </div>
          <div className="space-y-1.5">
            {(showFullLog ? order.negotiation_log : order.negotiation_log.slice(-2)).map((entry) => (
              <div
                key={entry.id}
                className="rounded-xl border border-line bg-surface px-3 py-1.5 text-xs text-ink"
              >
                <p>{entry.message}</p>
                <span className="mt-1 block nota text-ink-subtle">{entry.timestamp}</span>
              </div>
            ))}
          </div>

          {order.status === 'no_offer' && (
            <div className="mt-3 flex items-start gap-2 rounded-xl border border-error/30 bg-error/10 p-3 text-xs font-semibold text-error">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-error" />
              <span>Nadie aceptó tus condiciones, no se cobró nada.</span>
            </div>
          )}
        </section>
      )}

      </div>
      <div className="space-y-3 lg:min-h-0 lg:overflow-y-auto lg:pr-1">
      {/* Seguimiento tipo DiDi (programada / en camino / llegó) */}
      {order.mode === 'direct' && <TrackingCard orderId={order.id} />}

      {/* Reportar un problema con la pipa (después de pagar) */}
      <ReportCard order={order} onReported={refresh} />

      {/* Calificación al terminar */}
      {order.offer && (order.can_rate || order.my_rating) && (
        <RatingCard
          orderId={order.id}
          providerName={order.offer.provider.name}
          myRating={order.my_rating}
          canRate={Boolean(order.can_rate)}
          onRated={refresh}
        />
      )}

      {/* OfertaCard + Aceptar mi parte + Pagar mi parte + Barra de fondeo */}
      {order.offer && (
        <section className="space-y-4">
          <OfertaCard
            offer={order.offer}
            myShareMxn={myMember?.amount_mxn ?? null}
            myLiters={myMember?.liters ?? null}
          />

          <div className="rounded-2xl border border-line bg-surface-raised p-4 shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="titulo-md text-ink">Aceptación y fondeo del grupo</h2>
              <span className="text-xs font-bold text-ink-muted">
                ${order.funding.confirmed.toLocaleString('es-MX')} / $
                {order.funding.total.toLocaleString('es-MX')} MXN ({fundingPercent}%)
              </span>
            </div>

            <div className="mt-2 h-3 w-full overflow-hidden rounded-full bg-surface-sunken">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  fundingPercent >= 100 ? 'bg-aceptado' : 'bg-azul-cielo-400'
                }`}
                style={{ width: `${fundingPercent}%` }}
              />
            </div>
            <p className="mt-1.5 text-xs text-ink-subtle">
              {fundingPercent >= 100
                ? 'Fondeado al 100%: el proveedor ya puede salir a entregar.'
                : 'La pipa sale cuando el grupo complete el fondeo.'}
            </p>

            {myMember && (
              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-4">
                <button
                  type="button"
                  disabled={
                    accepting ||
                    (myMember.accepted && myMember.accepted_version === order.offer.version)
                  }
                  onClick={() => setContractDialog('accept')}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-aceptado px-4 py-2.5 text-xs font-bold text-white hover:bg-aceptado/90 disabled:opacity-50"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  {myMember.accepted && myMember.accepted_version === order.offer.version
                    ? `Aceptaste versión v${order.offer.version}`
                    : 'Aceptar mi parte'}
                </button>

                {(canPayNow || myMember.payment_status === 'confirmed') && (
                  <CodiPayCard
                    orderId={order.id}
                    paid={myMember.payment_status === 'confirmed'}
                    amountMxn={myMember.amount_mxn}
                    onPaid={(updated) => {
                      setOrder(updated)
                      showToast('ok', 'Pago CoDi recibido. Tu parte quedó en resguardo.')
                      void refresh()
                    }}
                  />
                )}

                {contractSigned && (
                  <span className="text-xs text-ink-muted">
                    Precio y litros bloqueados por el contrato firmado: ya no se pueden cambiar.
                  </span>
                )}
                {!order.offer.provider_accepted && (
                  <span className="text-xs text-pendiente">
                    Falta que el proveedor acepte en /proveedor para habilitar el pago.
                  </span>
                )}
                {order.offer.provider_accepted && !allMembersAccepted && (
                  <span className="text-xs text-pendiente">
                    Todos los hogares deben aceptar la versión v{order.offer.version} antes de pagar.
                  </span>
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Paso 4: Confirmar entrega o reportar problema para mi hogar */}
      {myMember && !isCancelled && (order.status === 'funded' || order.status === 'delivering' || order.status === 'completed' || order.status === 'disputed') && (
        <section className="rounded-2xl border border-line bg-surface-raised p-4 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="titulo-md text-ink">
                Entrega en mi hogar · {myMember.name}
              </h2>
              <p className="text-xs text-ink-subtle">
                Acordados: {myMember.liters.toLocaleString('es-MX')} L
                {myMember.driver_delivered_liters !== null &&
                  ` · Repartidor registró: ${myMember.driver_delivered_liters.toLocaleString('es-MX')} L`}
              </p>
            </div>
            {myMember.buyer_confirmed === true && (
              <StatusBadge tone="emerald">Recibí bien</StatusBadge>
            )}
            {myMember.buyer_confirmed === false && (
              <StatusBadge tone="rose">Problema reportado</StatusBadge>
            )}
          </div>

          {myMember.driver_photo_url && (
            <div className="mt-3">
              <p className="nota font-semibold text-ink-subtle">
                Evidencia subida por repartidor:
              </p>
              <img
                src={myMember.driver_photo_url}
                alt="Evidencia de entrega"
                className="mt-1.5 max-h-48 rounded-xl border border-line object-cover"
              />
            </div>
          )}

          {myMember.buyer_confirmed === null && (
            <div className="mt-4 space-y-3">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={confirmingDelivery}
                  onClick={() => void handleConfirmDelivery(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-aceptado px-4 py-2.5 text-xs font-bold text-white hover:bg-aceptado/90 disabled:opacity-50"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  Recibí bien ({myMember.liters.toLocaleString('es-MX')} L)
                </button>

                <button
                  type="button"
                  onClick={() => setShowIssueForm((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-error/30 bg-surface-raised px-4 py-2.5 text-xs font-bold text-error hover:bg-error/10"
                >
                  <AlertTriangle className="h-4 w-4" />
                  Reportar problema
                </button>
              </div>

              {showIssueForm && (
                <div className="space-y-2.5 rounded-xl border border-error/30 bg-error/10 p-3.5 text-xs">
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div>
                      <label className="block font-semibold text-ink-muted">
                        Litros realmente recibidos
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={myMember.liters}
                        value={receivedLiters}
                        onChange={(e) => setReceivedLitersInput(Number(e.target.value) || 0)}
                        className="mt-1 w-full rounded-lg border border-line-strong bg-surface-raised px-2.5 py-1.5 font-bold"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-ink-muted">
                        Nota del problema
                      </label>
                      <input
                        type="text"
                        value={issueNote}
                        onChange={(e) => setIssueNote(e.target.value)}
                        placeholder="Ej. Faltaron 500 L en mi cisterna..."
                        className="mt-1 w-full rounded-lg border border-line-strong bg-surface-raised px-2.5 py-1.5"
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={confirmingDelivery}
                    onClick={() => void handleConfirmDelivery(false)}
                    className="rounded-lg bg-error px-4 py-2 font-bold text-white hover:bg-error/90"
                  >
                    Enviar reporte de problema
                  </button>
                </div>
              )}
            </div>
          )}

          {myMember.buyer_issue_note && (
            <p className="mt-3 rounded-xl bg-error/10 p-3 text-xs text-error">
              <strong>Tu reporte:</strong> {myMember.buyer_received_liters?.toLocaleString('es-MX')}{' '}
              L recibidos — “{myMember.buyer_issue_note}”
            </p>
          )}
        </section>
      )}

      {/* Paso 4: Liquidación de mi parte */}
      {settlement && (settlement.paid > 0 || settlement.refunded > 0) && (
        <section className="rounded-2xl border border-line bg-surface-raised p-4 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Receipt className="h-4 w-4 text-turquesa-600" />
              <h2 className="titulo-md text-ink">
                Liquidación de mi parte ({settlement.member_name})
              </h2>
            </div>
            <StatusBadge tone="sky">{settlement.status_label}</StatusBadge>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl bg-surface p-3">
              <p className="nota text-ink-subtle">Pagado</p>
              <p className="mt-0.5 cifra-lg text-ink">
                ${settlement.paid.toLocaleString('es-MX')}
              </p>
            </div>
            <div className="rounded-xl bg-aceptado/10 p-3">
              <p className="nota text-aceptado">Liberado</p>
              <p className="mt-0.5 cifra-lg text-aceptado">
                ${settlement.released.toLocaleString('es-MX')}
              </p>
            </div>
            <div className="rounded-xl bg-ambar-50 p-3">
              <p className="nota text-pendiente">Retenido</p>
              <p className="mt-0.5 cifra-lg text-ink">
                ${settlement.held.toLocaleString('es-MX')}
              </p>
            </div>
            <div className="rounded-xl bg-azul-cielo-100 p-3">
              <p className="nota text-en-entrega">Devuelto</p>
              <p className="mt-0.5 cifra-lg text-ink">
                ${settlement.refunded.toLocaleString('es-MX')}
              </p>
            </div>
          </div>
        </section>
      )}
      </div>
      </div>

      <ContractDialog
        open={contractDialog !== null}
        orderId={order.id}
        mode={contractDialog ?? 'view'}
        accepting={accepting}
        onAccept={() => void handleAcceptMyShare()}
        onClose={() => setContractDialog(null)}
      />
      <CancelOrderDialog
        open={cancelOpen}
        orderId={order.id}
        onClose={() => setCancelOpen(false)}
        onCancelled={(o) => {
          setOrder(o)
          setCancelOpen(false)
          showToast('ok', 'Pedido cancelado.')
        }}
      />
    </div>
  )
}
