import L from 'leaflet'
import {
  ArrowLeft,
  CalendarClock,
  ChevronDown,
  ChevronUp,
  Clock,
  Crosshair,
  Droplets,
  HandCoins,
  ListChecks,
  MapPin,
  Navigation,
  Route,
  Truck,
  Zap,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Marker, useMap, useMapEvents } from 'react-leaflet'
import { useNavigate } from 'react-router-dom'
import { ApiError, createBidOrder, getWeather, useApi } from '../api'
import { PenaltyBanner } from '../components/client/PenaltyBanner'
import { clientBlockedMessage } from '../lib/penalties'
import { TaxBreakdown, WeatherChip } from '../components/client/TaxBreakdown'
import { ProviderReputation } from '../components/TierBadge'
import { mxn } from '../lib/format'
import { FleetMarkers } from '../components/map/FleetMarkers'
import { pinIcon } from '../components/map/icons'
import { MapBase } from '../components/map/MapBase'
import { haversineKm, IZTAPALAPA, syncServerClock } from '../fleet/sim'
import { useFleet } from '../hooks/useFleet'
import type { FleetTruck, LatLngTuple, Order, Quote, QuotesResponse, TooSmallQuote, Weather } from '../types'

const LITER_CHIPS = [1000, 2500, 5000, 10000]

function median(nums: number[]): number {
  if (nums.length === 0) return 0
  const a = [...nums].sort((x, y) => x - y)
  const mid = Math.floor(a.length / 2)
  return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2
}

// ---------------------------------------------------------------- agenda

function parseHours(workHours: string | undefined): [number, number] {
  const m = workHours?.match(/(\d{1,2}):(\d{2})\s*[–—-]\s*(\d{1,2}):(\d{2})/)
  if (!m) return [7 * 60, 19 * 60]
  return [Number(m[1]) * 60 + Number(m[2]), Number(m[3]) * 60 + Number(m[4])]
}

function pad(n: number) {
  return String(n).padStart(2, '0')
}

/** ISO 8601 con el desfase local, p. ej. 2026-12-10T16:00:00-06:00. */
function toIsoLocal(d: Date): string {
  const off = -d.getTimezoneOffset()
  const sign = off >= 0 ? '+' : '-'
  const abs = Math.abs(off)
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}:00${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  )
}

function nextDays(): Date[] {
  const base = new Date()
  base.setHours(0, 0, 0, 0)
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(base)
    d.setDate(base.getDate() + i)
    return d
  })
}

function dayLabel(d: Date, i: number) {
  if (i === 0) return 'Hoy'
  if (i === 1) return 'Mañana'
  return d.toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'short' })
}

function slotsFor(day: Date, workHours: string | undefined): string[] {
  const [start, end] = parseHours(workHours)
  const now = new Date()
  const minLead = now.getTime() + 30 * 60 * 1000
  const out: string[] = []
  for (let m = start; m < end; m += 30) {
    const d = new Date(day)
    d.setHours(Math.floor(m / 60), m % 60, 0, 0)
    if (d.getTime() > minLead) out.push(`${pad(Math.floor(m / 60))}:${pad(m % 60)}`)
  }
  return out
}

// ---------------------------------------------------------------- mapa

function MapInteractions({
  onPick,
  focus,
}: {
  onPick: (p: LatLngTuple) => void
  focus: { lat: number; lng: number; seq: number } | null
}) {
  const map = useMap()
  useMapEvents({ click: (e) => onPick([e.latlng.lat, e.latlng.lng]) })
  useEffect(() => {
    if (!focus) return
    map.flyTo([focus.lat, focus.lng], Math.max(map.getZoom(), 15), { duration: 0.8 })
  }, [focus, map])
  useEffect(() => {
    const t = window.setTimeout(() => map.invalidateSize(), 200)
    return () => window.clearTimeout(t)
  }, [map])
  return null
}

// ---------------------------------------------------------------- página

