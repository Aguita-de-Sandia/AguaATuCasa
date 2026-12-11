import { ScrollText } from 'lucide-react'
import { RULES } from '../onboarding/validation'
import { InfoCard } from './Parts'

/** Reglas y políticas que aceptó el pipero en el alta (cancelaciones, liquidación, reputación). */
export function ReglasCard({ acceptedAt }: { acceptedAt?: string | null }) {
  const fecha = acceptedAt ? new Date(acceptedAt).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' }) : null
  return (
    <InfoCard id="cuenta-reglas" title="Reglas y políticas" icon={ScrollText}>
      <div className="space-y-1.5">
        {RULES.map((r) => (
          <details key={r.title} className="group rounded-xl border border-line bg-surface px-3 py-2">
            <summary className="cursor-pointer text-sm font-bold text-ink marker:text-turquesa-600">{r.title}</summary>
            <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-ink-muted">
              {r.items.map((i) => (
                <li key={i}>{i}</li>
              ))}
            </ul>
          </details>
        ))}
      </div>
      {fecha && <p className="mt-2 text-xs text-ink-subtle">Aceptaste estas reglas el {fecha}.</p>}
    </InfoCard>
  )
}
