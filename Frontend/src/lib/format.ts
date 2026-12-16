export const mxn = (n: number) =>
  n.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export const mxn0 = (n: number) => n.toLocaleString('es-MX', { maximumFractionDigits: 0 })

const MX_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' })
const MX_HOUR = new Intl.DateTimeFormat('es-MX', {
  timeZone: 'America/Mexico_City',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
const MX_WEEKDAY = new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Mexico_City', weekday: 'long' })

/** "Hoy desde las 07:00", "Mañana desde las 07:00" o "Jueves desde las 08:00" (hora de CDMX). */
export function openFromLabel(iso: string, nowMs: number = Date.now()): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return 'Otro día'
  const dayOf = (d: Date) => Date.parse(`${MX_DAY.format(d)}T00:00:00Z`)
  const diff = Math.round((dayOf(at) - dayOf(new Date(nowMs))) / 86400000)
  const hour = MX_HOUR.format(at)
  const wd = MX_WEEKDAY.format(at)
  const day = diff <= 0 ? 'Hoy' : diff === 1 ? 'Mañana' : wd.charAt(0).toUpperCase() + wd.slice(1)
  return `${day} desde las ${hour}`
}
