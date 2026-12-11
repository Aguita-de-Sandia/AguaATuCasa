/**
 * Flota y cotizaciones falsas para el modo mock (VITE_USE_MOCKS=true).
 * Usa la misma simulación que el backend (sim.ts) para que el mapa se mueva.
 */
import type { FleetResponse, FleetTruck, LatLngTuple, Quote, QuotesResponse, Tier } from '../types'
import { haversineKm, serverNowS, truckPositionAt } from './sim'

function loop(center: LatLngTuple, dLat: number, dLng: number): LatLngTuple[] {
  const [la, ln] = center
  return [
    [la - dLat, ln - dLng],
    [la - dLat, ln + dLng],
    [la, ln + dLng * 1.4],
    [la + dLat, ln + dLng],
    [la + dLat, ln - dLng],
    [la, ln - dLng * 1.4],
  ]
}

interface Seed {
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
  center: LatLngTuple
  r: [number, number]
  period_s: number
  phase: number
}

const SEEDS: Seed[] = [
  { id: 1, name: 'Pipas Don Beto', driver: 'Beto Ramírez', plate: 'AGF-102', capacity_l: 10000, rating: 4.9, rating_count: 132, tier: 'oro', price_per_1000: 220, price_per_km: 12, fixed_fee: 100, center: [19.3574, -99.0927], r: [0.009, 0.011], period_s: 600, phase: 0.1 },
  { id: 2, name: 'Pipas del Valle', driver: 'Carlos Méndez', plate: 'AGF-215', capacity_l: 10000, rating: 4.6, rating_count: 54, tier: 'plata', price_per_1000: 205, price_per_km: 11, fixed_fee: 90, center: [19.3702, -99.1051], r: [0.008, 0.01], period_s: 540, phase: 0.45 },
  { id: 3, name: 'Agua Express Sur', driver: 'Luis Herrera', plate: 'AGF-318', capacity_l: 5000, rating: 4.2, rating_count: 21, tier: 'bronce', price_per_1000: 190, price_per_km: 10, fixed_fee: 80, center: [19.3455, -99.0788], r: [0.007, 0.009], period_s: 480, phase: 0.7 },
  { id: 4, name: 'Cristal Iztapalapa', driver: 'Marta Solís', plate: 'AGF-427', capacity_l: 10000, rating: 0, rating_count: 0, tier: 'nuevo', price_per_1000: 180, price_per_km: 10, fixed_fee: 70, center: [19.3610, -99.0690], r: [0.006, 0.008], period_s: 420, phase: 0.25 },
  { id: 5, name: 'Pipas La Gota', driver: 'Raúl Ortega', plate: 'AGF-533', capacity_l: 5000, rating: 3.7, rating_count: 9, tier: 'observacion', price_per_1000: 170, price_per_km: 9, fixed_fee: 60, center: [19.3320, -99.1010], r: [0.006, 0.009], period_s: 500, phase: 0.85 },
]

export function mockFleet(): FleetResponse {
  const now = serverNowS()
  const trucks: FleetTruck[] = SEEDS.map((s) => {
    const route = loop(s.center, s.r[0], s.r[1])
    const base = {
      id: s.id,
      name: s.name,
      driver: s.driver,
      plate: s.plate,
      capacity_l: s.capacity_l,
      rating: s.rating,
      rating_count: s.rating_count,
      tier: s.tier,
      price_per_1000: s.price_per_1000,
      price_per_km: s.price_per_km,
      fixed_fee: s.fixed_fee,
      years_active: 4 + s.id,
      work_days: 'Lun–Sáb',
      work_hours: '00:00–23:59',
      status: 'disponible' as const,
      route,
      period_s: s.period_s,
      phase: s.phase,
    }
    const p = truckPositionAt({ ...base, lat: 0, lng: 0 }, now)
    return { ...base, lat: p.lat, lng: p.lng }
  })
  return { server_time: now, trucks }
}

const TIER_ORDER: Record<Tier, number> = { oro: 0, plata: 1, bronce: 2, nuevo: 3, observacion: 4 }
const TIER_FACTOR: Record<Tier, number> = { oro: 1.1, plata: 1.05, bronce: 1, nuevo: 1, observacion: 0.95 }

export function mockQuotes(lat: number, lng: number, liters: number): QuotesResponse {
  const fleet = mockFleet()
  const quotes: Quote[] = fleet.trucks
    .filter((t) => t.capacity_l >= liters)
    .map((t) => {
      const km = haversineKm([lat, lng], [t.lat, t.lng])
      const water = Math.round((liters / 1000) * t.price_per_1000 * TIER_FACTOR[t.tier] * 100) / 100
      const distance = Math.round(km * t.price_per_km * 100) / 100
      return {
        provider_id: t.id,
        name: t.name,
        driver: t.driver,
        plate: t.plate,
        rating: t.rating,
        rating_count: t.rating_count,
        tier: t.tier,
        lat: t.lat,
        lng: t.lng,
        distance_km: Math.round(km * 10) / 10,
        eta_min: Math.ceil((km / 25) * 60) + 3,
        breakdown: { water, distance, fixed_fee: t.fixed_fee },
        total: Math.round((water + distance + t.fixed_fee) * 100) / 100,
      }
    })
    .sort(
      (a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier] || a.total - b.total || a.eta_min - b.eta_min,
    )
  return { server_time: fleet.server_time, liters, origin: { lat, lng }, quotes }
}
