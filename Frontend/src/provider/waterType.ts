import type { WaterType } from '../api/onboarding'

/** Clasificación del agua que vende la pipa. */
export const WATER_TYPES: { v: WaterType; label: string; short: string; description: string }[] = [
  {
    v: 'potable',
    label: 'Agua para consumo humano',
    short: 'Potable',
    description: 'Agua potable para beber, cocinar y uso en casa.',
  },
  {
    v: 'tratada',
    label: 'Agua tratada (no potable)',
    short: 'Tratada',
    description: 'Lavado de autos, riego, construcción. No es para beber.',
  },
]

/** Acepta el alias heredado `no_potable` y lo lleva a `tratada`. */
export function normalizeWaterType(v: string | null | undefined): WaterType | null {
  if (v === 'potable') return 'potable'
  if (v === 'tratada' || v === 'no_potable') return 'tratada'
  return null
}

export const waterTypeLabel = (v: string | null | undefined) => {
  const n = normalizeWaterType(v)
  return n ? WATER_TYPES.find((w) => w.v === n)!.label : null
}
