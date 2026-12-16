import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  Check,
  CheckCircle2,
  Copy,
  Droplets,
  FileText,
  Hourglass,
  Link2,
  MapPin,
  PackageCheck,
  Receipt,
  Search,
  ShieldAlert,
  Truck,
  Users,
  Wallet,
} from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { ApiError, extendFunding, fundingErrorMessage, searchAnotherPipa, useApi } from '../api'
import { OfertaCard } from '../components/OfertaCard'
import { RatingCard } from '../components/RatingCard'
import { TrackingCard } from '../components/TrackingCard'
import { StatusBadge } from '../components/StatusBadge'
import { TablaReparto } from '../components/TablaReparto'
import { CodiPayCard } from '../components/CodiPayCard'
import { RetryNotice } from '../components/RetryNotice'
import { BidsPanel } from '../components/client/BidsPanel'
import { MyLitersCard } from '../components/client/MyLitersCard'
import { CancelOrderDialog } from '../components/client/CancelOrderDialog'
import { CancellationCard } from '../components/client/CancellationCard'
import { Collapsible } from '../components/client/Collapsible'
import { ContractDialog } from '../components/client/ContractDialog'
import { ContractStatusChip, DeliveryLine, FundingCountdown, FundingExpiredCard, RequestStateChip } from '../components/client/FundingBits'
import { ProviderRejectedCard } from '../components/client/ProviderRejectedCard'
import { deliveryLabel, isPendingFunding, secondsToFunding, useNowMs } from '../lib/funding'
import { WaterTypeBadge } from '../components/client/WaterTypeBadge'
import { OrderTimeline, type TimelineStep } from '../components/client/OrderTimeline'
import { ReportCard } from '../components/client/ReportCard'
import { useAppAuth } from '../context/authState'
import { useOrder } from '../hooks/useOrder'
import { useMediaQuery } from '../hooks/useMediaQuery'
import { useTracking } from '../hooks/useTracking'
import { mxn, scheduleLabel } from '../lib/format'
import { WATER_TYPE_HELP, type Order, type Settlement } from '../types'

const STATUS_LABEL: Record<Order['status'], string> = {
  draft: 'Borrador',
  confirmed: 'Esperando búsqueda',
  negotiating: 'Negociando',
  no_offer: 'Sin oferta válida',
  offer_ready: 'Oferta lista',
  funding: 'Esperando pagos',
  funded: 'Pagado',
  delivering: 'En entrega',
  completed: 'Completado',
  disputed: 'Con reporte',
  cancelled: 'Cancelado',
}

const PRIMARY_BTN =
  'inline-flex w-full items-center justify-center gap-2 rounded-xl bg-turquesa-600 px-4 py-3 text-sm font-bold text-white shadow-2xs hover:bg-turquesa-700 active:bg-turquesa-800 disabled:opacity-50 sm:w-auto'

/** Tarjeta de "lo que pasa ahora y lo que tienes que hacer". */
function NowCard({
  icon,
  title,
  tone = 'info',
  children,
}: {
  icon: ReactNode
  title: string
  tone?: 'info' | 'action' | 'ok' | 'warn'
  children?: ReactNode
}) {
  const ring =
    tone === 'action'
      ? 'border-turquesa-600 bg-turquesa-100/50 ring-2 ring-turquesa-600/20'
      : tone === 'ok'
        ? 'border-aceptado/40 bg-aceptado/10'
        : tone === 'warn'
          ? 'border-ambar-500/50 bg-ambar-50'
          : 'border-line bg-surface-raised'
  return (
    <section aria-live="polite" className={`rounded-2xl border p-3 lg:p-3.5 ${ring}`}>
      <p className="etiqueta text-ink-subtle">{tone === 'action' ? 'Te toca a ti' : 'Ahora'}</p>
      <div className="mt-1 flex items-start gap-2.5">
        <span className="mt-0.5 shrink-0 text-turquesa-700">{icon}</span>
        <h2 className="titulo-lg text-ink">{title}</h2>
      </div>
      {children && <div className="mt-2 space-y-2 text-sm text-ink-muted">{children}</div>}
    </section>
  )
}

function settlementLabel(s: { paid: number; released: number; held: number; refunded: number }): string {
  if (s.refunded > 0) return 'Devuelto a tu hogar'
  if (s.released > 0 && s.held <= 0) return 'Entrega confirmada'
  if (s.held > 0) return 'Pagado por CoDi, entrega por confirmar'
  return s.paid > 0 ? 'Pagado por CoDi' : 'Sin pagos todavía'
}

function OrderDetailSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-busy="true">
      <p className="text-sm font-semibold text-ink-muted">Cargando tu pedido… si el servidor estaba dormido puede tardar unos segundos.</p>
      <div className="animate-pulse space-y-4" aria-hidden>
      <div className="h-16 rounded-2xl bg-surface-raised border border-line" />
      <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <div className="space-y-3">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="h-12 rounded-xl bg-surface-raised border border-line" />
          ))}
        </div>
        <div className="h-64 rounded-2xl bg-surface-raised border border-line" />
      </div>
      </div>
    </div>
  )
}

/** Re-monta el detalle al cambiar de pedido para que ningún estado local se filtre entre ids. */
export function OrderDetailPage() {
  const { id } = useParams<{ id: string }>()
  return <OrderDetailInner key={id} />
}

