import type { PersonaAnswers, PipaAnswers } from '../../api/onboarding'

export type PersonaErrors = Partial<Record<keyof PersonaAnswers, string>>

export const MODES: { v: PersonaAnswers['work_mode']; label: string; d: string }[] = [
  { v: 'independiente', label: 'Por mi cuenta', d: 'La pipa es mía o la trabajo yo solo.' },
  { v: 'empresa', label: 'Para una empresa', d: 'Soy parte de una empresa de pipas.' },
  { v: 'cooperativa', label: 'En una cooperativa', d: 'Trabajo con otros socios.' },
]
export const ROLES: { v: PersonaAnswers['company_role']; label: string }[] = [
  { v: 'dueno', label: 'Dueño' },
  { v: 'chofer', label: 'Chofer' },
  { v: 'encargado', label: 'Encargado' },
]

export function validatePersona(a: PersonaAnswers): PersonaErrors {
  const e: PersonaErrors = {}
  if (a.owner_full_name.trim().split(/\s+/).filter(Boolean).length < 2) e.owner_full_name = 'Escribe tu nombre y apellido.'
  let digits = a.phone.replace(/\D/g, '')
  if (digits.length === 12 && digits.startsWith('52')) digits = digits.slice(2)
  if (!/^[2-9]\d{9}$/.test(digits)) e.phone = 'El teléfono debe tener 10 dígitos.'
  if (a.years_active === null || !(a.years_active >= 0 && a.years_active <= 60)) e.years_active = 'Escribe tus años de experiencia (0 a 60).'
  if (a.work_mode !== 'independiente') {
    if (a.company_name.trim().length < 2) e.company_name = 'Escribe el nombre de la empresa.'
    if (!a.fleet_size || a.fleet_size < 1) e.fleet_size = 'Indica cuántas pipas tiene la empresa.'
  }
  return e
}

export type PipaErrors = Partial<Record<keyof PipaAnswers, string>>
export const DAYS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom']

export function validatePipa(a: PipaAnswers): PipaErrors {
  const e: PipaErrors = {}
  if (a.name.trim().length < 3) e.name = 'Escribe el nombre comercial de tu pipa.'
  if (!a.capacity_l || a.capacity_l < 500 || a.capacity_l > 60000) e.capacity_l = 'La capacidad debe estar entre 500 y 60,000 L.'
  if (!/^[A-Za-z0-9-]{5,9}$/.test(a.plate.replace(/\s/g, ''))) e.plate = 'Las placas deben tener de 5 a 9 letras o números.'
  if (!a.water_type) e.water_type = 'Elige el tipo de agua que vendes.'
  if (a.zones.length === 0) e.zones = 'Elige al menos una zona.'
  if (a.work_days.length === 0) e.work_days = 'Elige al menos un día.'
  if (!a.work_hours.from || !a.work_hours.to || a.work_hours.to <= a.work_hours.from)
    e.work_hours = 'La hora de cierre debe ser posterior a la de inicio.'
  return e
}

export const RULES: { title: string; items: string[] }[] = [
  {
    title: 'Contrato por pedido',
    items: [
      'Cada pedido se firma al quedar pagado completo: precio, litros, fecha y dirección quedan fijos.',
      'Tú entregas los litros acordados y registras la entrega con evidencia.',
    ],
  },
  {
    title: 'Cancelaciones y amonestaciones',
    items: [
      'Antes del pago completo, cancelar o rechazar no cuesta y no genera strike.',
      'Con el pedido pagado: 20 % del total (mínimo $150) si aún no sales, 30 % (mínimo $250) si ya vas en camino; además reembolsas el 100 % y recibes un strike.',
      'Si llegas 60 minutos tarde, el cliente cancela gratis y la amonestación es tuya.',
    ],
  },
  {
    title: 'Liquidación semanal',
    items: [
      'Cada semana (lunes a domingo) pagas a la plataforma 6 % de comisión + IVA y tus amonestaciones.',
      'Tus primeros 30 días no pagas comisión. La comisión tiene un tope de $1,500 al mes.',
      'Si una liquidación vence sin pagarse, tu pipa se suspende hasta ponerte al corriente.',
    ],
  },
  {
    title: 'Reputación y reportes',
    items: [
      'Empiezas en nivel Nuevo; con buenas calificaciones subes a Bronce, Plata y Oro y apareces antes.',
      'Los clientes pueden reportar problemas (calidad, litros incompletos, no llegaste). Si soporte los verifica, bajan tu nivel.',
    ],
  },
]

