import { dayChipLabel, mxDayKey, mxHour } from './format'

export interface Slot {
  /** ISO (UTC) del instante. */
  iso: string
  /** AAAA-MM-DD en CDMX. */
  day: string
  /** HH:mm en CDMX. */
  hour: string
}

const STEP_MS = 30 * 60 * 1000
/** Anticipación mínima de una entrega agendada (el servidor rechaza lo que cae antes). */
export const MIN_LEAD_MS = 60 * 60 * 1000
const HORIZON_MS = 7 * 24 * 60 * 60 * 1000

/** Horas que se pueden elegir para programar: cada 30 min, desde dentro de 1 h y hasta 7 días. */
export function scheduleSlots(nowMs: number): Slot[] {
  const out: Slot[] = []
  const first = Math.ceil((nowMs + MIN_LEAD_MS) / STEP_MS) * STEP_MS
  for (let t = first; t <= nowMs + HORIZON_MS; t += STEP_MS) {
    const iso = new Date(t).toISOString()
    out.push({ iso, day: mxDayKey(iso), hour: mxHour(iso) })
  }
  return out
}

/** Días con al menos una hora disponible, en orden. */
export function daysOf(slots: Slot[], nowMs: number): { day: string; label: string }[] {
  const seen = new Map<string, string>()
  for (const s of slots) if (!seen.has(s.day)) seen.set(s.day, dayChipLabel(s.iso, nowMs))
  return [...seen].map(([day, label]) => ({ day, label }))
}