function OrderDetailInner() {
  const { id } = useParams<{ id: string }>()
  const routerState = useLocation().state
  const { user } = useAppAuth()
  const { request } = useApi()
  const navigate = useNavigate()
  const { order, setOrder, loading, error, softError, refresh } = useOrder(id)

  const [toast, setToast] = useState<{ tone: 'info' | 'warn' | 'ok'; text: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const [negotiating, setNegotiating] = useState(false)
  const [accepting, setAccepting] = useState(false)
  const [contractDialog, setContractDialog] = useState<'accept' | 'view' | null>(null)
  const [cancelOpen, setCancelOpen] = useState(false)
  const [tab, setTab] = useState<string | null>(null)
  const [extending, setExtending] = useState(false)
  const [searchingAnother, setSearchingAnother] = useState(false)
  const isDesktop = useMediaQuery('(min-width: 1024px)')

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

  // Seguimiento de la pipa: solo con el pedido ya pagado (consulta cada 5 s).
  const paidStatus = Boolean(order && ['funded', 'delivering', 'completed', 'disputed'].includes(order.status))
  const live = useTracking(order?.id, paidStatus, 5000)
  const phase = live.tracking?.phase

  // Si nadie toma el pedido en 2 minutos se sugiere subir el máximo.
  const WAIT_MS = 2 * 60 * 1000
  const [nowMs, setNowMs] = useState(() => Date.now())
  const nowTick = useNowMs(15000)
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
        order.provider_response === 'pending'),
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
      void refresh()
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
      void refresh()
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
      void refresh()
      setContractDialog(null)
      showToast('ok', 'Firmaste el contrato. Paga tu parte para que quede vigente.')
    } catch (err) {
      if (err instanceof ApiError && err.code === 'provider_not_accepted') {
        showToast('warn', 'La pipa todavía no acepta tu pedido. Te avisamos en cuanto responda.')
        setContractDialog(null)
        await refresh()
      } else if (err instanceof ApiError && err.status === 409) {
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

  async function handleSearchAnother() {
    if (!order) return
    setSearchingAnother(true)
    try {
      const fresh = await searchAnotherPipa(request, order.id)
      navigate(`/pedido/${fresh.id}`)
    } catch (err) {
      showToast('warn', fundingErrorMessage(err, 'No se pudo buscar otra pipa.'))
    } finally {
      setSearchingAnother(false)
    }
  }

  async function handleExtend() {
    if (!order) return
    setExtending(true)
    try {
      setOrder(await extendFunding(request, order.id))
      showToast('ok', 'Listo: tienen 24 h más para juntar el pago.')
    } catch (err) {
      showToast('warn', fundingErrorMessage(err, 'No se pudo extender el plazo.'))
    } finally {
      setExtending(false)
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
      void refresh()
      setShowIssueForm(false)
      showToast(
        ok ? 'ok' : 'warn',
        ok
          ? 'Entrega confirmada para tu hogar.'
          : 'Problema reportado: tu reporte quedó en revisión.',
      )
    } catch (err) {
      showToast('warn', err instanceof Error ? err.message : 'Error al registrar confirmación.')
    } finally {
      setConfirmingDelivery(false)
    }
  }

  if (loading && !order) {
    return <OrderDetailSkeleton />
  }

  if (error || !order) {
    return (
      <RetryNotice message={error ?? 'Pedido no encontrado.'} onRetry={() => void refresh()} />
    )
  }

  // Recién creado como pedido compartido: la invitación va primero y destacada.
  const justShared = Boolean((routerState as { invite?: boolean } | null)?.invite)
  const inviteUrl = `${window.location.origin}/#/unirse/${order.invite_code}`
  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(
    `¡Vamos a juntarnos para una pipa de agua en ${order.zone}! ` +
      `Únete al pedido en Agua en tu Casa, aparta tus litros y paga solo tu parte: ${inviteUrl}`,
  )}`
  const fundingPercent =
    order.funding.total > 0
      ? Math.min(100, Math.round((order.funding.confirmed / order.funding.total) * 100))
      : 0
  const iAccepted = Boolean(myMember?.accepted && myMember.accepted_version === order.offer?.version)
  const iPaid = myMember?.payment_status === 'confirmed'
  const deliveryOpen = order.status === 'funded' || order.status === 'delivering'
  const pendingConfirm = Boolean(myMember && myMember.buyer_confirmed === null && deliveryOpen)
  const arrived =
    phase === 'llego' || phase === 'entregada' || order.status === 'delivering' || order.status === 'completed'
  const finished = order.status === 'completed' || order.status === 'disputed'
  const contractStatus =
    order.contract_status ??
    (isCancelled ? 'cancelado' : paidStatus ? 'vigente' : contractSigned ? 'firmado_pendiente_pago' : 'pendiente_firma')
  const pendingFunding = isPendingFunding(order)
  const secsLeft = secondsToFunding(order, nowTick)
  const urgentFunding = pendingFunding && secsLeft !== null && secsLeft < 3600
  // Respuesta de la pipa al pedido: primero acepta (o rechaza); solo entonces el cliente firma y paga.
  const providerName = order.provider_name ?? order.offer?.provider.name ?? 'La pipa'
  const awaitingPipa = order.provider_response === 'pending' && !isCancelled
  const rejectedByPipa = order.provider_response === 'rejected'
  // La entrega se decidió antes de pedir y la pipa la aceptó con el pedido: solo se muestra.
  const scheduleNode = <DeliveryLine order={order} />
  const statusText =
    rejectedByPipa
      ? 'Rechazado'
      : awaitingPipa
        ? 'Esperando respuesta'
        : order.provider_response === 'accepted' && order.status === 'offer_ready'
          ? 'Aceptado'
          : STATUS_LABEL[order.status]
  const fundedLine =
    order.status === 'completed'
      ? 'Pagado al 100%. Entrega confirmada. Pedido cerrado.'
      : order.status === 'disputed'
        ? 'Pagado al 100%. Entrega con reporte en revisión.'
        : arrived
          ? 'Pagado al 100%. La pipa llegó: confirma que recibiste el agua.'
          : phase === 'en_camino'
            ? 'Pagado al 100%. La pipa va en camino.'
            : phase === 'programada'
              ? 'Pagado al 100%. La pipa está programada.'
              : 'Pagado al 100%. La pipa está por salir.'
  // Entrega agendada: se muestra la hora acordada.
  const whenText =
    order.delivery_mode === 'scheduled' && order.scheduled_at
      ? `Entrega agendada: ${scheduleLabel(order.scheduled_at)}`
      : order.schedule
  // Línea de tiempo: solicitud enviada → la pipa acepta → firmar y pagar → en camino → entrega.
  // Firmar y pagar es un solo paso: el contrato solo vale cuando se completa el pago.
  const steps: TimelineStep[] = [
    {
      key: 'solicitud',
      label: 'Enviar solicitud',
      doneLabel: 'Solicitud enviada',
      reached: Boolean(order.offer) || biddingOpen || contractSigned,
    },
    {
      key: 'acepto',
      label: 'Pipa acepta',
      doneLabel: 'Pipa aceptó',
      reached: order.provider_response === 'accepted' || contractSigned || paidStatus,
    },
    { key: 'contrato', label: 'Firmar y pagar', doneLabel: 'Firmado y pagado', reached: paidStatus || contractStatus === 'vigente' },
    {
      key: 'camino',
      label: 'En camino',
      reached: phase === 'en_camino' || phase === 'llego' || phase === 'entregada' || order.status === 'delivering' || finished,
    },
    { key: 'entregado', label: 'Entrega', doneLabel: 'Entregado', reached: finished },
  ]

  // ---------------------------------------------------------------- qué sigue (hero)
  let now: ReactNode = null
  if (rejectedByPipa) {
    now = (
      <ProviderRejectedCard
        order={order}
        isOrganizer={isOrganizer}
        onNewOrder={(o) => {
          showToast('ok', 'Listo: abrimos tu solicitud a las demás pipas con los mismos datos.')
          navigate(`/pedido/${o.id}`)
        }}
      />
    )
  } else if (isCancelled) {
    now =
      order.cancel_reason === 'funding_expired' ? (
        <FundingExpiredCard me={myMember} />
      ) : (
        <CancellationCard order={order} me={myMember} />
      )
  } else if (finished) {
    now = (
      <NowCard
        tone={order.status === 'completed' ? 'ok' : 'warn'}
        icon={<PackageCheck className="h-6 w-6" aria-hidden />}
        title={order.status === 'completed' ? 'Entrega completada' : 'Entrega con reporte'}
      >
        <p>
          {order.status === 'completed'
            ? 'Entrega confirmada. Pedido cerrado.'
            : 'Un hogar reportó un problema: el reporte está en revisión.'}
        </p>
      </NowCard>
    )
  } else if (deliveryOpen && pendingConfirm && arrived) {
    now = (
      <NowCard
        tone="action"
        icon={<PackageCheck className="h-6 w-6" aria-hidden />}
        title={phase === 'llego' ? 'La pipa llegó: confirma tu agua' : 'Confirma que recibiste tu agua'}
      >
        <p>
          Acordados: <strong className="text-ink">{myMember!.liters.toLocaleString('es-MX')} L</strong>
          {myMember!.driver_delivered_liters !== null &&
            ` · El repartidor registró ${myMember!.driver_delivered_liters.toLocaleString('es-MX')} L`}
          . Confirma que recibiste el agua para cerrar el pedido.
        </p>
        {myMember!.driver_photo_url && (
          <img
            src={myMember!.driver_photo_url}
            alt="Evidencia de entrega subida por el repartidor"
            className="max-h-40 rounded-xl border border-line object-cover"
          />
        )}
        <div className="flex flex-col gap-2 sm:flex-row">
          <button
            type="button"
            disabled={confirmingDelivery}
            onClick={() => void handleConfirmDelivery(true)}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-aceptado px-5 py-4 text-base font-extrabold text-white shadow-2xs hover:bg-aceptado/90 disabled:opacity-50"
          >
            <CheckCircle2 className="h-5 w-5" aria-hidden />
            Recibí bien ({myMember!.liters.toLocaleString('es-MX')} L)
          </button>
          <button
            type="button"
            aria-expanded={showIssueForm}
            onClick={() => setShowIssueForm((v) => !v)}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-error/30 bg-surface-raised px-4 py-4 text-sm font-bold text-error hover:bg-error/10"
          >
            <AlertTriangle className="h-4 w-4" aria-hidden />
            Reportar problema
          </button>
        </div>
        {showIssueForm && (
          <div className="space-y-2.5 rounded-xl border border-error/30 bg-error/10 p-3.5 text-xs">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label htmlFor="issue-litros" className="block font-semibold text-ink-muted">
                  Litros realmente recibidos
                </label>
                <input
                  id="issue-litros"
                  type="number"
                  min={0}
                  max={myMember!.liters}
                  value={receivedLiters}
                  onChange={(e) => setReceivedLitersInput(Number(e.target.value) || 0)}
                  className="min-h-11 mt-1 w-full rounded-lg border border-line-strong bg-surface-raised px-2.5 py-2.5.5 font-bold"
                />
              </div>
              <div>
                <label htmlFor="issue-nota" className="block font-semibold text-ink-muted">
                  Nota del problema
                </label>
                <input
                  id="issue-nota"
                  type="text"
                  value={issueNote}
                  onChange={(e) => setIssueNote(e.target.value)}
                  placeholder="Ej. Faltaron 500 L en mi cisterna..."
                  className="min-h-11 mt-1 w-full rounded-lg border border-line-strong bg-surface-raised px-2.5 py-2.5.5"
                />
              </div>
            </div>
            <button
              type="button"
              disabled={confirmingDelivery}
              onClick={() => void handleConfirmDelivery(false)}
              className="min-h-11 rounded-lg bg-error px-4 py-2 font-bold text-white hover:bg-error/90 disabled:opacity-50"
            >
              Enviar reporte de problema
            </button>
          </div>
        )}
      </NowCard>
    )
  } else if (deliveryOpen && myMember && !pendingConfirm) {
    now = (
      <NowCard
        tone="ok"
        icon={<Hourglass className="h-6 w-6" aria-hidden />}
        title={myMember.buyer_confirmed === false ? 'Tu reporte está en revisión' : 'Ya confirmaste tu entrega'}
      >
        <p>Esperamos a que el resto de los hogares confirme para cerrar el pedido.</p>
        {myMember.buyer_issue_note && (
          <p className="rounded-xl bg-error/10 p-3 text-xs text-error">
            <strong>Tu reporte:</strong> {myMember.buyer_received_liters?.toLocaleString('es-MX')} L recibidos — “
            {myMember.buyer_issue_note}”
          </p>
        )}
      </NowCard>
    )
  } else if (deliveryOpen) {
    now = (
      <NowCard
        tone="info"
        icon={<Truck className="h-6 w-6" aria-hidden />}
        title={phase === 'programada' ? 'Tu pipa está programada' : 'Tu pedido está pagado'}
      >
        <p>Sigue el recorrido de la pipa en el mapa. Cuando llegue podrás confirmar la entrega.</p>
      </NowCard>
    )
  } else if (biddingOpen) {
    now = (
      <BidsPanel
        order={order}
        isOrganizer={isOrganizer}
        onChosen={(o) => {
          setOrder(o)
          showToast('ok', 'Elegiste tu pipa. Ahora acepten y paguen su parte.')
        }}
      />
    )
  } else if (order.offer) {
    // Oferta lista / fondeando: firmar y pagar son un solo paso (el contrato vale solo con el pago).
    const myShare = myMember ? `$${mxn(myMember.amount_mxn)}` : ''
    const contractNote = (
      <p className="rounded-xl bg-surface-sunken px-3 py-1.5 text-xs text-ink-muted">
        El contrato solo es válido cuando se completa el pago. Si no se paga, nadie queda comprometido.
      </p>
    )
    if (awaitingPipa) {
      // La pipa aún no acepta: sin contrato, sin pago, sin tarjeta CoDi.
      now = (
        <NowCard tone="info" icon={<Hourglass className="h-6 w-6" aria-hidden />} title={`Esperando a que ${providerName} acepte`}>
          <div className="flex flex-wrap items-center gap-2">
            <RequestStateChip order={order} contractStatus={contractStatus} />
          </div>
          <p>
            {order.liters.toLocaleString('es-MX')} L · entrega {deliveryLabel(order)} · total{' '}
            <strong className="text-ink">${mxn(order.offer.total_mxn)} MXN</strong>
            {myMember ? (
              <>
                {' '}
                (tu parte: <strong className="text-ink">{myShare}</strong>)
              </>
            ) : null}
            .
          </p>
          <p className="rounded-xl bg-surface-sunken px-3 py-1.5 text-xs text-ink-muted">
            La pipa puede aceptar o rechazar tu pedido. Te avisamos. Todavía no hay contrato ni se cobra nada.
          </p>
          {isOrganizer && (
            <button
              type="button"
              onClick={() => setCancelOpen(true)}
              className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-error/30 bg-surface-raised px-4 py-2.5 text-sm font-bold text-error hover:bg-error/10 sm:w-auto"
            >
              <Ban className="h-4 w-4" aria-hidden />
              Cancelar solicitud
            </button>
          )}
        </NowCard>
      )
    } else if (myMember && !iAccepted) {
      now = (
        <NowCard tone="action" icon={<FileText className="h-6 w-6" aria-hidden />} title={`${providerName} aceptó tu pedido`}>
          <div className="flex flex-wrap items-center gap-2">
            <RequestStateChip order={order} contractStatus={contractStatus} />
          </div>
          <p>
            Total ${mxn(order.offer.total_mxn)} MXN. Firma el contrato y paga tu parte:{' '}
            <strong className="text-ink">{myShare}</strong> por {myMember.liters.toLocaleString('es-MX')} L.
          </p>
          {scheduleNode}
          {contractNote}
          <button type="button" disabled={accepting} onClick={() => setContractDialog('accept')} className={PRIMARY_BTN}>
            <CheckCircle2 className="h-4 w-4" aria-hidden />
            Firmar contrato y pagar · {myShare}
          </button>
        </NowCard>
      )
    } else if (myMember && !iPaid && order.status !== 'funding') {
      // Firmé, pero todavía no se puede pagar: falta que firmen los demás hogares.
      now = (
        <NowCard tone="info" icon={<Users className="h-6 w-6" aria-hidden />} title="Esperando a los demás hogares">
          <div className="flex flex-wrap items-center gap-2">
            <ContractStatusChip status={contractStatus} />
          </div>
          <p>
            Ya firmaste. Falta que los demás hogares firmen; en cuanto todos lo hagan podrás pagar tu parte ({myShare}).
            No se cobra nada todavía.
          </p>
          {scheduleNode}
          {contractNote}
        </NowCard>
      )
    } else if (myMember) {
      now = (
        <NowCard
          tone={iPaid ? 'ok' : 'action'}
          icon={<Wallet className="h-6 w-6" aria-hidden />}
          title={iPaid ? 'Pagaste tu parte' : 'Paga tu parte para que el contrato quede vigente'}
        >
          <div className="flex flex-wrap items-center gap-2">
            <ContractStatusChip status={contractStatus} />
          </div>
          {iPaid ? (
            <p>
              Pago recibido por CoDi. El dinero no pasa por la plataforma. La pipa sale cuando el grupo complete el total ({fundingPercent} % pagado).
            </p>
          ) : (
            contractNote
          )}
          {scheduleNode}
          <CodiPayCard
            orderId={order.id}
            paid={iPaid}
            amountMxn={myMember.amount_mxn}
            onPaid={(updated) => {
              setOrder(updated)
      void refresh()
              showToast('ok', 'Pago recibido por CoDi. El dinero no pasa por la plataforma.')
              void refresh()
            }}
            onOrder={setOrder}
          />
        </NowCard>
      )
    }
  } else if (order.mode !== 'bid') {
    // Sin oferta todavía (borrador, esperando búsqueda o sin oferta válida)
    now = (
      <NowCard
        tone={order.status === 'no_offer' ? 'warn' : isOrganizer ? 'action' : 'info'}
        icon={order.status === 'no_offer' ? <ShieldAlert className="h-6 w-6" aria-hidden /> : <Search className="h-6 w-6" aria-hidden />}
        title={
          order.status === 'no_offer'
            ? 'Nadie aceptó tus condiciones'
            : isOrganizer
              ? 'Busquemos una pipa para tu pedido'
              : 'Esperando a que se busque pipa'
        }
      >
        {order.status === 'no_offer' && <p>No se cobró nada. Puedes subir tu máximo o volver a buscar.</p>}
        {isOrganizer && order.mode !== 'direct' && (
          <button type="button" disabled={negotiating} onClick={() => void handleNegotiate()} className={PRIMARY_BTN}>
            <Search className="h-4 w-4" aria-hidden />
            {negotiating ? 'Negociando...' : 'Buscar pipa'}
          </button>
        )}
      </NowCard>
    )
  }

  const raiseBudget =
    isOrganizer && waitedLong && !contractSigned ? (
      <section aria-live="polite" className="rounded-2xl border border-ambar-500/50 bg-ambar-50 p-4 text-ink">
        <div className="flex items-start gap-2">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-ambar-500" aria-hidden />
          <div className="space-y-2 text-xs">
            {order.mode === 'direct' || order.provider_response === 'pending' ? (
              <div className="space-y-2">
                <p className="font-semibold">
                  {providerName} lleva más de 2 minutos sin aceptar tu pedido. Puede que esté ocupada: puedes seguir
                  esperando o abrir tu solicitud a otras pipas con los mismos datos.
                </p>
                <button
                  type="button"
                  disabled={searchingAnother}
                  onClick={() => void handleSearchAnother()}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-turquesa-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-turquesa-700 disabled:opacity-50"
                >
                  <Search className="h-4 w-4" aria-hidden />
                  {searchingAnother ? 'Buscando…' : 'Buscar otra pipa'}
                </button>
              </div>
            ) : (
              <>
                <p className="font-semibold">
                  Nadie ha tomado tu pedido en más de 2 minutos. Puede que tengas que subir tu máximo: con $
                  {order.max_budget.toLocaleString('es-MX')} MXN ninguna pipa acepta.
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
                      className="min-h-11 w-28 rounded-lg border border-line bg-surface-raised px-2 py-1 text-xs"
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
    ) : null

  const showTracking = !isCancelled && paidStatus && !finished && ['programada', 'en_camino', 'llego'].includes(phase ?? '')

  // ---------------------------------------------------------------- secciones secundarias
  // En escritorio van en pestañas (columna derecha); en móvil, apiladas y plegables.
  const inviteSection =
    !contractSigned && !isCancelled ? (
      <section
        className={`rounded-2xl border border-turquesa-400/40 bg-turquesa-100/70 p-4 ${
          justShared ? 'ring-2 ring-turquesa-600/30' : ''
        }`}
      >
        <div className="flex items-start gap-2.5">
          <Link2 className="mt-0.5 h-5 w-5 shrink-0 text-turquesa-700" aria-hidden />
          <div className="min-w-0 flex-1">
            <h2 className="titulo-md text-ink">Invita a tus vecinos</h2>
            <p className="text-xs text-ink-muted">
              Comparte el link para que reserven sus litros y el reparto se calcule solo.
            </p>
            {justShared && (
              <p className="mt-1 text-xs font-semibold text-turquesa-800">
                Nadie paga hasta que el grupo junta el total. Mientras tanto puedes ajustar tus litros en “Mis litros”.
              </p>
            )}
            <p className="mt-1.5 truncate rounded-lg bg-surface-raised px-2.5 py-1 font-mono text-xs text-turquesa-800 ring-1 ring-turquesa-400/40">
              {inviteUrl}
            </p>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <a
            href={whatsappUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#25D366] px-4 py-2.5 text-xs font-bold text-white hover:brightness-95"
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor" aria-hidden>
              <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8s-.4-.1-.6.1-.7.8-.8 1-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3a.4.4 0 0 0 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6a2.7 2.7 0 0 0 1.8-1.2 2.2 2.2 0 0 0 .1-1.2c0-.1-.2-.2-.5-.3Z" />
            </svg>
            WhatsApp
          </a>
          <button
            type="button"
            onClick={() => void handleCopyInvite()}
            className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-turquesa-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-turquesa-700 active:bg-turquesa-800"
          >
            {copied ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
            {copied ? 'Copiado' : 'Copiar link'}
          </button>
        </div>
      </section>
    ) : null

  const litersSection = myMember ? (
    <MyLitersCard
      key={`${order.id}-${myMember.liters}`}
      order={order}
      member={myMember}
      onSaved={(o) => {
        setOrder(o)
        showToast('ok', 'Actualizamos tus litros.')
      }}
    />
  ) : null

  const repartoSection = (
    <TablaReparto
      members={order.members}
      currentUserId={user?.id}
      currentUserRole={user?.role}
      totalMxn={order.offer?.total_mxn ?? 0}
      totalLiters={order.liters}
    />
  )

  const pipaSection = order.offer ? (
    <div className="space-y-3">
      {order.water_type && (
        <p className="flex flex-wrap items-center gap-2 rounded-xl bg-surface-sunken px-3 py-2 text-xs text-ink-muted">
          <WaterTypeBadge type={order.water_type} />
          <span>{WATER_TYPE_HELP[order.water_type]}</span>
        </p>
      )}
      <OfertaCard offer={order.offer} myShareMxn={myMember?.amount_mxn ?? null} myLiters={myMember?.liters ?? null} />
    </div>
  ) : null

  const liquidSection =
    settlement && (settlement.paid > 0 || settlement.refunded > 0) ? (
      <div className="space-y-2 rounded-2xl border border-line bg-surface-raised p-4 shadow-2xs">
        <p className="text-xs text-ink-subtle">
          {settlement.member_name} · {settlementLabel(settlement)}
        </p>
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-xl bg-surface p-3">
            <p className="nota text-ink-subtle">Pagado por CoDi</p>
            <p className="mt-0.5 cifra-md text-ink">${settlement.paid.toLocaleString('es-MX')}</p>
          </div>
          <div className={`rounded-xl p-3 ${settlement.held > 0 ? 'bg-ambar-50' : 'bg-aceptado/10'}`}>
            <p className={`nota ${settlement.held > 0 ? 'text-pendiente' : 'text-aceptado'}`}>Entrega</p>
            <p className="mt-0.5 text-sm font-medium text-ink">
              {settlement.held > 0 ? 'Por confirmar' : settlement.released > 0 ? 'Confirmada por tu hogar' : 'Sin entrega'}
            </p>
          </div>
          <div className="rounded-xl bg-azul-cielo-100 p-3">
            <p className="nota text-en-entrega">Devuelto</p>
            <p className="mt-0.5 cifra-md text-ink">${settlement.refunded.toLocaleString('es-MX')}</p>
          </div>
        </div>
        <p className="text-xs text-ink-subtle">
          El pago ya llegó a la cuenta de cobro; confirmar solo registra que recibiste el agua.
        </p>
      </div>
    ) : null

  type SideTab = { key: string; label: string; icon: ReactNode; summary?: string; flush?: boolean; node: ReactNode }
  const sideTabs: SideTab[] = []
  if (inviteSection) {
    sideTabs.push({ key: 'invitar', label: 'Invitar', icon: <Link2 className="h-4 w-4" aria-hidden />, node: inviteSection })
  }
  if (litersSection) {
    sideTabs.push({ key: 'litros', label: 'Mis litros', icon: <Droplets className="h-4 w-4" aria-hidden />, node: litersSection })
  }
  sideTabs.push({
    key: 'reparto',
    label: 'Reparto',
    icon: <Users className="h-4 w-4" aria-hidden />,
    summary: `${order.members.length} hogar(es)`,
    flush: true,
    node: repartoSection,
  })
  if (pipaSection && order.offer) {
    sideTabs.push({
      key: 'pipa',
      label: 'Pipa y precio',
      icon: <Truck className="h-4 w-4" aria-hidden />,
      summary: `$${mxn(order.offer.total_mxn)}`,
      flush: true,
      node: pipaSection,
    })
  }
  if (liquidSection) {
    sideTabs.push({
      key: 'liquidacion',
      label: 'Pagos',
      icon: <Receipt className="h-4 w-4" aria-hidden />,
      summary: settlement ? settlementLabel(settlement) : undefined,
      node: liquidSection,
    })
  }

  const activeTab =sideTabs.find((t) => t.key === tab) ?? sideTabs[0]

  const fundingSection = order.offer && !isCancelled && !awaitingPipa ? (
    <section className="rounded-2xl border border-line bg-surface-raised p-3 shadow-2xs" aria-label="Pago del grupo">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="titulo-md text-ink">Pago del grupo</h2>
        <span className="text-xs font-bold text-ink-muted">
          ${order.funding.confirmed.toLocaleString('es-MX')} / ${order.funding.total.toLocaleString('es-MX')} MXN ({fundingPercent}%)
        </span>
      </div>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={fundingPercent}
        aria-label="Avance del pago del grupo"
        className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-surface-sunken"
      >
        <div
          className={`h-full rounded-full transition-all duration-300 ${fundingPercent >= 100 ? 'bg-aceptado' : 'bg-azul-cielo-400'}`}
          style={{ width: `${fundingPercent}%` }}
        />
      </div>
      <p className="mt-1.5 text-xs text-ink-subtle">
        {fundingPercent >= 100 ? fundedLine : 'La pipa sale cuando el grupo complete el pago.'}
        {contractSigned && ' Precio y litros bloqueados por el contrato firmado.'}
      </p>
      {pendingFunding && (
        <div
          className={`mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs ${
            urgentFunding ? 'bg-ambar-50 ring-1 ring-ambar-500/50' : 'bg-surface-sunken'
          }`}
        >
          <FundingCountdown order={order} />
          {isOrganizer && !order.funding_extended && (
            <button
              type="button"
              disabled={extending}
              onClick={() => void handleExtend()}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-turquesa-600 px-3 py-1.5 font-bold text-turquesa-700 hover:bg-turquesa-100 disabled:opacity-50"
            >
              {extending ? 'Extendiendo...' : 'Extender 24 h'}
            </button>
          )}
        </div>
      )}
    </section>
  ) : null

  return (
    <div className="flex flex-col gap-3 lg:h-full lg:min-h-0">
      {softError && (
        <RetryNotice
          message="No pudimos actualizar tu pedido. Mostramos lo último que tenemos."
          onRetry={() => void refresh()}
        />
      )}
      {toast && (
        <div
          role="status"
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

      {/* Cabecera + avance */}
      <div className={`gap-3 ${isCancelled ? '' : 'xl:grid xl:grid-cols-[minmax(0,1fr)_30rem] xl:items-center'}`}>
        <header className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Link
              to="/mis-pedidos"
              aria-label="Volver a mis pedidos"
              className="-ml-2 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-turquesa-700 hover:bg-surface-sunken"
            >
              <ArrowLeft className="h-5 w-5" aria-hidden />
            </Link>
            <h1 className="titulo-xl min-w-0 break-words text-ink">{order.zone || order.address || `Pedido ${order.id}`}</h1>
            <StatusBadge
              tone={
                order.status === 'funded' || order.status === 'completed'
                  ? 'emerald'
                  : order.status === 'no_offer' || order.status === 'disputed' || rejectedByPipa
                    ? 'rose'
                    : 'sky'
              }
            >
              {biddingOpen ? 'Recibiendo ofertas' : statusText}
            </StatusBadge>
            {!isCancelled && order.offer && <RequestStateChip order={order} contractStatus={contractStatus} />}
            {contractSigned && order.contract_folio && <StatusBadge tone="emerald">Folio {order.contract_folio}</StatusBadge>}
            <WaterTypeBadge type={order.water_type} />
            {(contractSigned || (isOrganizer && !isCancelled && !finished)) && (
              <div className="flex w-full flex-wrap gap-2 sm:w-auto lg:ml-auto">
                {contractSigned && (
                  <button
                    type="button"
                    onClick={() => setContractDialog('view')}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-line bg-surface-raised px-3 py-2 text-xs font-bold text-ink hover:bg-surface-sunken"
                  >
                    <FileText className="h-4 w-4" aria-hidden />
                    Ver contrato
                  </button>
                )}
                {isOrganizer && !isCancelled && !finished && (
                  <button
                    type="button"
                    onClick={() => setCancelOpen(true)}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-error/30 bg-surface-raised px-3 py-2 text-xs font-bold text-error hover:bg-error/10"
                  >
                    <Ban className="h-4 w-4" aria-hidden />
                    {awaitingPipa ? 'Cancelar solicitud' : 'Cancelar pedido'}
                  </button>
                )}
              </div>
            )}
          </div>
          <p className="break-words text-xs text-ink-muted">
            {order.liters.toLocaleString('es-MX')} L · {whenText} · {isBid ? 'Tu oferta' : 'Máximo total'}:{' '}
            <strong>${order.max_budget.toLocaleString('es-MX')} MXN</strong> · Organiza: {order.organizer_name}
          </p>
          {order.total_adjustment && !isCancelled && (
            <p
              role="note"
              className="rounded-xl border border-ambar-500/50 bg-ambar-50 px-3 py-2 text-xs text-ink"
            >
              <strong>
                {order.total_adjustment.to_liters < order.total_adjustment.from_liters
                  ? 'El total se ajustó a los litros que sí se juntaron.'
                  : 'El total cambió porque se sumaron litros al pedido.'}
              </strong>{' '}
              Antes: {order.total_adjustment.from_liters.toLocaleString('es-MX')} L · $
              {mxn(order.total_adjustment.from_total)}
              . Ahora: {order.total_adjustment.to_liters.toLocaleString('es-MX')} L · $
              {mxn(order.total_adjustment.to_total)}
              {myMember?.amount_mxn ? ` (tu parte: $${mxn(myMember.amount_mxn)})` : ''}
              . Si se suman más vecinos, el total y la parte de cada hogar se vuelven a calcular.
            </p>
          )}
          {order.address && (
            <p className="flex items-start gap-1.5 text-xs text-ink-muted">
              <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-azul-cielo-400" aria-hidden />
              <span className="min-w-0 break-words">{order.address}</span>
            </p>
          )}
        </header>

        {!isCancelled && (
          <div className="rounded-2xl border border-line bg-surface-raised px-3 py-3 shadow-2xs">
            <OrderTimeline steps={steps} />
          </div>
        )}
      </div>

      <div className="grid gap-4 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        {/* Columna principal: lo que sigue (contrato, pago, seguimiento) */}
        <div className="min-w-0 space-y-3 lg:min-h-0 lg:overflow-y-auto lg:pr-1">
          {now}
          {!isDesktop && fundingSection}
          {showTracking && <TrackingCard live={live} arrived={arrived} />}
          {raiseBudget}

          {order.offer && (order.can_rate || order.my_rating) && (
            <RatingCard
              orderId={order.id}
              providerName={order.offer.provider.name}
              myRating={order.my_rating}
              canRate={Boolean(order.can_rate)}
              onRated={refresh}
            />
          )}

          {/* Confirmar entrega antes de que llegue la pipa (no es lo normal: va plegado) */}
          {deliveryOpen && pendingConfirm && !arrived && (
            <Collapsible title="Ya recibí mi agua" icon={<PackageCheck className="h-4 w-4" aria-hidden />}>
              <p className="text-xs text-ink-muted">
                Si la pipa ya descargó aunque el mapa no lo muestre, confirma aquí tus {myMember!.liters.toLocaleString('es-MX')} L.
              </p>
              <button
                type="button"
                disabled={confirmingDelivery}
                onClick={() => void handleConfirmDelivery(true)}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-aceptado px-4 py-2.5 text-xs font-bold text-white hover:bg-aceptado/90 disabled:opacity-50"
              >
                <CheckCircle2 className="h-4 w-4" aria-hidden />
                Recibí bien ({myMember!.liters.toLocaleString('es-MX')} L)
              </button>
            </Collapsible>
          )}

          <ReportCard order={order} onReported={refresh} />
        </div>

        {/* Columna lateral: grupo y detalles (pestañas en escritorio, apilados en móvil) */}
        <div className={`min-w-0 lg:flex lg:min-h-0 lg:flex-col ${justShared ? 'order-first lg:order-none' : ''}`}>
          {isDesktop ? (
            <>
              {fundingSection && <div className="mb-3 shrink-0">{fundingSection}</div>}
              <div
                role="tablist"
                aria-label="Detalles del pedido"
                className="flex w-full max-w-full shrink-0 gap-1 overflow-x-auto whitespace-nowrap rounded-xl bg-surface-sunken p-1 ring-1 ring-line [scrollbar-width:thin]"
              >
                {sideTabs.map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    role="tab"
                    id={`tab-${t.key}`}
                    aria-selected={activeTab.key === t.key}
                    aria-controls="panel-lateral"
                    onClick={() => setTab(t.key)}
                    className={`inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-bold transition ${
                      activeTab.key === t.key
                        ? 'bg-surface-raised text-turquesa-700 shadow-2xs'
                        : 'text-ink-muted hover:bg-surface-raised/60'
                    }`}
                  >
                    <span className="hidden 2xl:inline">{t.icon}</span>
                    {t.label}
                  </button>
                ))}
              </div>
              <div
                role="tabpanel"
                id="panel-lateral"
                aria-labelledby={`tab-${activeTab.key}`}
                className="mt-3 min-h-0 flex-1 space-y-3 overflow-y-auto pr-1"
              >
                {activeTab.node}
              </div>
            </>
          ) : (
            <div className="space-y-3">
              {sideTabs.map((t) =>
                t.key === 'invitar' || t.key === 'litros' ? (
                  <div key={t.key}>{t.node}</div>
                ) : (
                  <Collapsible key={t.key} title={t.label} icon={t.icon} summary={t.summary} flush={t.flush}>
                    {t.node}
                  </Collapsible>
                ),
              )}
            </div>
          )}
        </div>
      </div>

      <ContractDialog
        open={contractDialog !== null}
        orderId={order.id}
        mode={contractDialog ?? 'view'}
        accepting={accepting}
        myShareMxn={myMember?.amount_mxn ?? null}
        myLiters={myMember?.liters ?? null}
        fallback={
          order.offer
            ? { provider: order.offer.provider.name, liters: order.liters, total: order.offer.total_mxn }
            : null
        }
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
