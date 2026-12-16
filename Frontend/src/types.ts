export type UserRole = 'solicitante' | 'vecino' | 'proveedor'

export type OrderStatus =
  | 'draft'
  | 'confirmed'
  | 'negotiating'
  | 'no_offer'
  | 'offer_ready'
  | 'funding'
  | 'funded'
  | 'delivering'
  | 'completed'
  | 'disputed'
  | 'cancelled'

export type PaymentState = 'pending' | 'requested' | 'confirmed' | 'refunded'

/** Lado de la cuenta: se elige UNA vez y queda fijo (GET /api/me). */
export type Side = 'cliente' | 'proveedor'

export interface UserProfile {
  id: string
  name: string
  email: string
  role: UserRole
  side: Side
}

export interface Penalties {
  pending_count: number
  pending_total: number
  blocked_until: string | null
  /** Pipero: liquidaciones pendientes vencidas (sin pagar pasado su plazo). */
  overdue_count?: number
  overdue_total?: number
  /** Pipero: suspendida por adeudo (liquidación pendiente vencida). */
  suspended?: boolean
  /** Pipero: próximo vencimiento de una liquidación pendiente. */
  next_due_at?: string | null
}

/** GET /api/me (API_V3 §1). */
export interface MeResponse {
  role_locked: boolean
  /** Perfiles registrados de la cuenta (uno o los dos). */
  sides?: Side[]
  side: Side | null
  penalties?: Penalties | null
}

export interface CancelQuote {
  allowed: boolean
  penalty: number
  refund: number
  explanation: string
  phase?: ContractPhase
  /** Pedido pagado por completo (la pipa ya puede salir). */
  funded?: boolean
  paid_total?: number
  /** Quién se queda con la amonestación. */
  kept_by?: 'provider' | 'platform' | null
  collected_via?: 'refund_deduction' | 'weekly_settlement' | 'none'
  counts_toward_block?: boolean
  /** Cancelaciones con contrato en 30 días, contando esta. */
  cancel_count?: number
  block_limit?: number
  strike?: boolean
  /** La pipa lleva más de 60 min de retraso: el cliente cancela gratis. */
  late?: boolean
}

/** Política de cancelación (foto del contrato o la que se firmaría). */
export interface CancelPolicy {
  client: {
    firmado: { pct: number; min: number; penalty: number }
    en_camino: { transfer_fee: number; min_pct: number; min_penalty: number }
  }
  provider: {
    firmado: { pct: number; min: number; penalty: number }
    en_camino: { pct: number; min: number; penalty: number }
  }
}

export interface ContractMember {
  household_id: number
  name: string | null
  liters: number
  share: number | null
}

/** Foto inmutable del pedido al firmarse (API_V3 §2). */
export interface Contract {
  folio: string
  version: number
  total: number
  liters_total: number
  scheduled_at?: string | null
  time_window?: string | null
  address?: string | null
  provider: { id: number; name: string; driver?: string | null; plate?: string | null }
  members: ContractMember[]
  cancel_policy?: unknown
  signed_at: string
}

export type ContractPhase = 'sin_contrato' | 'firmado' | 'en_camino' | 'entregado' | 'cancelado'

/** GET /api/orders/<id>/contract */
export interface ContractResponse {
  contract: Contract | null
  signed: boolean
  phase: ContractPhase
  terms: string[]
  policy?: CancelPolicy
  cancel_quote: { client: CancelQuote; provider: CancelQuote }
}

export interface Cancellation {
  id: number
  by: 'client' | 'provider'
  phase: string
  penalty: number
  refund_total: number
  reason: string | null
  /** 'aplicada' = descontada del reembolso (cliente) o 'pendiente' = va al corte semanal (pipa). */
  penalty_status?: 'pendiente' | 'aplicada' | 'condonada'
  collected_via?: 'refund_deduction' | 'weekly_settlement' | 'none'
  counts_toward_block?: boolean
  created_at: string
}

export interface LogEntry {
  id: string
  round?: number
  provider_name?: string
  message: string
  price_mxn?: number
  status?: 'counteroffer' | 'accepted' | 'rejected' | 'info'
  timestamp: string
}

export interface Member {
  id: string
  user_id: string
  name: string
  role: 'solicitante' | 'vecino'
  address: string
  liters: number
  amount_mxn: number
  accepted: boolean
  accepted_version: number | null
  payment_status: PaymentState
  idempotency_key: string | null
  tx_hash: string | null
  driver_delivered_liters: number | null
  driver_photo_url: string | null
  driver_notes: string | null
  buyer_confirmed: boolean | null
  buyer_received_liters: number | null
  buyer_issue_note: string | null
  refund_due?: number | null
  refund_status?: 'pendiente' | 'hecho' | null
}

