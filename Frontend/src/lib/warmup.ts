import { API_URL } from '../api/config'

function preconnect(href: string) {
  const link = document.createElement('link')
  link.rel = 'preconnect'
  link.href = href
  link.crossOrigin = ''
  document.head.appendChild(link)
}

/** Dominio del Frontend API de Clerk: va codificado (base64) en la llave publicable. */
function clerkFrontendApi(key: string | undefined): string | null {
  try {
    const encoded = key?.split('_').slice(2).join('_')
    if (!encoded) return null
    const host = atob(encoded).replace(/\$$/, '')
    return host.includes('.') ? `https://${host}` : null
  } catch {
    return null
  }
}

/**
 * Se ejecuta al arrancar, antes de que cargue Clerk:
 *  - abre las conexiones (DNS + TLS) a la API y a Clerk en paralelo con el JS;
 *  - despierta la API (Render free duerme tras 15 min) sin esperar la respuesta.
 */
export function warmUp() {
  if (typeof document === 'undefined' || !API_URL) return
  preconnect(API_URL)
  const clerk = clerkFrontendApi(import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as string | undefined)
  if (clerk) preconnect(clerk)
  void fetch(`${API_URL}/api/health`, { method: 'GET', mode: 'no-cors', cache: 'no-store', keepalive: true }).catch(
    () => undefined,
  )
}
