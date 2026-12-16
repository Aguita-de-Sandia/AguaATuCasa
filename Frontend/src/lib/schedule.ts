import { dayChipLabel, mxDayKey, mxHour } from './format'
import type { Quote } from '../types'

export interface Slot {
  /** ISO con zona de CDMX. */
  iso: string
  /** AAAA-MM-DD en CDMX. */
  day: string
  /** HH:mm en CDMX. */
  hour: string
}

const STEP_MS = 30 * 60 * 1000
/** Margen mínimo para que la pipa vea el pedido y pueda aceptarlo. */
const MIN_LEAD_MS = 30 * 60 * 1000

/** Horas de entrega que se pueden proponer a una pipa: cada 30 min dentro de sus días y horas de trabajo. */
export function slotsFor(quote: Quote | null | undefined, nowMs: number): Slot[] {
  if (!quote) return []
  const out: Slot[] = []
  for (const w of quote.open_windows ?? []) {
    const end = Date.parse(w.end)
    for (let t = Date.parse(w.start); t < end; t += STEP_MS) {
      if (t < nowMs + MIN_LEAD_MS) continue
      const iso = new Date(t).toISOString()
      out.push({ iso, day: mxDayKey(iso), hour: mxHour(iso) })
    }
  }
  return out
}

/** Días con al menos una hora disponible, en orden. */
export function daysOf(slots: Slot[], nowMs: number): { day: string; label: string }[] {
  const seen = new Map<string, string>()
  for (const s of slots) if (!seen.has(s.day)) seen.set(s.day, dayChipLabel(s.iso, nowMs))
  return [...seen].map(([day, label]) => ({ day, label }))
}
