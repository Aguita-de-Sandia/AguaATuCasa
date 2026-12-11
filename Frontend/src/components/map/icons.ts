import L from 'leaflet'
import type { Tier } from '../../types'

export const TIER_COLOR: Record<Tier, string> = {
  oro: '#e8a33d',
  plata: '#8496a8',
  bronce: '#b4713a',
  observacion: '#a3261b',
  nuevo: '#3e8fd0',
}

export const TIER_LABEL: Record<Tier, string> = {
  oro: 'Oro',
  plata: 'Plata',
  bronce: 'Bronce',
  observacion: 'Observación',
  nuevo: 'Nuevo',
}

const TRUCK_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/></svg>'

const cache = new Map<string, L.DivIcon>()

/** Pipa: círculo turquesa de marca con anillo del color del nivel. */
export function truckIcon(tier: Tier, selected = false): L.DivIcon {
  const key = `${tier}:${selected}`
  const hit = cache.get(key)
  if (hit) return hit
  const size = selected ? 48 : 40
  const icon = L.divIcon({
    className: 'af-marker',
    html: `<div class="af-truck${selected ? ' af-truck-sel' : ''}" style="border-color:${TIER_COLOR[tier]}">${TRUCK_SVG}</div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -size / 2],
  })
  cache.set(key, icon)
  return icon
}

const DROP_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="#ffffff" stroke="#ffffff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5C6 11.1 5 13 5 15a7 7 0 0 0 7 7z"/></svg>'

/** Mi ubicación / destino: gota azul. */
export const pinIcon = L.divIcon({
  className: 'af-marker',
  html: `<div class="af-pin">${DROP_SVG}</div>`,
  iconSize: [36, 44],
  iconAnchor: [18, 42],
})