export interface Offer {
  version: number
  provider: {
    id: string
    name: string
    owner_name: string
    driver?: string | null
    plate?: string | null
    rating?: number | null
    rating_count?: number | null
    tier?: Tier | null
    /** rating_count == 0: se muestra "Nuevo" en lugar de estrellas. */
    is_new?: boolean
    /** En observación (castigo vigente). */
    penalized?: boolean
  }
  /** Desglose de impuestos (orientativo) y etiqueta del ajuste por clima. */
  taxes?: Taxes | null
  weather_label?: string | null
  total_mxn: number
  water_mxn: number
  delivery_fee_mxn: number
  liters_total: number
  schedule: string
  provider_accepted: boolean
  created_at: string
}

export interface FundingSummary {
  confirmed: number
  requested: number
  total: number
}

/** Tipo de agua de la pipa: potable (consumo humano) o tratada (no potable). */
export type WaterType = 'potable' | 'tratada'

export const WATER_TYPE_LABEL: Record<WaterType, string> = {
  potable: 'Consumo humano',
  tratada: 'Agua tratada',
}

export const WATER_TYPE_HELP: Record<WaterType, string> = {
  potable: 'Agua para consumo humano',
  tratada: 'Agua tratada (no potable): lavado de autos, riego, construcción',
}

export interface TotalAdjustment {
  from_liters: number
  to_liters: number
  from_total: number
  to_total: number
  at?: string
}

export interface Order {
  id: string
  invite_code: string
  organizer_id: string
  organizer_name: string
  raw_text: string
  liters: number
  zone: string
  schedule: string
  max_budget: number
  status: OrderStatus
  members: Member[]
  offer: Offer | null
  negotiation_log: LogEntry[]
  funding: FundingSummary
  created_at: string
  /** Último cambio del pedido (para saber cuánto lleva esperando pipa). */
  updated_at?: string | null
  /** Pedido directo (Pedir pipa): destino, cita y calificación. */
  lat?: number | null
  lng?: number | null
  address?: string | null
  scheduled_at?: string | null
  mode?: string | null
  my_rating?: number | null
  can_rate?: boolean
  /** Pujas abiertas (solo tiene sentido si mode == 'bid'). */
  bids_open?: number
  my_report?: MyReport | null
  can_report?: boolean
  contract_signed?: boolean
  contract_folio?: string | null
  /** Cambio del total por los litros realmente juntados (antes vs. ahora). */
  total_adjustment?: TotalAdjustment | null
  cancellation?: Cancellation | null
  water_type?: WaterType | null
  /** Plazo para juntar el pago (desde que la pipa acepta). */
  funding_deadline?: string | null
  funding_hours?: number | null
  funding_extended?: boolean
  /** Momento local (ms) en que vence el plazo: evita depender del reloj del servidor. */
  funding_deadline_ms?: number | null
  delivery_mode?: 'asap' | 'scheduled'
  funded_at?: string | null
  contract_status?: ContractStatus | null
  cancel_reason?: string | null
  /** Respuesta de la pipa al pedido: esperando, aceptó o rechazó (null: aún no hay pipa). */
  provider_response?: ProviderResponse | null
  provider_name?: string | null
  /** Rechazado por la pipa y todavía se puede «Buscar otra pipa». */
  can_search_another?: boolean
}

export type ProviderResponse = 'pending' | 'accepted' | 'rejected'

export type ContractStatus = 'pendiente_firma' | 'firmado_pendiente_pago' | 'vigente' | 'cancelado'

export interface Settlement {
  order_id: string
  member_id: string
  member_name: string
  paid: number
  released: number
  held: number
  refunded: number
  status_label: string
}

export interface ProviderOrderItem {
  id: string
  zone: string
  organizer_name: string
  liters: number
  schedule: string
  total_mxn: number
  version: number
  status: OrderStatus
  provider_accepted: boolean
  funding: FundingSummary
  members_count: number
  lat?: number | null
  lng?: number | null
  address?: string | null
  scheduled_at?: string | null
}

// ------------------------------------------------- solicitudes abiertas (pipero)

export interface OpenRequest {
  id: number
  zone: string | null
  address: string | null
  lat: number
  lng: number
  liters: number
  households: number
  organizer_name: string | null
  time_window: string | null
  max_budget: number | null
  status: string
  waiting_s: number
  distance_km: number
  eta_min: number
  my_quote: number
  breakdown: { water: number; distance: number; fixed_fee: number }
  fits_budget: boolean
  fits_capacity: boolean
}

