const WEIGHTS = [3, 7, 1]

/** Valida una CLABE: 18 dígitos y dígito verificador (pesos 3,7,1 repetidos). */
export function validateClabe(value: string): string | null {
  const clabe = value.replace(/[\s-]/g, '')
  if (!/^\d{18}$/.test(clabe)) return 'La CLABE debe tener exactamente 18 dígitos.'
  let sum = 0
  for (let i = 0; i < 17; i++) sum += Number(clabe[i]) * WEIGHTS[i % 3]
  const check = (10 - (sum % 10)) % 10
  if (check !== Number(clabe[17])) return 'La CLABE no es válida (dígito verificador incorrecto).'
  return null
}

export function normalizeClabe(value: string): string {
  return value.replace(/[\s-]/g, '')
}
