import { Logo } from './Logo'

/** Pantalla completa cuando falta configuración obligatoria del entorno. */
export function ConfigError({ message }: { message: string }) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-ink px-4 text-white">
      <div role="alert" className="max-w-md space-y-3 rounded-3xl bg-surface-raised p-6 text-ink shadow-2xl">
        <div className="flex items-center gap-2">
          <Logo size={28} />
          <span className="titulo-md">Agua en tu Casa</span>
        </div>
        <h1 className="titulo-lg">Configuración incompleta</h1>
        <p className="text-sm text-ink-muted">{message}</p>
      </div>
    </div>
  )
}