export function PedirPipaPage() {
  const { request } = useApi()
  const navigate = useNavigate()
  const { trucks } = useFleet()

  const [pos, setPos] = useState<LatLngTuple>(IZTAPALAPA)
  const [geoNote, setGeoNote] = useState<string | null>(null)
  const [liters, setLiters] = useState(2500)
  const [address, setAddress] = useState('')
  const [quotes, setQuotes] = useState<Quote[]>([])
  const [tooSmall, setTooSmall] = useState<TooSmallQuote[]>([])
  const [loadingQuotes, setLoadingQuotes] = useState(true)
  const [quotesError, setQuotesError] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [focus, setFocus] = useState<{ lat: number; lng: number; seq: number } | null>(null)
  const focusSeq = useRef(0)
  const [collapsed, setCollapsed] = useState(false)

  const [step, setStep] = useState<'select' | 'schedule'>('select')
  const [chosen, setChosen] = useState<Quote | null>(null)
  const [when, setWhen] = useState<'asap' | 'later'>('asap')
  const [dayIdx, setDayIdx] = useState(0)
  const [slot, setSlot] = useState('')
  const [maxBudget, setMaxBudget] = useState('')

  // Propón tu precio (estilo DiDi)
  const [mode, setMode] = useState<'listed' | 'offer'>('listed')
  const [offerInput, setOfferInput] = useState('')
  const [offerError, setOfferError] = useState<string | null>(null)
  const [minSuggested, setMinSuggested] = useState<number | null>(null)
  const [offering, setOffering] = useState(false)

  // Clima del punto (se refresca al mover el pin ~0.1°)
  const [weather, setWeather] = useState<Weather | null>(null)
  const weatherKey = `${pos[0].toFixed(1)},${pos[1].toFixed(1)}`
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)

  function focusOn(lat: number, lng: number) {
    focusSeq.current += 1
    setFocus({ lat, lng, seq: focusSeq.current })
  }

  const geoOptions: PositionOptions = { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 }

  function onGeoOk(g: GeolocationPosition) {
    const here: LatLngTuple = [g.coords.latitude, g.coords.longitude]
    if (haversineKm(here, IZTAPALAPA) > 60) {
      setGeoNote('Estás fuera de la zona de cobertura; usamos Iztapalapa. Mueve el pin si quieres.')
      return
    }
    setPos(here)
    setGeoNote(null)
    focusOn(here[0], here[1])
  }

  function onGeoErr() {
    setGeoNote('No pudimos ubicarte. Marca el punto en el mapa o arrastra el pin.')
  }

  function locate() {
    if (!navigator.geolocation) {
      setGeoNote('Tu navegador no comparte la ubicación. Marca el punto en el mapa.')
      return
    }
    navigator.geolocation.getCurrentPosition(onGeoOk, onGeoErr, geoOptions)
  }

  // Ubicación inicial (una sola vez); si falla se queda en Iztapalapa.
  useEffect(() => {
    navigator.geolocation?.getCurrentPosition(onGeoOk, onGeoErr, geoOptions)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Cotizaciones: al cambiar punto/litros (con retardo) y cada 20 s.
  useEffect(() => {
    let cancelled = false
    const load = async (showSpinner: boolean) => {
      if (showSpinner) setLoadingQuotes(true)
      try {
        const res = await request<QuotesResponse>(
          `/api/quotes?lat=${pos[0].toFixed(6)}&lng=${pos[1].toFixed(6)}&liters=${Math.max(1, Math.round(liters))}&include_too_small=1`,
        )
        if (cancelled) return
        syncServerClock(res.server_time)
        setQuotes(res.quotes ?? [])
        setTooSmall(res.too_small ?? [])
        setQuotesError(null)
      } catch (err) {
        if (!cancelled) setQuotesError(err instanceof Error ? err.message : 'No se pudieron cotizar pipas.')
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
  }, [request, pos, liters])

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

  const cheapest = quotes.length ? Math.min(...quotes.map((q) => q.total)) : 0
  const medianTotal = median(quotes.map((q) => q.total))
  const offerValue = Number(offerInput) || 0

  async function handleOffer(amount: number = offerValue, scheduledAt?: string) {
    if (!(amount > 0)) {
      setOfferError('Escribe cuánto quieres pagar por el total.')
      return
    }
    setOffering(true)
    setOfferError(null)
    setMinSuggested(null)
    try {
      const order = await createBidOrder(request, {
        liters: Math.round(liters),
        lat: pos[0],
        lng: pos[1],
        address: address.trim() || `Ubicación marcada (${pos[0].toFixed(4)}, ${pos[1].toFixed(4)})`,
        offer_total: Math.round(amount * 100) / 100,
        scheduled_at: scheduledAt,
      })
      navigate(`/pedido/${order.id}`)
    } catch (err) {
      if (err instanceof ApiError && err.code === 'offer_too_low') {
        const min = Number(err.details?.min_suggested)
        setMinSuggested(Number.isFinite(min) && min > 0 ? min : null)
        setOfferError(
          Number.isFinite(min) && min > 0
            ? `Tu oferta está muy baja para esta zona. Prueba con al menos $${mxn(min)}.`
            : 'Tu oferta está muy baja para esta zona. Súbela un poco.',
        )
      } else {
        setOfferError(clientBlockedMessage(err) ?? (err instanceof Error ? err.message : 'No se pudo enviar tu oferta.'))
      }
      setOffering(false)
    }
  }

  const liveChosen = chosen ? (quotes.find((q) => q.provider_id === chosen.provider_id) ?? chosen) : null
  const chosenTruck: FleetTruck | undefined = chosen
    ? trucks.find((t) => t.id === chosen.provider_id)
    : undefined

  const days = useMemo(() => nextDays(), [])
  const slots = useMemo(
    () => slotsFor(days[dayIdx], chosenTruck?.work_hours),
    [days, dayIdx, chosenTruck?.work_hours],
  )
  const effectiveSlot = slots.includes(slot) ? slot : (slots[0] ?? '')

  function pickQuote(q: Quote) {
    setSelectedId(q.provider_id)
    focusOn(q.lat, q.lng)
  }

  function startSchedule(q: Quote) {
    setChosen(q)
    setStep('schedule')
    setWhen('asap')
    setDayIdx(0)
    setSlot('')
    setSubmitError(null)
    setCollapsed(false)
  }

  async function handleConfirm() {
    if (!liveChosen) return
    let scheduledAt = ''
    if (when === 'later') {
      if (!effectiveSlot) {
        setSubmitError('No hay horarios disponibles ese día. Elige otro día.')
        return
      }
      const [h, m] = effectiveSlot.split(':').map(Number)
      const d = new Date(days[dayIdx])
      d.setHours(h, m, 0, 0)
      scheduledAt = toIsoLocal(d)
    }
    // El cliente escribió menos de lo que cobra la pipa: se manda como oferta (estilo DiDi)
    // a esta pipa y a las cercanas; aceptan o contraofertan y él elige.
    const myPrice = Number(maxBudget)
    if (myPrice > 0 && myPrice < liveChosen.total) {
      setSubmitting(true)
      setSubmitError(null)
      await handleOffer(myPrice, scheduledAt || undefined)
      setSubmitting(false)
      return
    }
    setSubmitting(true)
    setSubmitError(null)
    try {
      const order = await request<Order>('/api/orders/direct', {
        method: 'POST',
        body: {
          provider_id: liveChosen.provider_id,
          liters: Math.round(liters),
          lat: pos[0],
          lng: pos[1],
          address: address.trim() || `Ubicación marcada (${pos[0].toFixed(4)}, ${pos[1].toFixed(4)})`,
          scheduled_at: scheduledAt || undefined,
          max_budget: maxBudget ? Number(maxBudget) : undefined,
        },
      })
      navigate(`/pedido/${order.id}`)
    } catch (err) {
      setSubmitError(clientBlockedMessage(err) ?? (err instanceof Error ? err.message : 'No se pudo crear el pedido.'))
      setSubmitting(false)
    }
  }

  return (
    <div className="relative h-full w-full overflow-hidden lg:flex">
      {/* Mapa */}
      <div className="absolute inset-0 isolate lg:static lg:flex-1">
        <MapBase center={pos} zoom={14} label="Mapa de pipas disponibles">
          <MapInteractions onPick={setPos} focus={focus} />
          <FleetMarkers trucks={trucks} selectedId={selectedId} onSelect={setSelectedId} />
          <Marker
            position={pos}
            icon={pinIcon}
            draggable
            title="Tu ubicación (arrástrame)"
            alt="Tu ubicación"
            zIndexOffset={900}
            eventHandlers={{
              dragend: (e) => {
                const ll = (e.target as L.Marker).getLatLng()
                setPos([ll.lat, ll.lng])
              },
            }}
          />
        </MapBase>
      </div>

      {/* Panel lateral (escritorio) / hoja inferior (móvil) */}
      <aside
        className={`absolute inset-x-0 bottom-0 z-10 flex flex-col rounded-t-3xl border-t border-line bg-surface-raised shadow-[0_-8px_30px_rgba(11,37,69,0.18)] transition-[max-height] duration-200 lg:static lg:w-[400px] lg:max-h-none lg:shrink-0 lg:rounded-none lg:border-r lg:border-t-0 lg:shadow-none ${
          collapsed ? 'max-h-[64px]' : 'max-h-[62%]'
        } lg:order-first`}
      >
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          aria-expanded={!collapsed}
          aria-label={collapsed ? 'Mostrar panel' : 'Ocultar panel'}
          className="flex w-full items-center justify-between px-4 pt-3 pb-2 lg:hidden"
        >
          <span className="titulo-md text-ink">
            {step === 'select' ? 'Pedir pipa' : 'Programa tu pedido'}
          </span>
          {collapsed ? <ChevronUp className="h-5 w-5 text-ink-muted" /> : <ChevronDown className="h-5 w-5 text-ink-muted" />}
        </button>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 pb-4 lg:pt-4">
          <PenaltyBanner />
          {step === 'select' ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h1 className="hidden titulo-lg text-ink lg:block">Pedir pipa</h1>
                <WeatherChip weather={weather ?? undefined} label={weather ? weather.label : undefined} />
              </div>

              {/* Dirección */}
              <div>
                <label htmlFor="pedir-dir" className="etiqueta text-ink-muted">
                  Dirección de entrega
                </label>
                <div className="mt-1 flex gap-2">
                  <div className="relative flex-1">
                    <MapPin className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle" />
                    <input
                      id="pedir-dir"
                      type="text"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="Calle Cedro 12, Iztapalapa"
                      className="w-full rounded-xl border border-line-strong bg-surface-raised py-2 pr-3 pl-9"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={locate}
                    aria-label="Usar mi ubicación"
                    title="Usar mi ubicación"
                    className="inline-flex shrink-0 items-center justify-center rounded-xl border border-line-strong bg-surface-raised px-3 text-turquesa-700 hover:bg-surface-sunken"
                  >
                    <Crosshair className="h-5 w-5" />
                  </button>
                </div>
                <p className="mt-1 nota text-ink-subtle">
                  {geoNote ?? 'Toca el mapa o arrastra el pin azul para ajustar el punto exacto.'}
                </p>
              </div>

              {/* Litros */}
              <div>
                <span className="etiqueta text-ink-muted" id="pedir-litros-label">
                  Litros
                </span>
                <div className="mt-1 flex flex-wrap items-center gap-1.5" role="group" aria-labelledby="pedir-litros-label">
                  {LITER_CHIPS.map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setLiters(n)}
                      aria-pressed={liters === n}
                      className={`rounded-full px-3 py-1.5 text-xs font-bold transition ${
                        liters === n
                          ? 'bg-turquesa-600 text-white'
                          : 'bg-surface-sunken text-ink-muted ring-1 ring-line hover:bg-azul-cielo-100'
                      }`}
                    >
                      {n.toLocaleString('es-MX')}
                    </button>
                  ))}
                  <input
                    type="number"
                    min={100}
                    step={100}
                    value={liters || ''}
                    onChange={(e) => setLiters(Math.max(0, Number(e.target.value) || 0))}
                    aria-label="Litros (otra cantidad)"
                    className="w-24 rounded-xl border border-line-strong bg-surface-raised px-2.5 py-1 text-sm font-bold"
                  />
                </div>
              </div>

              {/* Modo: elegir pipa o proponer precio */}
              <div
                role="radiogroup"
                aria-label="Cómo quieres pedir"
                className="grid grid-cols-2 gap-1 rounded-xl border border-line bg-surface-sunken p-1"
              >
                {(
                  [
                    ['listed', 'Elegir una pipa', ListChecks],
                    ['offer', 'Propón tu precio', HandCoins],
                  ] as const
                ).map(([m, label, Icon]) => (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={mode === m}
                    onClick={() => setMode(m)}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-bold transition ${
                      mode === m ? 'bg-surface-raised text-turquesa-700 shadow-2xs' : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    <Icon className="h-4 w-4" aria-hidden />
                    {label}
                  </button>
                ))}
              </div>

              {mode === 'offer' && (
                <div className="space-y-2.5 rounded-2xl border border-turquesa-400/40 bg-turquesa-100/40 p-3">
                  <label htmlFor="pedir-oferta" className="etiqueta text-ink-muted">
                    ¿Cuánto quieres pagar por {liters.toLocaleString('es-MX')} L? (total, IVA incluido)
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
                      placeholder={medianTotal ? String(Math.round(medianTotal)) : 'Tu oferta'}
                      aria-describedby="pedir-oferta-ayuda"
                      className="w-full rounded-xl border border-line-strong bg-surface-raised py-2.5 pr-3 pl-7 text-lg font-extrabold"
                    />
                  </div>
                  <div id="pedir-oferta-ayuda" aria-live="polite" className="space-y-1.5 text-xs text-ink-muted">
                    {quotes.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span>Precios de hoy:</span>
                        <button
                          type="button"
                          onClick={() => setOfferInput(String(Math.ceil(cheapest)))}
                          className="rounded-full bg-surface-raised px-2.5 py-1 font-bold text-ink ring-1 ring-line hover:bg-azul-cielo-100"
                        >
                          Más barata ${mxn(cheapest)}
                        </button>
                        <button
                          type="button"
                          onClick={() => setOfferInput(String(Math.ceil(medianTotal)))}
                          className="rounded-full bg-surface-raised px-2.5 py-1 font-bold text-ink ring-1 ring-line hover:bg-azul-cielo-100"
                        >
                          Mediana ${mxn(medianTotal)}
                        </button>
                      </div>
                    ) : (
                      <p>Aún no hay precios de referencia para estos litros.</p>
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
                  {offerError && (
                    <div role="alert" className="rounded-xl border border-error/30 bg-error/10 px-3 py-2 text-xs font-semibold text-error">
                      <p>{offerError}</p>
                      {minSuggested && (
                        <button
                          type="button"
                          onClick={() => {
                            setOfferInput(String(Math.ceil(minSuggested)))
                            setOfferError(null)
                            setMinSuggested(null)
                          }}
                          className="mt-1 underline"
                        >
                          Usar ${mxn(minSuggested)}
                        </button>
                      )}
                    </div>
                  )}
                  <button
                    type="button"
                    disabled={offering || !(offerValue > 0) || liters < 100}
                    onClick={() => void handleOffer()}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-turquesa-600 px-4 py-3 text-sm font-bold text-white hover:bg-turquesa-700 active:bg-turquesa-800 disabled:opacity-50"
                  >
                    <HandCoins className="h-4 w-4" aria-hidden />
                    {offering ? 'Enviando...' : offerValue > 0 ? `Proponer $${mxn(offerValue)}` : 'Proponer mi precio'}
                  </button>
                  <p className="nota text-ink-subtle">
                    Las pipas cercanas aceptan tu precio o te contraofertan; tú eliges la que más te convenga.
                    No se cobra nada hasta que el grupo junta el total.
                  </p>
                </div>
              )}

              {/* Cotizaciones */}
              {mode === 'listed' && (
              <div>
                <h2 className="etiqueta text-ink-muted">
                  Pipas cerca de ti{quotes.length > 0 && ` (${quotes.length})`}
                </h2>
                {loadingQuotes && quotes.length === 0 && (
                  <p className="mt-2 text-sm text-ink-subtle">Buscando pipas...</p>
                )}
                {quotesError && (
                  <p className="mt-2 rounded-xl border border-error/30 bg-error/10 px-3 py-2 text-xs font-semibold text-error">
                    {quotesError}
                  </p>
                )}
                {!loadingQuotes && !quotesError && quotes.length === 0 && (
                  <p className="mt-2 rounded-xl bg-surface-sunken px-3 py-3 text-sm text-ink-muted">
                    {tooSmall.length > 0
                      ? `Ninguna pipa carga ${liters.toLocaleString('es-MX')} L. La más grande disponible carga ${Math.max(
                          ...tooSmall.map((s) => s.capacity_l),
                        ).toLocaleString('es-MX')} L; pide esa cantidad o menos.`
                      : `Ninguna pipa activa tiene capacidad para ${liters.toLocaleString('es-MX')} L ahora mismo. Prueba con menos litros.`}
                  </p>
                )}
                <ul className="mt-2 space-y-2">
                  {quotes.map((q) => {
                    const active = selectedId === q.provider_id
                    return (
                      <li key={q.provider_id}>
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
                              <p className="cifra-md text-ink">${mxn(q.total)}</p>
                            </div>
                            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                              <ProviderReputation
                                rating={q.rating}
                                count={q.rating_count}
                                tier={q.tier}
                                isNew={q.is_new}
                                penalized={q.penalized}
                              />
                              {q.capacity_l != null && (
                                <span className="inline-flex items-center gap-1 text-xs font-semibold text-ink-muted">
                                  <Droplets className="h-3.5 w-3.5" aria-hidden />
                                  Carga {q.capacity_l.toLocaleString('es-MX')} L
                                </span>
                              )}
                              <span className="inline-flex items-center gap-1 text-xs font-semibold text-ink-muted">
                                <Clock className="h-3.5 w-3.5" aria-hidden />
                                {q.eta_min} min
                              </span>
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
                          {active && (
                            <button
                              type="button"
                              onClick={() => startSchedule(q)}
                              className="mt-2.5 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-turquesa-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-turquesa-700 active:bg-turquesa-800"
                            >
                              <Truck className="h-4 w-4" aria-hidden />
                              Elegir esta pipa
                            </button>
                          )}
                        </div>
                      </li>
                    )
                  })}
                </ul>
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
                            {liters.toLocaleString('es-MX')} L
                          </p>
                          <button
                            type="button"
                            onClick={() => setLiters(s.capacity_l)}
                            className="mt-2 rounded-lg border border-turquesa-600 px-2.5 py-1 text-xs font-bold text-turquesa-700 hover:bg-turquesa-100"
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
          ) : (
            liveChosen && (
              <>
                <button
                  type="button"
                  onClick={() => setStep('select')}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-turquesa-700 hover:underline"
                >
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
                  Cambiar de pipa
                </button>
                <h1 className="titulo-lg text-ink">¿Cuándo la quieres?</h1>

                <div className="rounded-2xl border border-line bg-surface p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-extrabold text-ink">{liveChosen.name}</p>
                      <p className="nota text-ink-subtle">
                        {liveChosen.driver} · {liveChosen.plate}
                      </p>
                    </div>
                    <p className="cifra-md text-ink">${mxn(liveChosen.total)}</p>
                  </div>
                  <div className="mt-1.5 flex items-center gap-2">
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
                  <p className="mt-1.5 nota text-ink-subtle">
                    {liters.toLocaleString('es-MX')} L · {address.trim() || 'Ubicación del pin'}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Cuándo entregar">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={when === 'asap'}
                    onClick={() => setWhen('asap')}
                    className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-left text-sm font-bold ${
                      when === 'asap'
                        ? 'border-turquesa-600 bg-turquesa-100/60 text-ink ring-2 ring-turquesa-600/20'
                        : 'border-line bg-surface-raised text-ink-muted'
                    }`}
                  >
                    <Zap className="h-4 w-4 shrink-0 text-turquesa-600" aria-hidden />
                    Lo antes posible
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={when === 'later'}
                    onClick={() => setWhen('later')}
                    className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-left text-sm font-bold ${
                      when === 'later'
                        ? 'border-turquesa-600 bg-turquesa-100/60 text-ink ring-2 ring-turquesa-600/20'
                        : 'border-line bg-surface-raised text-ink-muted'
                    }`}
                  >
                    <CalendarClock className="h-4 w-4 shrink-0 text-turquesa-600" aria-hidden />
                    Programar
                  </button>
                </div>

                {when === 'later' && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label htmlFor="pedir-dia" className="etiqueta text-ink-muted">
                        Día
                      </label>
                      <select
                        id="pedir-dia"
                        value={dayIdx}
                        onChange={(e) => setDayIdx(Number(e.target.value))}
                        className="mt-1 w-full rounded-xl border border-line-strong bg-surface-raised px-2.5 py-2"
                      >
                        {days.map((d, i) => (
                          <option key={d.toISOString()} value={i}>
                            {dayLabel(d, i)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="pedir-hora" className="etiqueta text-ink-muted">
                        Hora
                      </label>
                      <select
                        id="pedir-hora"
                        value={effectiveSlot}
                        onChange={(e) => setSlot(e.target.value)}
                        disabled={slots.length === 0}
                        className="mt-1 w-full rounded-xl border border-line-strong bg-surface-raised px-2.5 py-2 disabled:opacity-50"
                      >
                        {slots.length === 0 && <option value="">Sin horarios</option>}
                        {slots.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </div>
                    <p className="col-span-2 nota text-ink-subtle">
                      Horario de la pipa: {chosenTruck?.work_hours ?? '07:00–19:00'}
                      {chosenTruck?.work_days ? ` · ${chosenTruck.work_days}` : ''}
                    </p>
                  </div>
                )}

                <div>
                  <label htmlFor="pedir-tope" className="etiqueta text-ink-muted">
                    ¿Cuánto quieres pagar? (opcional)
                  </label>
                  <input
                    id="pedir-tope"
                    type="number"
                    min={0}
                    value={maxBudget}
                    onChange={(e) => setMaxBudget(e.target.value)}
                    placeholder={`Precio de la pipa: $${mxn(liveChosen.total)}`}
                    className="mt-1 w-full rounded-xl border border-line-strong bg-surface-raised px-3 py-2"
                  />
                  {Number(maxBudget) > 0 && Number(maxBudget) < liveChosen.total && (
                    <p className="mt-1.5 nota text-turquesa-700">
                      Mandaremos tu oferta de ${mxn(Number(maxBudget))} a {liveChosen.name} y a otras
                      pipas cercanas. Pueden aceptarla o proponerte otro precio, y tú eliges.
                    </p>
                  )}
                  {offerError && (
                    <p className="mt-1.5 text-xs font-semibold text-error">
                      {offerError}
                      {minSuggested !== null && (
                        <button
                          type="button"
                          onClick={() => setMaxBudget(String(minSuggested))}
                          className="ml-1 underline"
                        >
                          Usar ${mxn(minSuggested)}
                        </button>
                      )}
                    </p>
                  )}
                </div>

                {submitError && (
                  <p className="rounded-xl border border-error/30 bg-error/10 px-3 py-2 text-xs font-semibold text-error">
                    {submitError}
                  </p>
                )}

                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleConfirm()}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-turquesa-600 px-4 py-3 text-sm font-bold text-white hover:bg-turquesa-700 active:bg-turquesa-800 disabled:opacity-50"
                >
                  <Navigation className="h-4 w-4" aria-hidden />
                  {Number(maxBudget) > 0 && Number(maxBudget) < liveChosen.total
                    ? submitting || offering
                      ? 'Enviando oferta...'
                      : `Ofertar $${mxn(Number(maxBudget))}`
                    : submitting
                      ? 'Creando pedido...'
                      : `Pedir pipa · $${mxn(liveChosen.total)}`}
                </button>
                <p className="nota text-ink-subtle">
                  No se cobra nada ahora: invitas a tus vecinos y el pago se hace hasta que el grupo
                  junta el total.
                </p>
              </>
            )
          )}
        </div>
      </aside>
    </div>
  )
}
