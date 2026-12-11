import { Logo } from './Logo'

/**
 * Pantalla completa cuando falta configuración obligatoria del entorno.
 * Al público solo se le muestra un mensaje genérico; el detalle técnico
 * (qué variable falta) solo aparece en la consola durante el desarrollo.
 */
export function ConfigError({ detail }: { detail: string }) {
  if (import.meta.env.DEV) console.error(`[config] ${detail}`)
  return (
    <div className="flex min-h-dvh items-center justify-center bg-ink px-4 text-white">
      <div role="alert" className="max-w-md space-y-3 rounded-3xl bg-surface-raised p-6 text-ink shadow-2xl">
        <div className="flex items-center gap-2">
          <Logo size={28} />
          <span className="titulo-md">Agua en tu Casa</span>
        </div>
        <h1 className="titulo-lg">Volvemos en unos minutos</h1>
        <p className="text-sm text-ink-muted">
          Estamos actualizando el servicio. Intenta de nuevo en un momento.
        </p>
      </div>
    </div>
  )
}
