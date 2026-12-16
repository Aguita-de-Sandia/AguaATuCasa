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

const MX_DAYNUM = new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Mexico_City', day: 'numeric' })
const MX_MONTH = new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Mexico_City', month: 'short' })

/** Días de calendario (CDMX) entre ahora y la fecha: 0 = hoy, 1 = mañana. */
function mxDayDiff(at: Date, nowMs: number): number {
  const dayOf = (d: Date) => Date.parse(`${MX_DAY.format(d)}T00:00:00Z`)
  return Math.round((dayOf(at) - dayOf(new Date(nowMs))) / 86400000)
}

/** "hoy 15:30", "mañana 09:00" o "jueves 17 dic 09:00" (hora de CDMX), para una entrega agendada. */
export function scheduleLabel(iso: string, nowMs: number = Date.now()): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ''
  const diff = mxDayDiff(at, nowMs)
  const hour = MX_HOUR.format(at)
  if (diff <= 0) return `hoy ${hour}`
  if (diff === 1) return `mañana ${hour}`
  return `${MX_WEEKDAY.format(at)} ${MX_DAYNUM.format(at)} ${MX_MONTH.format(at).replace('.', '')} ${hour}`
}

/** Etiqueta corta de un día para un selector: "Hoy", "Mañana" o "Jue 17". */
export function dayChipLabel(iso: string, nowMs: number = Date.now()): string {
  const at = new Date(iso)
  const diff = mxDayDiff(at, nowMs)
  if (diff <= 0) return 'Hoy'
  if (diff === 1) return 'Mañana'
  const wd = MX_WEEKDAY.format(at)
  return `${wd.charAt(0).toUpperCase()}${wd.slice(1, 3)} ${MX_DAYNUM.format(at)}`
}

/** Clave de día (AAAA-MM-DD, hora de CDMX) y hora (HH:mm) de un instante. */
export const mxDayKey = (iso: string) => MX_DAY.format(new Date(iso))
export const mxHour = (iso: string) => MX_HOUR.format(new Date(iso))
