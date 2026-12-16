import {
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Droplets,
  HandCoins,
  Home,
  Info,
  Loader2,
  Navigation,
  Route,
  Truck,
  Users,
  Zap,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { ApiError, createBidOrder, getWeather, updateMyLiters, useApi } from '../api'
import { ConfirmedLocationCard, LocationFields } from '../components/client/LocationFields'
import { PenaltyBanner } from '../components/client/PenaltyBanner'
import { SchedulePicker } from '../components/client/SchedulePicker'
import { StepIndicator } from '../components/client/StepIndicator'
import { TaxBreakdown, WeatherChip } from '../components/client/TaxBreakdown'
import { WaterTypeBadge, WaterTypeSelector } from '../components/client/WaterTypeBadge'
import { FleetMarkers } from '../components/map/FleetMarkers'
import { MapBase } from '../components/map/MapBase'
import { PinLayer } from '../components/map/PinLayer'
import { ProviderReputation } from '../components/TierBadge'
import { IZTAPALAPA, serverNowS, syncServerClock } from '../fleet/sim'
import { useFleet } from '../hooks/useFleet'
import { useAddressSuggestion } from '../hooks/useAddressSuggestion'
import { useLocate } from '../hooks/useLocate'
import { mxn, scheduleLabel } from '../lib/format'
import {
  composeAddress,
  isAddressValid,
  MAX_STREET,
  isInMexico,
  OUTSIDE_MEXICO_MSG,
  type ConfirmedLocation,
} from '../lib/location'
import { clientBlockedMessage } from '../lib/penalties'
import type {
  AddressResult,
  LatLngTuple,
  Order,
  Quote,
  QuotesResponse,
  TooSmallQuote,
  WaterType,
  Weather,
} from '../types'

const LITER_CHIPS = [1000, 2500, 5000, 10000]
const GROUP_CHIPS = [5000, 10000, 15000, 20000]
const FUNDING_HOURS = [6, 12, 24, 48]
const STEPS = ['Ubicación', 'Litros', 'Horario', 'Pipa', 'Confirmar']

function median(nums: number[]): number {
  if (nums.length === 0) return 0
  const a = [...nums].sort((x, y) => x - y)
  const mid = Math.floor(a.length / 2)
  return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2
}

/** Chips + campo numérico de litros (usado para "mis litros" y "litros del grupo"). */
function LitersInput({
  id,
  label,
  value,
  chips,
  onChange,
  hint,
}: {
  id: string
  label: string
  value: number
  chips: number[]
  onChange: (n: number) => void
  hint?: string
}) {
  return (
    <div>
      <span className="etiqueta text-ink-muted" id={`${id}-label`}>
        {label}
      </span>
      <div className="mt-2 grid grid-cols-4 gap-2" role="group" aria-labelledby={`${id}-label`}>
        {chips.map((n) => (
          <button
            key={n}
            type="button"
            onClick={() => onChange(n)}
            aria-pressed={value === n}
            className={`min-h-11 rounded-xl px-2 py-3 text-sm font-bold transition ${
              value === n
                ? 'bg-turquesa-600 text-white'
                : 'bg-surface-sunken text-ink-muted ring-1 ring-line hover:bg-azul-cielo-100'
            }`}
          >
            {n.toLocaleString('es-MX')}
          </button>
        ))}
      </div>
      <label htmlFor={id} className="mt-3 block etiqueta text-ink-muted">
        Otra cantidad
      </label>
      <div className="relative mt-1">
        <input
          id={id}
          type="number"
          min={100}
          step={100}
          inputMode="numeric"
          value={value || ''}
          onChange={(e) => onChange(Math.max(0, Number(e.target.value) || 0))}
          aria-describedby={hint ? `${id}-hint` : undefined}
          className="w-full rounded-xl border border-line-strong bg-surface-raised py-2.5 pr-10 pl-3 text-lg font-extrabold"
        />
        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm font-bold text-ink-subtle">
          L
        </span>
      </div>
      {hint && (
        <p id={`${id}-hint`} className="mt-1.5 nota text-ink-subtle">
          {hint}
        </p>
      )}
    </div>
  )
}

const PRIMARY =
  'inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-turquesa-600 px-4 py-3 text-sm font-bold text-white hover:bg-turquesa-700 active:bg-turquesa-800 disabled:opacity-50'

// ---------------------------------------------------------------- página

/**
 * Pedir pipa en 4 pasos: Ubicación (se confirma) → Litros (solo o con vecinos) → Pipa y precio →
 * Confirmar (pagar el precio de la pipa o proponer el mío).
 * No se manda nada al servidor hasta el último paso; mover el pin obliga a confirmar otra vez.
 */
/** Datos para volver a buscar pipa desde un pedido con oferta (misma dirección y litros). */
interface RetryState {
  lat: number
  lng: number
  address: string | null
  liters: number
  shared?: boolean
  water_type?: WaterType | null
  step?: number
}

export function PedirPipaPage() {
  const { request } = useApi()
  const navigate = useNavigate()
  const routeState = useLocation().state as { retry?: RetryState } | null
  const retry = routeState?.retry && Number.isFinite(routeState.retry.lat) && Number.isFinite(routeState.retry.lng)
    ? routeState.retry
    : null
  const [waterType, setWaterType] = useState<WaterType>(retry?.water_type ?? 'potable')
  const { trucks } = useFleet(20000, waterType)

  // Paso 1: ubicación (el pin se mueve libre hasta que se confirma)
  const [pos, setPos] = useState<LatLngTuple>(retry ? [retry.lat, retry.lng] : IZTAPALAPA)
  const [street, setStreet] = useState(retry?.address ?? '')
  const [refs, setRefs] = useState('')
  const [loc, setLoc] = useState<ConfirmedLocation | null>(
    retry
      ? { lat: retry.lat, lng: retry.lng, street: retry.address ?? '', refs: '', address: retry.address ?? '' }
      : null,
  )
  const [focus, setFocus] = useState<{ lat: number; lng: number; seq: number } | null>(null)
  const focusSeq = useRef(0)
  const [outsideNote, setOutsideNote] = useState<string | null>(null)

  const [step, setStep] = useState(retry ? (retry.step ?? 3) : 0)
  const [collapsed, setCollapsed] = useState(false)

  // Paso 2: ¿para quién? Solo el hogar, o compartida (cada hogar paga su parte)
  const [shared, setShared] = useState(Boolean(retry?.shared))
  const [liters, setLiters] = useState(retry && !retry.shared ? retry.liters : 2500) // los míos (o todos, si es solo para mi casa)
  const [groupLiters, setGroupLiters] = useState(retry?.shared ? retry.liters : 10000) // total con vecinos
  const totalLiters = shared ? Math.max(liters, groupLiters) : liters
  const [quotes, setQuotes] = useState<Quote[]>([])
  const [tooSmall, setTooSmall] = useState<TooSmallQuote[]>([])
  const [loadingQuotes, setLoadingQuotes] = useState(false)
  const [quotesError, setQuotesError] = useState<string | null>(null)
  // Tras ~4 s buscando, avisamos que el servidor puede estar despertando.
  const [slowQuotes, setSlowQuotes] = useState(false)
  useEffect(() => {
    if (!loadingQuotes) return
    const id = window.setTimeout(() => setSlowQuotes(true), 4000)
    return () => {
      window.clearTimeout(id)
      setSlowQuotes(false)
    }
  }, [loadingQuotes])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  // Al elegir una pipa (en el mapa o en la lista) su tarjeta se lleva a la vista. Solo cuando cambia la selección.
  useEffect(() => {
    if (selectedId === null) return
    const el = document.getElementById(`pipa-card-${selectedId}`)
    if (!el) return
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    el.scrollIntoView({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' })
  }, [selectedId])

  // Paso 4: confirmar; ¿cuánto quieres pagar? El precio de la pipa o el mío (estilo DiDi)
  const [chosen, setChosen] = useState<Quote | null>(null)
  const [payChoice, setPayChoice] = useState<'listed' | 'offer'>('listed')
  const [offerInput, setOfferInput] = useState('')
  // Con pipa elegida: mandar la oferta solo a ella o a todas las cercanas.
  const [offerTo, setOfferTo] = useState<'one' | 'all'>('one')
  const [offerError, setOfferError] = useState<string | null>(null)
  const [minSuggested, setMinSuggested] = useState<number | null>(null)
  const [offering, setOffering] = useState(false)
  const [fundingHours, setFundingHours] = useState<number>(24)
  // Cuándo la quiere (se elige en el paso 2, junto a los litros): null = lo antes posible (hoy), o la hora
  // programada (ISO). El paso de pipas solo lista las que pueden a ese momento.
  const [schedAt, setSchedAt] = useState<string | null>(null)
  const [scheduleStale, setScheduleStale] = useState(false)
  const [unavailableCount, setUnavailableCount] = useState(0)
  const [alternatives, setAlternatives] = useState<{ at: string | null; count: number }[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)

  // Clima del punto (se refresca al mover el pin ~0.1°)
  const [weather, setWeather] = useState<Weather | null>(null)
  const weatherKey = `${pos[0].toFixed(1)},${pos[1].toFixed(1)}`

  function focusOn(lat: number, lng: number) {
    focusSeq.current += 1
    setFocus({ lat, lng, seq: focusSeq.current })
  }

  const {
    lookup,
    applyText,
    loading: loadingAddress,
    failed: addressFailed,
    suggestion,
    useSuggestion,
  } = useAddressSuggestion(street, setStreet)
  /** Aviso tras elegir una calle sin número: el pin aún hay que ajustarlo. */
  const [pinHint, setPinHint] = useState<string | null>(null)

  /** Pin movido a mano (toque o arrastre): se completa la dirección de ese punto. */
  function movePin(p: LatLngTuple) {
    setOutsideNote(null)
    setPinHint(null)
    setPos(p)
    lookup(p[0], p[1])
  }

  /** Dirección elegida del buscador: mueve el pin y completa la calle; aún hay que confirmar. */
  function pickAddress(r: AddressResult) {
    if (!isInMexico(r.lat, r.lng)) {
      setOutsideNote(OUTSIDE_MEXICO_MSG)
      return
    }
    setOutsideNote(null)
    setPos([r.lat, r.lng])
    focusOn(r.lat, r.lng)
    applyText(r.label.slice(0, MAX_STREET))
    setPinHint(r.number ? null : 'Ubicamos la calle; ajusta el pin a tu puerta.')
  }

  const { note: geoNote, locate, locating } = useLocate((here, explicit) => {
    if (loc) return
    setOutsideNote(null)
    setPinHint(null)
    setPos(here)
    focusOn(here[0], here[1])
    // el botón "usar mi ubicación" sí reemplaza lo escrito; la ubicación automática no
    lookup(here[0], here[1], explicit)
  })

  const locLat = loc?.lat
  const locLng = loc?.lng
  // Cotizaciones: solo con la ubicación confirmada; al cambiar litros (con retardo) y cada 20 s.
  useEffect(() => {
    if (locLat === undefined || locLng === undefined) return
    let cancelled = false
    const load = async (showSpinner: boolean) => {
      if (showSpinner) setLoadingQuotes(true)
      try {
        const res = await request<QuotesResponse>(
          `/api/quotes?lat=${locLat.toFixed(6)}&lng=${locLng.toFixed(6)}&liters=${Math.max(1, Math.round(totalLiters))}&water_type=${waterType}&include_too_small=1${schedAt ? `&at=${encodeURIComponent(schedAt)}` : ''}`,
        )
        if (cancelled) return
        syncServerClock(res.server_time)
        setQuotes(res.quotes ?? [])
        setTooSmall(res.too_small ?? [])
        setUnavailableCount(res.unavailable_count ?? 0)
        setAlternatives(res.alternatives ?? [])
        setQuotesError(null)
      } catch (err) {
        if (cancelled) return
        if (err instanceof ApiError && err.code === 'invalid_scheduled_at') {
          // La hora elegida ya quedó a menos de 1 h (pasó el tiempo): hay que elegir otra.
          setSchedAt(null)
          setScheduleStale(true)
          setStep((s) => (s >= 3 ? 2 : s))
        } else {
          setQuotesError(err instanceof Error ? err.message : 'No se pudieron cotizar pipas.')
        }
      } finally {
        if (!cancelled) setLoadingQuotes(false)
      }
    }
    const t = window.setTimeout(() => void load(true), 350)
    const iv = window.setInterval(() => void load(false), 20000)
    return () => {
      cancelled = true
      window.clearTimeout(t)
      window.clearInterval(iv)
    }
  }, [request, locLat, locLng, totalLiters, waterType, schedAt])

  useEffect(() => {
    let cancelled = false
    const [lat, lng] = weatherKey.split(',').map(Number)
    getWeather(request, lat, lng)
      .then((w) => {
        if (!cancelled) setWeather(w)
      })
      .catch(() => {
        // el clima es informativo: si falla, no se muestra
      })
    return () => {
      cancelled = true
    }
  }, [request, weatherKey])

  // Cotización de la misma pipa solo para MIS litros: base del ahorro y de lo que pagarías si nadie se une.
  const [soloQuote, setSoloQuote] = useState<{ provider_id: number; liters: number; total: number } | null>(null)
  const soloProviderId = chosen?.provider_id
  useEffect(() => {
    if (!shared || soloProviderId === undefined || locLat === undefined || locLng === undefined) return
    if (liters >= totalLiters) return
    let cancelled = false
    const t = window.setTimeout(() => {
      request<QuotesResponse>(
        `/api/quotes?lat=${locLat.toFixed(6)}&lng=${locLng.toFixed(6)}&liters=${Math.max(1, Math.round(liters))}&water_type=${waterType}${schedAt ? `&at=${encodeURIComponent(schedAt)}` : ''}`,
      )
        .then((res) => {
          const q = (res.quotes ?? []).find((x) => x.provider_id === soloProviderId)
          if (!cancelled && q) setSoloQuote({ provider_id: soloProviderId, liters, total: q.total })
        })
        .catch(() => {
          // sin cotización individual no se muestra el ahorro
        })
    }, 350)
    return () => {
      cancelled = true
      window.clearTimeout(t)
    }
  }, [request, shared, soloProviderId, locLat, locLng, liters, totalLiters, waterType, schedAt])

  // El servidor ya solo manda las pipas que pueden a la hora elegida: son las de referencia para ofertar.
  const openQuotes = quotes
  const cheapest = openQuotes.length ? Math.min(...openQuotes.map((q) => q.total)) : 0
  const medianTotal = median(openQuotes.map((q) => q.total))
  const offerValue = Number(offerInput) || 0
  /** Lo que me toca de un monto del grupo (proporcional a mis litros). */
  const partOf = (total: number) => (shared && totalLiters > 0 ? (total * liters) / totalLiters : total)

  const liveChosen = chosen ? (quotes.find((q) => q.provider_id === chosen.provider_id) ?? chosen) : null
  // Con pipa elegida se puede pagar su precio o proponer el mío; sin pipa elegida solo se propone.
  const isOffer = payChoice === 'offer' || liveChosen === null
  const nowMs = serverNowS() * 1000
  // null = lo antes posible; así se manda (sin scheduled_at) en pedido directo, oferta a una pipa y oferta a todas.
  const scheduledAt = schedAt
  const counterOffer = isOffer && liveChosen !== null && offerValue > 0 && offerValue < liveChosen.total
  const sendsBid = isOffer && offerValue > 0 && (liveChosen === null || offerValue < liveChosen.total)

  // ---- navegación entre pasos

  function confirmLocation() {
    if (!isAddressValid(street)) return
    setLoc({ lat: pos[0], lng: pos[1], street: street.trim(), refs: refs.trim(), address: composeAddress(street, refs) })
    setStep(1)
  }

  /** Cambiar la ubicación invalida lo que dependía de ella: hay que confirmar de nuevo. */
  function changeLocation() {
    setLoc(null)
    setChosen(null)
    setSelectedId(null)
    setQuotes([])
    setTooSmall([])
    setStep(0)
    setCollapsed(false)
  }

  function goBack() {
    if (step === 1) changeLocation()
    else setStep((s) => Math.max(0, s - 1))
    setSubmitError(null)
  }

  function pickQuote(q: Quote) {
    setSelectedId(q.provider_id)
    focusOn(q.lat, q.lng)
  }

  function startConfirm(q: Quote, choice: 'listed' | 'offer' = 'listed') {
    setChosen(q)
    setPayChoice(choice)
    setOfferTo('one')
    setOfferInput('')
    setOfferError(null)
    setMinSuggested(null)
    setFundingHours(24)
    setSubmitError(null)
    setCollapsed(false)
    setStep(4)
  }

  /** Sin elegir una pipa: se propone un precio y las pipas cercanas responden. */
  function startOffer() {
    setChosen(null)
    setPayChoice('offer')
    setOfferError(null)
    setMinSuggested(null)
    setFundingHours(24)
    setSubmitError(null)
    setStep(4)
  }

  /** Cambiar el tipo de agua cambia las pipas disponibles: se descarta la selección anterior. */
  function changeWaterType(w: WaterType) {
    if (w === waterType) return
    setWaterType(w)
    setSelectedId(null)
    setChosen(null)
    setQuotes([])
    setTooSmall([])
  }

  /** Cambia el total de litros (p. ej. a lo que carga una pipa) cuidando que alcance con los míos. */
  function setTotal(n: number) {
    if (shared) {
      setGroupLiters(n)
      setLiters((m) => Math.min(m, n))
    } else {
      setLiters(n)
    }
  }

  // ---- envío (solo con la ubicación confirmada)

  /** Pedido creado: si es compartido, mis litros quedan como los míos y se invita a los vecinos. */
  async function finish(order: Order) {
    if (shared) {
      if (liters < totalLiters) {
        try {
          await updateMyLiters(request, order.id, Math.round(liters))
        } catch {
          // se puede ajustar luego en "¿Cuántos litros necesitas?" del pedido
        }
      }
      navigate(`/pedido/${order.id}`, { state: { invite: true } })
    } else {
      navigate(`/pedido/${order.id}`)
    }
  }

  async function sendOffer(amount: number) {
    if (!loc) return
    setOffering(true)
    setOfferError(null)
    setMinSuggested(null)
    try {
      const order = await createBidOrder(request, {
        liters: Math.round(totalLiters),
        lat: loc.lat,
        lng: loc.lng,
        address: loc.address,
        offer_total: Math.round(amount * 100) / 100,
        water_type: waterType,
        funding_hours: shared ? fundingHours : undefined,
        provider_id: liveChosen && offerTo === 'one' ? liveChosen.provider_id : undefined,
        scheduled_at: scheduledAt ?? undefined,
      })
      await finish(order)
    } catch (err) {
      if (err instanceof ApiError && err.code === 'offer_too_low') {
        const min = Number(err.details?.min_suggested)
        setMinSuggested(Number.isFinite(min) && min > 0 ? min : null)
        setOfferError(
          Number.isFinite(min) && min > 0
            ? `Tu oferta está muy baja para esta zona. Prueba con al menos $${mxn(min)}.`
            : 'Tu oferta está muy baja para esta zona. Súbela un poco.',
        )
      } else if (err instanceof ApiError && err.code === 'water_type_mismatch') {
        setOfferError('Ese tipo de agua no coincide con el de la pipa. Cambia el tipo de agua o elige otra pipa.')
      } else {
        setOfferError(clientBlockedMessage(err) ?? (err instanceof Error ? err.message : 'No se pudo enviar tu oferta.'))
      }
      setOffering(false)
    }
  }

  async function handleConfirm() {
    if (!loc) return
    setSubmitError(null)
    // Precio propio (estilo DiDi): menos que el de la pipa, o sin pipa elegida. Se manda como
    // oferta a las pipas cercanas; aceptan o contraofertan y tú eliges.
    if (sendsBid) {
      setSubmitting(true)
      await sendOffer(offerValue)
      setSubmitting(false)
      return
    }
    if (!liveChosen) return
    setSubmitting(true)
    try {
      const order = await request<Order>('/api/orders/direct', {
        method: 'POST',
        body: {
          provider_id: liveChosen.provider_id,
          liters: Math.round(totalLiters),
          lat: loc.lat,
          lng: loc.lng,
          address: loc.address,
          water_type: waterType,
          funding_hours: shared ? fundingHours : undefined,
          scheduled_at: scheduledAt ?? undefined,
        },
      })
      await finish(order)
    } catch (err) {
      setSubmitError(
        (err instanceof ApiError && err.code === 'water_type_mismatch'
          ? 'Esa pipa no ofrece el tipo de agua que elegiste. Elige otra pipa o cambia el tipo de agua.'
          : null) ??
          clientBlockedMessage(err) ?? (err instanceof Error ? err.message : 'No se pudo crear el pedido.'))
      setSubmitting(false)
    }
  }

  const busy = submitting || offering

  // ---- pie con la acción principal de cada paso
  const groupTooSmall = shared && groupLiters < liters
  let footer: React.ReactNode = null
  if (step === 0) {
    footer = (
      <>
        <button type="button" disabled={!isAddressValid(street)} onClick={confirmLocation} className={PRIMARY}>
          <CheckCircle2 className="h-4 w-4" aria-hidden />
          Confirmar ubicación
        </button>
        {!isAddressValid(street) && (
          <p className="mt-1.5 nota text-ink-subtle">Escribe la calle y el número para poder confirmar.</p>
        )}
      </>
    )
  } else if (step === 1) {
    footer = (
      <button
        type="button"
        disabled={liters < 100 || groupTooSmall}
        onClick={() => setStep(2)}
        className={PRIMARY}
      >
        {shared
          ? `Continuar · tus ${liters.toLocaleString('es-MX')} L de ${totalLiters.toLocaleString('es-MX')} L`
          : `Continuar con ${liters.toLocaleString('es-MX')} L`}
      </button>
    )
  } else if (step === 2) {
    footer = (
      <button type="button" onClick={() => setStep(3)} className={PRIMARY}>
        <Truck className="h-4 w-4 shrink-0" aria-hidden />
        Ver pipas disponibles
      </button>
    )
  } else if (step === 3) {
    const sel = quotes.find((q) => q.provider_id === selectedId)
    footer = (
      <div className="flex flex-col gap-2">
        <button type="button" disabled={!sel} onClick={() => sel && startConfirm(sel)} className={PRIMARY}>
          <Truck className="h-4 w-4 shrink-0" aria-hidden />
          <span className="min-w-0 truncate">
            {sel
              ? `Pagar lo que pide ${sel.name} · $${mxn(sel.total)}`
              : 'Toca una pipa para elegirla'}
          </span>
        </button>
        <div className={`grid grid-cols-1 gap-2 ${sel ? 'min-[480px]:grid-cols-2 lg:grid-cols-2' : ''}`}>
          {sel && (
            <button
              type="button"
              onClick={() => startConfirm(sel, 'offer')}
              className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-turquesa-600 bg-surface-raised px-2 py-2 text-center text-xs font-bold leading-tight text-turquesa-700 hover:bg-turquesa-100"
            >
              <HandCoins className="h-4 w-4 shrink-0" aria-hidden />
              <span className="min-w-0 break-words">Ofrecer mi precio a {sel.name}</span>
            </button>
          )}
          <button
            type="button"
            onClick={startOffer}
            className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-line-strong bg-surface-raised px-2 py-2 text-center text-xs font-bold leading-tight text-ink-muted hover:bg-surface-sunken"
          >
            <HandCoins className="h-4 w-4 shrink-0" aria-hidden />
            {openQuotes.length > 0 ? 'Ofrecer a todas las cercanas' : 'Proponer mi precio'}
          </button>
        </div>
      </div>
    )
  } else if (step === 4) {
    const needsPrice = isOffer && !(offerValue > 0)
    footer = (
      <>
        {submitError && (
          <p role="alert" className="mb-2 rounded-xl border border-error/30 bg-error/10 px-3 py-2 text-xs font-semibold text-error">
            {submitError}
          </p>
        )}
        <button type="button" disabled={busy || needsPrice} onClick={() => void handleConfirm()} className={PRIMARY}>
          {sendsBid ? <HandCoins className="h-4 w-4" aria-hidden /> : <Navigation className="h-4 w-4" aria-hidden />}
          {needsPrice
            ? 'Escribe tu precio'
            : sendsBid
              ? busy
                ? 'Enviando oferta...'
                : `Ofertar $${mxn(offerValue)}`
              : busy
                ? 'Creando pedido...'
                : `Pedir pipa · $${mxn(liveChosen?.total ?? 0)}`}
        </button>
        <p className="mt-1.5 nota text-ink-subtle">
          {shared
            ? 'No se cobra nada ahora. Al pedir te damos un link de WhatsApp para invitar a tus vecinos; nadie paga hasta que el grupo junta el total.'
            : 'No se cobra nada ahora: pagas hasta que la pipa acepta y tú confirmas el precio final.'}
        </p>
      </>
    )
  }

  const quoteList = (list: Quote[]) => (
    <ul className="mt-2 space-y-2">
      {list.map((q) => {
        const active = selectedId === q.provider_id
        return (
          <li key={q.provider_id} id={`pipa-card-${q.provider_id}`}>
            <div
              className={`rounded-2xl border p-3 transition ${
                active
                  ? 'border-turquesa-600 bg-turquesa-100/60 ring-2 ring-turquesa-600/20'
                  : 'border-line bg-surface-raised'
              }`}
            >
              <button
                type="button"
                onClick={() => pickQuote(q)}
                aria-pressed={active}
                className="block w-full text-left"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-extrabold text-ink">{q.name}</p>
                    <p className="truncate nota text-ink-subtle">
                      {q.driver} · {q.plate}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="cifra-md text-ink">${mxn(q.total)}</p>
                    {shared && (
                      <p className="nota font-bold text-turquesa-700">Tu parte ≈ ${mxn(partOf(q.total))}</p>
                    )}
                  </div>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <ProviderReputation
                    rating={q.rating}
                    count={q.rating_count}
                    tier={q.tier}
                    isNew={q.is_new}
                    penalized={q.penalized}
                  />
                  <WaterTypeBadge type={q.water_type} />
                  {q.capacity_l != null && (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-ink-muted">
                      <Droplets className="h-3.5 w-3.5" aria-hidden />
                      Carga {q.capacity_l.toLocaleString('es-MX')} L
                    </span>
                  )}
                  {schedAt ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-turquesa-100/60 px-2 py-0.5 text-xs font-bold text-ink ring-1 ring-turquesa-600/30">
                      <CalendarClock className="h-3.5 w-3.5" aria-hidden />
                      Agendada · {scheduleLabel(schedAt, serverNowS() * 1000)}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-turquesa-100/60 px-2 py-0.5 text-xs font-bold text-ink ring-1 ring-turquesa-600/30">
                      <Zap className="h-3.5 w-3.5" aria-hidden />
                      Entrega inmediata · {q.eta_min} min
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1 text-xs text-ink-muted">
                    <Route className="h-3.5 w-3.5" aria-hidden />
                    {q.distance_km.toLocaleString('es-MX', { maximumFractionDigits: 1 })} km
                  </span>
                </div>
                <p className="mt-1.5 nota text-ink-subtle">
                  Agua ${mxn(q.breakdown.water)} · Distancia ${mxn(q.breakdown.distance)} · Servicio $
                  {mxn(q.breakdown.fixed_fee)}
                </p>
                {q.weather && q.weather.label !== 'Clima normal' && (
                  <div className="mt-1.5">
                    <WeatherChip weather={q.weather} />
                  </div>
                )}
              </button>
              {q.taxes && (
                <div className="mt-1.5">
                  <TaxBreakdown taxes={q.taxes} weatherAdj={q.breakdown.weather_adj} />
                </div>
              )}
            </div>
          </li>
        )
      })}
    </ul>
  )

  const stepTitle = ['¿Dónde te entregamos?', '¿Cuántos litros?', '¿Cuándo la necesitas?', 'Elige tu pipa', 'Revisa y pide'][step]

  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden lg:flex-row">
      {/* Mapa: arriba (~40 % de la altura) en móvil y tableta; a la derecha, a toda la altura, en escritorio */}
      <div
        className={`isolate min-h-28 lg:h-auto lg:flex-1 ${collapsed ? 'flex-1' : step === 0 ? 'basis-[38%] shrink-0 grow-0' : 'basis-[26%] shrink-0 grow-0'}`}
      >
        <MapBase center={pos} zoom={14} label="Mapa de pipas disponibles">
          <PinLayer
            pos={pos}
            onMove={movePin}
            onOutside={() => setOutsideNote(OUTSIDE_MEXICO_MSG)}
            draggable={!loc}
            focus={focus}
          />
          <FleetMarkers trucks={trucks} selectedId={selectedId} onSelect={setSelectedId} />
        </MapBase>
      </div>

      {/* Panel de pasos: debajo del mapa (móvil/tableta) o columna izquierda con scroll propio (escritorio) */}
      <aside
        aria-label="Pedir pipa"
        className={`relative z-10 flex min-h-0 flex-col overflow-hidden border-t border-line bg-surface-raised shadow-[0_-6px_20px_rgba(11,37,69,0.12)] lg:order-first lg:w-[26rem] lg:flex-none lg:border-r lg:border-t-0 lg:shadow-none xl:w-[30rem] ${
          collapsed ? 'shrink-0' : 'flex-1'
        }`}
      >
        <div className="shrink-0 px-4 pt-1.5 pb-2">
          <div className="mb-0.5 flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1">
              {step > 0 && (
                <button
                  type="button"
                  onClick={goBack}
                  aria-label={step === 1 ? 'Cambiar la ubicación' : 'Paso anterior'}
                  className="-ml-2 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-ink-muted hover:bg-surface-sunken"
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden />
                </button>
              )}
              <h1 className="titulo-md truncate text-ink">{stepTitle}</h1>
            </div>
            <button
              type="button"
              onClick={() => setCollapsed((v) => !v)}
              aria-expanded={!collapsed}
              aria-label={collapsed ? 'Mostrar panel' : 'Ocultar panel'}
              className="-mr-2 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-ink-muted hover:bg-surface-sunken lg:hidden"
            >
              {collapsed ? <ChevronUp className="h-5 w-5" aria-hidden /> : <ChevronDown className="h-5 w-5" aria-hidden />}
            </button>
          </div>
          <StepIndicator steps={STEPS} current={step} label="Pasos para pedir tu pipa" />
        </div>

        <div className={`min-h-0 flex-1 flex-col lg:flex ${collapsed ? 'hidden' : 'flex'}`}>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 pb-4 pt-2">
            <PenaltyBanner />

            {step > 0 && loc && <ConfirmedLocationCard address={loc.address} onChange={changeLocation} compact />}

            {/* ---------------------------------------------- 1. Ubicación */}
            {step === 0 && (
              <>
                <div className="flex justify-end">
                  <WeatherChip weather={weather ?? undefined} label={weather ? weather.label : undefined} />
                </div>
                <LocationFields
                  street={street}
                  refs={refs}
                  onStreet={setStreet}
                  onRefs={setRefs}
                  onLocate={locate}
                  loadingAddress={loadingAddress}
                  locating={locating}
                  suggestion={suggestion}
                  onUseSuggestion={useSuggestion}
                  note={
                    outsideNote ??
                    pinHint ??
                    (addressFailed ? 'No pudimos obtener la dirección de ese punto. Escríbela o ajusta el pin.' : null) ??
                    geoNote
                  }
                  bias={{ lat: pos[0], lng: pos[1] }}
                  onPickResult={pickAddress}
                />
              </>
            )}

            {/* ---------------------------------------------- 2. Litros */}
            {step === 1 && (
              <>
                <fieldset>
                  <legend className="etiqueta text-ink-muted">¿Para quién es la pipa?</legend>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2" role="radiogroup" aria-label="¿Para quién es la pipa?">
                    {(
                      [
                        [false, 'Solo para mi casa', 'Pides los litros de tu hogar y pagas todo.', Home],
                        [true, 'La compartimos con vecinos', 'Cada hogar pone sus litros y paga solo su parte.', Users],
                      ] as const
                    ).map(([val, title, desc, Icon]) => (
                      <button
                        key={title}
                        type="button"
                        role="radio"
                        aria-checked={shared === val}
                        onClick={() => setShared(val)}
                        className={`flex min-h-11 items-start gap-2.5 rounded-2xl border p-3 text-left transition ${
                          shared === val
                            ? 'border-turquesa-600 bg-turquesa-100/60 ring-2 ring-turquesa-600/20'
                            : 'border-line bg-surface-raised hover:bg-surface-sunken'
                        }`}
                      >
                        <Icon className="mt-0.5 h-5 w-5 shrink-0 text-turquesa-600" aria-hidden />
                        <span className="min-w-0">
                          <span className="block text-sm font-extrabold text-ink">{title}</span>
                          <span className="block nota text-ink-subtle">{desc}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                </fieldset>

                <WaterTypeSelector value={waterType} onChange={changeWaterType} />

                <LitersInput
                  id="pedir-litros"
                  label={shared ? '¿Cuántos litros quieres tú?' : 'Litros que necesitas'}
                  value={liters}
                  chips={LITER_CHIPS}
                  onChange={setLiters}
                  hint={
                    shared
                      ? undefined
                      : 'Cada pipa carga una cantidad distinta: en el siguiente paso verás cuáles alcanzan para tu pedido.'
                  }
                />

                {shared && (
                  <>
                    <LitersInput
                      id="pedir-litros-grupo"
                      label="¿Cuántos litros en total calculas con tus vecinos?"
                      value={groupLiters}
                      chips={GROUP_CHIPS}
                      onChange={setGroupLiters}
                      hint="Suma los litros de todos los hogares, contigo. Por ejemplo, 4 hogares × 2,500 L = 10,000 L."
                    />
                    {groupTooSmall && (
                      <p role="alert" className="rounded-xl border border-error/30 bg-error/10 px-3 py-2 text-xs font-semibold text-error">
                        El total del grupo no puede ser menor que tus litros.
                      </p>
                    )}
                    <p className="nota text-ink-subtle">
                      Después de pedir te damos un link de WhatsApp para invitar a tus vecinos. Nadie paga hasta que el
                      grupo junta el total.
                    </p>
                  </>
                )}
              </>
            )}

            {/* ---------------------------------------------- 3. Horario */}
            {step === 2 && (
              <>
                <p className="flex flex-wrap items-center gap-x-2 text-sm font-bold text-ink">
                  {shared
                    ? `${totalLiters.toLocaleString('es-MX')} L en total · tus ${liters.toLocaleString('es-MX')} L`
                    : `${liters.toLocaleString('es-MX')} L`}
                  <WaterTypeBadge type={waterType} />
                </p>
                {scheduleStale && (
                  <p role="alert" className="rounded-xl border border-ambar-500/40 bg-ambar-50 px-3 py-2 text-xs font-semibold text-ink">
                    La hora que elegiste ya no está disponible (debe ser dentro de al menos 1 hora). Elige otra.
                  </p>
                )}
                <SchedulePicker
                  value={schedAt}
                  nowMs={nowMs}
                  onAsap={() => {
                    setScheduleStale(false)
                    setSchedAt(null)
                    setChosen(null)
                    setSelectedId(null)
                  }}
                  onSchedule={(iso) => {
                    setScheduleStale(false)
                    setSchedAt(iso)
                    setChosen(null)
                    setSelectedId(null)
                  }}
                />
              </>
            )}

            {/* ---------------------------------------------- 4. Pipa y precio */}
            {step === 3 && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-bold text-ink">
                    {shared
                      ? `${totalLiters.toLocaleString('es-MX')} L en total · tus ${liters.toLocaleString('es-MX')} L`
                      : `${liters.toLocaleString('es-MX')} L`}
                  </p>
                  <WaterTypeBadge type={waterType} />
                  <button
                    type="button"
                    onClick={() => setStep(1)}
                    className="inline-flex min-h-11 items-center text-xs font-semibold text-turquesa-700 hover:underline"
                  >
                    Cambiar
                  </button>
                  <WeatherChip weather={weather ?? undefined} label={weather ? weather.label : undefined} />
                </div>
                <div className="flex items-center justify-between gap-2 rounded-xl bg-surface-sunken px-3 py-1 text-xs font-semibold text-ink">
                  <p className="flex min-w-0 items-center gap-1.5">
                    {schedAt ? (
                      <CalendarClock className="h-4 w-4 shrink-0 text-turquesa-600" aria-hidden />
                    ) : (
                      <Zap className="h-4 w-4 shrink-0 text-turquesa-600" aria-hidden />
                    )}
                    <span className="min-w-0 break-words">
                      {schedAt ? `Entrega agendada: ${scheduleLabel(schedAt, nowMs)}` : 'Entrega: lo antes posible (hoy)'}
                    </span>
                  </p>
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="inline-flex min-h-11 shrink-0 items-center text-xs font-semibold text-turquesa-700 hover:underline"
                  >
                    Cambiar
                  </button>
                </div>

                {(
                  <div>
                    <h2 className="etiqueta text-ink-muted">
                      Pipas cerca de ti{quotes.length > 0 && ` (${quotes.length})`}
                    </h2>
                    {loadingQuotes && quotes.length === 0 && (
                      <p role="status" className="mt-2 flex items-center gap-2 text-sm text-ink-subtle">
                        <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden />
                        {slowQuotes
                          ? 'El servidor está despertando, puede tardar unos segundos…'
                          : 'Buscando pipas...'}
                      </p>
                    )}
                    {quotesError && (
                      <p className="mt-2 rounded-xl border border-error/30 bg-error/10 px-3 py-2 text-xs font-semibold text-error">
                        {quotesError}
                      </p>
                    )}
                    {!loadingQuotes && !quotesError && quotes.length === 0 && (
                      <p className="mt-2 rounded-xl bg-surface-sunken px-3 py-3 text-sm text-ink-muted">
                        {unavailableCount > 0 && tooSmall.length === 0
                          ? `Ninguna pipa cercana puede ${schedAt ? 'a esa hora' : 'entregar ahora'}. Prueba otro horario.`
                          : tooSmall.length > 0
                          ? `Ninguna pipa carga ${totalLiters.toLocaleString('es-MX')} L. La más grande disponible carga ${Math.max(
                              ...tooSmall.map((s) => s.capacity_l),
                            ).toLocaleString('es-MX')} L; pide esa cantidad o menos.`
                          : `Ninguna pipa activa tiene capacidad para ${totalLiters.toLocaleString('es-MX')} L ahora mismo. Prueba con menos litros.`}
                      </p>
                    )}
                    {quotes.length > 0 && quoteList(quotes)}
                    {!loadingQuotes && !quotesError && unavailableCount > 0 && (
                      <div className="mt-3 space-y-2 rounded-xl bg-ambar-50 px-3 py-2.5 ring-1 ring-ambar-500/40">
                        <p className="text-xs font-semibold text-ink">
                          {unavailableCount === 1
                            ? 'Hay 1 pipa cercana que no puede '
                            : `Hay ${unavailableCount} pipas cercanas que no pueden `}
                          {schedAt ? 'a esa hora' : 'entregar ahora'} (fuera de horario o con otra entrega).
                        </p>
                        {alternatives.length > 0 && (
                          <div className="flex flex-wrap gap-1.5" aria-label="Otros horarios">
                            {alternatives.map((a) => (
                              <button
                                key={a.at ?? 'asap'}
                                type="button"
                                onClick={() => {
                                  setSchedAt(a.at)
                                  setChosen(null)
                                  setSelectedId(null)
                                }}
                                className="inline-flex min-h-11 items-center rounded-full bg-surface-raised px-3 py-1 text-xs font-bold text-ink ring-1 ring-line hover:bg-azul-cielo-100"
                              >
                                {a.at
                                  ? scheduleLabel(a.at, serverNowS() * 1000).replace(/^./, (c) => c.toUpperCase())
                                  : 'Lo antes posible'}{' '}
                                · {a.count} {a.count === 1 ? 'pipa' : 'pipas'}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                    {tooSmall.length > 0 && (
                      <div className="mt-4">
                        <h3 className="etiqueta text-ink-subtle">Pipas muy chicas para tu pedido</h3>
                        <ul className="mt-2 space-y-2">
                          {tooSmall.map((s) => (
                            <li
                              key={s.provider_id}
                              aria-disabled="true"
                              className="rounded-2xl border border-line bg-surface-sunken p-3 opacity-60"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <p className="min-w-0 truncate text-sm font-extrabold text-ink">{s.name}</p>
                                <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-ink-muted">
                                  <Droplets className="h-3.5 w-3.5" aria-hidden />
                                  Carga {s.capacity_l.toLocaleString('es-MX')} L
                                </span>
                              </div>
                              <p className="mt-1 text-xs font-semibold text-ink-muted">
                                Solo carga {s.capacity_l.toLocaleString('es-MX')} L — no alcanza para tus{' '}
                                {totalLiters.toLocaleString('es-MX')} L
                              </p>
                              <button
                                type="button"
                                onClick={() => setTotal(s.capacity_l)}
                                className="mt-2 min-h-11 rounded-lg border border-turquesa-600 px-3 py-1 text-left text-xs font-bold text-turquesa-700 hover:bg-turquesa-100"
                              >
                                Pedir {s.capacity_l.toLocaleString('es-MX')} L con esta pipa
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            {/* ---------------------------------------------- 5. Confirmar */}
            {step === 4 && (
              <>
                <div className="rounded-2xl border border-line bg-surface p-3">
                  {liveChosen ? (
                    <>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="break-words text-sm font-extrabold text-ink">{liveChosen.name}</p>
                          <p className="nota break-words text-ink-subtle">
                            {liveChosen.driver} · {liveChosen.plate}
                          </p>
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="cifra-md text-ink">${mxn(liveChosen.total)}</p>
                          <p className="nota text-ink-subtle">precio de la pipa</p>
                        </div>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2">
                        <ProviderReputation
                          rating={liveChosen.rating}
                          count={liveChosen.rating_count}
                          tier={liveChosen.tier}
                          isNew={liveChosen.is_new}
                          penalized={liveChosen.penalized}
                        />
                        {liveChosen.weather && liveChosen.weather.label !== 'Clima normal' && (
                          <WeatherChip weather={liveChosen.weather} />
                        )}
                      </div>
                      {liveChosen.taxes && (
                        <div className="mt-2">
                          <TaxBreakdown taxes={liveChosen.taxes} weatherAdj={liveChosen.breakdown.weather_adj} />
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="min-w-0">
                      <p className="text-sm font-extrabold text-ink">Sin elegir pipa</p>
                      <p className="nota text-ink-subtle">Las pipas cercanas aceptan tu precio, te proponen otro o lo rechazan.</p>
                    </div>
                  )}
                  <dl className="mt-2 space-y-0.5 border-t border-line pt-2 text-xs text-ink-muted">
                    {shared ? (
                      <>
                        <div className="flex justify-between gap-2">
                          <dt>Tus litros</dt>
                          <dd className="font-bold text-ink">{liters.toLocaleString('es-MX')} L</dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt>Total del grupo</dt>
                          <dd className="font-bold text-ink">{totalLiters.toLocaleString('es-MX')} L</dd>
                        </div>
                        {(liveChosen || offerValue > 0) && (
                          <div className="flex justify-between gap-2">
                            <dt>Tu parte</dt>
                            <dd className="font-bold text-turquesa-700">
                              ≈ ${mxn(partOf(sendsBid ? offerValue : (liveChosen?.total ?? 0)))}
                            </dd>
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="flex justify-between gap-2">
                        <dt>Litros</dt>
                        <dd className="font-bold text-ink">{liters.toLocaleString('es-MX')} L</dd>
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <dt>Tipo de agua</dt>
                      <dd>
                        <WaterTypeBadge type={waterType} />
                      </dd>
                    </div>
                    <div className="break-words pt-0.5 nota text-ink-subtle">{loc?.address}</div>
                  </dl>
                  {shared && liveChosen && !sendsBid && liters < totalLiters && (
                    <div className="mt-2 space-y-1 rounded-xl bg-turquesa-100/60 px-3 py-2 text-xs text-ink">
                      {soloQuote &&
                        soloQuote.liters === liters && soloQuote.provider_id === liveChosen.provider_id &&
                        soloQuote.total > partOf(liveChosen.total) && (
                          <p className="font-bold text-turquesa-700">
                            Si pidieras solo: ${mxn(soloQuote.total)} · Compartiendo: ${mxn(partOf(liveChosen.total))} ·
                            Ahorras ${mxn(soloQuote.total - partOf(liveChosen.total))} (
                            {Math.round(((soloQuote.total - partOf(liveChosen.total)) / soloQuote.total) * 100)} %)
                          </p>
                        )}
                      <p className="nota text-ink-muted">
                        El precio se negocia según los litros que se unan. Si no se suman vecinos, el total se ajusta a tus{' '}
                        {liters.toLocaleString('es-MX')} L
                        {soloQuote && soloQuote.liters === liters && soloQuote.provider_id === liveChosen.provider_id
                          ? ` (≈ $${mxn(soloQuote.total)} con esta pipa)`
                          : ''}{' '}
                        y no tendrás el ahorro de compartir. Te lo avisamos en tu pedido.
                      </p>
                    </div>
                  )}
                </div>

                <div className="flex items-start justify-between gap-2 rounded-xl bg-surface-sunken px-3 py-2.5">
                  <p className="flex min-w-0 items-start gap-1.5 text-xs font-semibold text-ink">
                    {scheduledAt ? (
                      <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-turquesa-600" aria-hidden />
                    ) : (
                      <Zap className="mt-0.5 h-4 w-4 shrink-0 text-turquesa-600" aria-hidden />
                    )}
                    <span className="min-w-0 break-words">
                      {scheduledAt
                        ? `Entrega agendada: ${scheduleLabel(scheduledAt, nowMs)}`
                        : 'Entrega: lo antes posible'}
                    </span>
                  </p>
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="inline-flex min-h-11 shrink-0 items-center text-xs font-semibold text-turquesa-700 hover:underline"
                  >
                    Cambiar
                  </button>
                </div>

                <p className="flex items-start gap-2 rounded-xl border border-turquesa-600/30 bg-turquesa-100/60 px-3 py-2 text-xs text-ink">
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-turquesa-600" aria-hidden />
                  <span>
                    {liveChosen && !(sendsBid && offerTo === 'all')
                      ? `${liveChosen.name} tiene que aceptar tu pedido; también puede rechazarlo.`
                      : 'Una pipa tiene que aceptar tu oferta; también pueden rechazarla.'}{' '}
                    Te avisamos y, si acepta, firmas el contrato y pagas.
                  </span>
                </p>

                {shared ? (
                  <fieldset>
                    <legend className="etiqueta text-ink-muted">¿Cuánto tiempo tienen para juntar el pago?</legend>
                    <div className="mt-1 grid grid-cols-4 gap-2" role="radiogroup" aria-label="Tiempo para juntar el pago">
                      {FUNDING_HOURS.map((h) => (
                        <button
                          key={h}
                          type="button"
                          role="radio"
                          aria-checked={fundingHours === h}
                          onClick={() => setFundingHours(h)}
                          className={`min-h-11 rounded-xl px-2 py-2.5 text-sm font-bold transition ${
                            fundingHours === h
                              ? 'bg-turquesa-600 text-white'
                              : 'bg-surface-sunken text-ink-muted ring-1 ring-line hover:bg-azul-cielo-100'
                          }`}
                        >
                          {h} h
                        </button>
                      ))}
                    </div>
                    <p className="mt-1.5 nota text-ink-subtle">
                      Cuenta desde que la pipa acepte. Si no se junta el pago a tiempo, el pedido se cancela sin sanción y
                      se devuelve lo pagado.
                    </p>
                  </fieldset>
                ) : (
                  <p className="flex items-start gap-2 rounded-xl bg-surface-sunken px-3 py-2 text-xs text-ink-muted">
                    <Clock className="mt-0.5 h-4 w-4 shrink-0 text-turquesa-600" aria-hidden />
                    Primero la pipa acepta tu pedido; luego firmas el contrato y tienes 2 horas para pagar.
                  </p>
                )}

                {/* ¿Cuánto quieres pagar? El precio de la pipa o el mío */}
                <fieldset>
                  <legend className="etiqueta text-ink-muted">¿Cuánto quieres pagar?</legend>
                  {liveChosen && (
                    <div className="mt-1 grid gap-2" role="radiogroup" aria-label="¿Cuánto quieres pagar?">
                      {(
                        [
                          ['listed', `Pagar lo que pide la pipa: $${mxn(liveChosen.total)}`, Truck,
                            shared
                              ? `Tu parte: $${mxn(partOf(liveChosen.total))} de $${mxn(liveChosen.total)}. Se confirma sin regatear.`
                              : 'Sin regatear: la pipa lo acepta y listo.'],
                          ['offer', `Ofrecer mi precio a ${liveChosen.name}`, HandCoins,
                            'Ofrece menos: la pipa acepta, te propone otro precio o lo rechaza; tú eliges.'],
                        ] as const
                      ).map(([val, title, Icon, desc]) => (
                        <button
                          key={val}
                          type="button"
                          role="radio"
                          aria-checked={payChoice === val}
                          onClick={() => {
                            setPayChoice(val)
                            setOfferError(null)
                          }}
                          className={`flex min-h-11 items-start gap-2.5 rounded-2xl border p-3 text-left transition ${
                            payChoice === val
                              ? 'border-turquesa-600 bg-turquesa-100/60 ring-2 ring-turquesa-600/20'
                              : 'border-line bg-surface-raised hover:bg-surface-sunken'
                          }`}
                        >
                          <Icon className="mt-0.5 h-5 w-5 shrink-0 text-turquesa-600" aria-hidden />
                          <span className="min-w-0">
                            <span className="block text-sm font-extrabold text-ink">{title}</span>
                            <span className="block nota text-ink-subtle">{desc}</span>
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  {isOffer && (
                    <div className="mt-2 space-y-2.5 rounded-2xl border border-turquesa-400/40 bg-turquesa-100/40 p-3">
                      <label htmlFor="pedir-oferta" className="etiqueta text-ink-muted">
                        {shared
                          ? `¿Cuánto pagaría el grupo en total por ${totalLiters.toLocaleString('es-MX')} L? (IVA incluido)`
                          : `¿Cuánto quieres pagar por ${totalLiters.toLocaleString('es-MX')} L? (total, IVA incluido)`}
                      </label>
                      <div className="relative">
                        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-bold text-ink-subtle">
                          $
                        </span>
                        <input
                          id="pedir-oferta"
                          type="number"
                          min={1}
                          step={10}
                          inputMode="decimal"
                          value={offerInput}
                          onChange={(e) => {
                            setOfferInput(e.target.value)
                            setOfferError(null)
                            setMinSuggested(null)
                          }}
                          placeholder={liveChosen ? String(Math.round(liveChosen.total * 0.9)) : medianTotal ? String(Math.round(medianTotal)) : 'Tu oferta'}
                          aria-describedby="pedir-oferta-ayuda"
                          className="w-full rounded-xl border border-line-strong bg-surface-raised py-2.5 pr-3 pl-7 text-lg font-extrabold"
                        />
                      </div>
                      {liveChosen && (
                        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="¿A quién le mandas tu oferta?">
                          {(
                            [
                              ['one', `Proponer precio a ${liveChosen.name}`],
                              ['all', 'Proponer a todas las pipas cercanas'],
                            ] as const
                          ).map(([val, label]) => (
                            <button
                              key={val}
                              type="button"
                              role="radio"
                              aria-checked={offerTo === val}
                              onClick={() => setOfferTo(val)}
                              className={`min-h-11 rounded-xl px-2.5 py-2 text-left text-xs font-bold transition ${
                                offerTo === val
                                  ? 'bg-turquesa-600 text-white'
                                  : 'bg-surface-raised text-ink-muted ring-1 ring-line hover:bg-azul-cielo-100'
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      )}
                      <div id="pedir-oferta-ayuda" aria-live="polite" className="space-y-1.5 text-xs text-ink-muted">
                        <p>
                          Si ofreces menos, la pipa puede aceptar, proponerte otro precio o rechazar; si nadie acepta, el agente te dice cuánto ofrecer.
                        </p>
                        {quotes.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span>Precios de hoy:</span>
                            <button
                              type="button"
                              onClick={() => setOfferInput(String(Math.ceil(cheapest)))}
                              className="inline-flex min-h-11 items-center rounded-full bg-surface-raised px-3 py-1 font-bold text-ink ring-1 ring-line hover:bg-azul-cielo-100"
                            >
                              Más barata ${mxn(cheapest)}
                            </button>
                            <button
                              type="button"
                              onClick={() => setOfferInput(String(Math.ceil(medianTotal)))}
                              className="inline-flex min-h-11 items-center rounded-full bg-surface-raised px-3 py-1 font-bold text-ink ring-1 ring-line hover:bg-azul-cielo-100"
                            >
                              Mediana ${mxn(medianTotal)}
                            </button>
                          </div>
                        )}
                        {shared && offerValue > 0 && (
                          <p className="font-bold text-turquesa-700">Tu parte con ese precio: ≈ ${mxn(partOf(offerValue))}</p>
                        )}
                        {counterOffer && liveChosen && (
                          <p className="text-turquesa-700">
                            {offerTo === 'one'
                              ? `Mandaremos tu oferta de $${mxn(offerValue)} solo a ${liveChosen.name}. Puede aceptarla, proponerte otro precio o rechazarla.`
                              : `Mandaremos tu oferta de $${mxn(offerValue)} a ${liveChosen.name} y a otras pipas cercanas. Pueden aceptarla, proponerte otro precio o rechazarla, y tú eliges.`}
                          </p>
                        )}
                        {liveChosen && offerValue >= liveChosen.total && (
                          <p>Es igual o mayor al precio de la pipa: pagarás ${mxn(liveChosen.total)}.</p>
                        )}
                        {cheapest > 0 && offerValue > 0 && offerValue < cheapest * 0.5 && (
                          <p className="rounded-lg bg-error/10 px-2.5 py-1.5 font-semibold text-error">
                            Es una oferta muy baja: casi seguro ninguna pipa la tomará.
                          </p>
                        )}
                        {cheapest > 0 && offerValue >= cheapest * 0.5 && offerValue < cheapest * 0.8 && (
                          <p className="rounded-lg bg-ambar-50 px-2.5 py-1.5 font-semibold text-ink ring-1 ring-ambar-500/40">
                            Está por debajo de lo normal: puede que pocas pipas acepten o te contraofertarán.
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                </fieldset>

                {offerError && (
                  <p role="alert" className="rounded-xl border border-error/30 bg-error/10 px-3 py-2 text-xs font-semibold text-error">
                    {offerError}
                    {minSuggested !== null && (
                      <button
                        type="button"
                        onClick={() => {
                          setOfferInput(String(Math.ceil(minSuggested)))
                          setOfferError(null)
                          setMinSuggested(null)
                        }}
                        className="ml-1 underline"
                      >
                        Usar ${mxn(minSuggested)}
                      </button>
                    )}
                  </p>
                )}
              </>
            )}
          </div>

          {footer && (
            <div className="shrink-0 border-t border-line bg-surface-raised px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:pb-4">
              {footer}
            </div>
          )}
        </div>
      </aside>
    </div>
  )
}
