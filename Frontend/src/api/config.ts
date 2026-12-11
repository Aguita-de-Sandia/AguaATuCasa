const RAW_API_URL = ((import.meta.env.VITE_API_URL as string | undefined) ?? '')
  .trim()
  .replace(/\/$/, '')

// Protección contra un error común al desplegar: poner en VITE_API_URL la URL del
// propio front (aguaflow-web…) en lugar de la de la API (aguaflow-api…).
function resolveApiUrl(raw: string): string {
  if (!raw || typeof window === 'undefined') return raw
  try {
    const u = new URL(raw)
    if (u.host === window.location.host && /-web(\.|-)/.test(u.host)) {
      u.host = u.host.replace(/-web(?=\.|-)/, '-api')
      return u.toString().replace(/\/$/, '')
    }
  } catch {
    // URL inválida: se usa tal cual y el error se verá en la consola.
  }
  return raw
}

export const API_URL = resolveApiUrl(RAW_API_URL)

export const USE_MOCKS =
  ((import.meta.env.VITE_USE_MOCKS as string | undefined) ?? 'true').toLowerCase() !== 'false' ||
  API_URL.length === 0