export interface OpenRequestsResponse {
  server_time: number
  me: { lat: number; lng: number }
  requests: OpenRequest[]
  /** Pipa suspendida por adeudo: no recibe solicitudes. */
  suspended?: boolean
}

// ------------------------------------------------------------ pipas en el mapa

export type Tier = 'oro' | 'plata' | 'bronce' | 'observacion' | 'nuevo'
export type LatLngTuple = [number, number]
export type TruckStatus = 'disponible' | 'ocupada' | 'en_servicio' | 'fuera_de_horario'

export interface FleetTruck {
  id: number
  name: string
  driver: string
  plate: string
  capacity_l: number
  rating: number
  rating_count: number
  tier: Tier
  price_per_1000: number
  price_per_km: number
  fixed_fee: number
  years_active?: number
  work_days: string
  work_hours: string
  status: TruckStatus
  route: LatLngTuple[]
  period_s: number
  phase: number
  lat: number
  lng: number
  water_type?: WaterType | null
}

export interface FleetResponse {
  server_time: number
  trucks: FleetTruck[]
}

export interface Weather {
  factor: number
  pct: number
  label: string
  reasons: string[]
  temp_max: number | null
  rain_mm: number | null
  rain_prob: number | null
  source: 'open-meteo' | 'none'
}

/** Dirección sugerida para un punto (GET /api/geocode/reverse). */
export interface ReverseAddress {
  address: string
  street: string
  number: string
  neighborhood: string
  borough: string
  postcode: string
}

/** Sugerencia de dirección mexicana (GET /api/geocode/search). */
export interface AddressResult {
  label: string
  street: string
  number: string
  neighborhood: string
  borough: string
  state: string
  postcode: string
  lat: number
  lng: number
}

export interface Taxes {
  water: number
  service: number
  iva: number
  subtotal: number
  total: number
  note: string
}

export interface ProviderBrief {
  id: number
  name: string
  driver: string
  plate: string
  rating: number
  rating_count: number
  tier: Tier
  is_new: boolean
  penalized: boolean
}

export type BidKind = 'accept' | 'counter' | 'reject'

export interface Bid {
  id: number
  provider: ProviderBrief
  total: number
  kind: BidKind
  /** Motivo corto cuando la pipa rechazó el precio. */
  reason?: string | null
  distance_km: number
  eta_min: number
  status: 'open' | 'chosen' | 'rejected'
  created_at: string
}

export type BidAdvice =
  | { ready: false; wait_s: number }
  | {
      ready: true
      wait_s: number
      suggested_offer: number
      lowest_counter: number | null
      message: string
      tips: string[]
    }

export interface BidsResponse {
  offer_total: number
  status: string
  suggested: { low: number; median: number }
  bids: Bid[]
  offer_at?: string
  elapsed_s?: number
  advice_after_s?: number
  /** null cuando ya hay una pipa que aceptó tu precio (o el pedido ya no está abierto). */
  advice?: BidAdvice | null
  /** Si la oferta es para una sola pipa. */
  target_provider_id?: number | null
  target_provider?: { id: number; name: string } | null
  /** Pipas que aún no responden. */
  pending?: number
  /** Nadie quiere el precio: todas rechazaron o descartaste sus contraofertas. */
  all_rejected?: boolean
  /** Precio que el agente recomienda para que una pipa lo acepte. */
  recommended_offer?: number | null
  /** Ninguna pipa carga estos litros. */
  no_capacity?: { max_liters: number; liters: number } | null
}

export type ReportCategory =
  | 'calidad_agua'
  | 'no_llego'
  | 'litros_incompletos'
  | 'cobro_indebido'
  | 'trato'
  | 'otro'

export interface MyReport {
  folio: string
  category: ReportCategory
  status: 'pendiente' | 'verificado' | 'descartado'
}

export interface ReportResponse {
  report: { id: number; folio: string; category: ReportCategory; status: MyReport['status']; created_at: string }
  support: { email: string; mailto: string }
}

export interface Quote {
  provider_id: number
  name: string
  driver: string
  plate: string
  rating: number
  rating_count: number
  tier: Tier
  lat: number
  lng: number
  distance_km: number
  eta_min: number
  breakdown: { water: number; distance: number; fixed_fee: number; weather_adj?: number }
  total: number
  capacity_l?: number
  is_new?: boolean
  penalized?: boolean
  weather?: Weather
  taxes?: Taxes
  water_type?: WaterType | null
  /** Abierta ahora (false si solo se puede agendar para cuando abra). */
  open_now?: boolean
  /** Puede entregar hoy (abierta ahora o abre más tarde hoy). */
  available_today?: boolean
  /** ISO (CDMX) de cuando abre; null si ya está abierta. */
  next_open_at?: string | null
  /** Tramos (ISO, CDMX) de los próximos 7 días en que la pipa trabaja; con include_later. */
  open_windows?: { start: string; end: string }[]
}

