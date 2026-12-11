/** Mensajes en español para los errores de Clerk. */
const MESSAGES: Record<string, string> = {
  form_identifier_not_found: 'No encontramos una cuenta con ese correo. Crea una cuenta primero.',
  form_param_format_invalid: 'Revisa el formato del dato que escribiste.',
  form_code_incorrect: 'El código no es correcto. Revísalo e inténtalo de nuevo.',
  verification_failed: 'No se pudo verificar el código. Pide uno nuevo.',
  verification_expired: 'El código venció. Pide uno nuevo.',
  form_identifier_exists: 'Ya existe una cuenta con ese correo. Inicia sesión.',
  form_password_pwned: 'Esa contraseña apareció en filtraciones. Elige otra.',
  form_password_length_too_short: 'La contraseña es muy corta (mínimo 8 caracteres).',
  form_password_size_in_bytes_exceeded: 'La contraseña es demasiado larga.',
  too_many_requests: 'Demasiados intentos. Espera un momento e inténtalo de nuevo.',
  session_exists: 'Ya tienes una sesión abierta.',
  captcha_invalid: 'No se pudo verificar que eres una persona. Recarga la página.',
}

export function spanishError(err: unknown): string {
  const e = err as { code?: string; errors?: Array<{ code?: string }> } | null
  const code = e?.code ?? e?.errors?.[0]?.code
  if (code && MESSAGES[code]) return MESSAGES[code]
  if (code?.startsWith('form_password')) return 'La contraseña no cumple los requisitos. Prueba con una más larga.'
  return 'Algo salió mal. Inténtalo de nuevo en un momento.'
}

export const HOME_URL = () => `${window.location.origin}/#/`
export const CALLBACK_URL = () => `${window.location.origin}/#/sso-callback`

/** Navega tras finalizar la sesión (decorateUrl puede devolver una URL absoluta). */
export function goHome(decorateUrl: (to: string) => string) {
  const url = decorateUrl('/#/')
  window.location.assign(url.startsWith('http') ? url : `${window.location.origin}${url}`)
}

export const inputClass =
  'w-full rounded-xl border border-line bg-surface-sunken px-3 py-2.5 text-sm text-ink outline-none focus:border-turquesa-600 focus:ring-2 focus:ring-turquesa-600/20'
export const primaryBtn =
  'w-full rounded-xl bg-turquesa-600 py-3 text-sm font-bold text-white hover:bg-turquesa-700 disabled:opacity-60'