export interface TooSmallQuote {
  provider_id: number
  name: string
  capacity_l: number
  tier: Tier
  rating: number
  rating_count: number
  eta_min: number
  quote_for_capacity: number
  water_type?: WaterType | null
}

export interface QuotesResponse {
  weather?: Weather
  server_time: number
  liters: number
  origin: { lat: number; lng: number }
  quotes: Quote[]
  too_small?: TooSmallQuote[]
  /** ISO (CDMX) de la hora pedida; null = lo antes posible. */
  at?: string | null
  /** Pipas cercanas que no pueden a esa hora (cerradas u ocupadas). */
  unavailable_count?: number
  /** Horarios cercanos con pipas libres; at null = lo antes posible. */
  alternatives?: { at: string | null; count: number }[]
}

export type TrackingPhase = 'esperando_fondeo' | 'programada' | 'en_camino' | 'llego' | 'entregada'

export interface TrackingStep {
  key: 'pagado' | 'en_camino' | 'llego' | 'entregado'
  label: string
  done: boolean
  state: 'done' | 'current' | 'todo'
}

export interface Tracking {
  order_id: number | string
  status: string
  phase: TrackingPhase
  provider: {
    id: number
    name: string
    driver: string
    plate: string
    rating: number
    tier: Tier
  } | null
  destination: { lat: number; lng: number; address?: string | null }
  /** Desde dónde salió la pipa (null hasta que se despacha). */
  origin?: { lat: number; lng: number } | null
  /** Largo del viaje y lo que falta (km, en línea recta). */
  distance_km?: number | null
  remaining_km?: number | null
  steps?: TrackingStep[]
  contract_signed?: boolean
  truck: { lat: number; lng: number } | null
  route: LatLngTuple[]
  dispatched_at: string | null
  trip_s: number
  progress: number
  eta_min: number | null
  scheduled_at: string | null
  server_time: number
}

export interface InterviewMessage {
  role: 'agent' | 'provider'
  text: string
}

export interface InterviewPricing {
  price_per_1000: number
  price_per_km: number
  fixed_fee: number
  min_total: number
  explanation: string
}

export interface InterviewState {
  status: 'in_progress' | 'done'
  next_key?: string | null
  question?: string | null
  answers?: Record<string, unknown>
  messages: InterviewMessage[]
  pricing?: InterviewPricing | null
}

export interface MeResponse {
  provider?: { id: number; interview_done: boolean } | null
  [key: string]: unknown
}

// ------------------------------------------------------------------ CoDi (pey)

export interface CodiCharge {
  id: number
  qr_id: string | null
  /** Cadena EMV del QR: se dibuja tal cual, sin modificarla (vacía en cobros por notificación). */
  qr_string: string | null
  /** Mi parte real. */
  amount: number
  /** Lo que realmente se cobra (en modo demo puede ser menor que `amount`). */
  charged_amount?: number
  paid_amount: number
  concept: string
  expires_at: string | null
  status: 'pending' | 'paid' | 'expired'
  payee: { name: string; kind: 'provider' | 'platform_test' }
  /** 'qr' (escanear) o 'push' (notificación de cobro al celular). */
  kind?: 'qr' | 'push'
  demo?: { cap: number | null; receiver: string; message?: string } | null
  /** Comprobante: folio del cobro y fecha/hora del pago (ISO). */
  folio?: string
  paid_at?: string | null
  created_at?: string | null
  /** Últimos 4 dígitos del celular al que se mandó el cobro (solo 'push'). */
  phone_last4?: string | null
}

export interface CodiChargeResponse {
  charge: CodiCharge | null
  order: Order
  /** Últimos 4 dígitos del último celular usado en un cobro push (para sugerirlo). */
  last_push_phone_last4?: string | null
}

/** GET /api/config/payments */
export interface PaymentsConfig {
  demo: boolean
  cap: number | null
  receiver_label: string | null
  /** Mensaje único del backend sobre a dónde llega el cobro demo. */
  message?: string | null
}

export type CodiBankStatus = 'PENDING' | 'PROCESSING' | 'ACTIVE' | 'ERROR'

export interface BankAccount {
  id: number
  codi_status: CodiBankStatus | null
  clabe_last4: string
  alias: string
  name: string
  entity: 'BUSINESS' | 'PERSON'
  error_message: string | null
}

export interface BankAccountInput {
  alias: string
  name: string
  clabe: string
  entity: 'BUSINESS' | 'PERSON'
  taxId?: string
}
