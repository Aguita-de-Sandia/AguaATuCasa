import type { Tier } from '../../api/provider'

const STYLE: Record<Tier, { label: string; cls: string }> = {
  oro: { label: 'Oro', cls: 'bg-ambar-50 text-pendiente ring-ambar-500/50' },
  plata: { label: 'Plata', cls: 'bg-surface-sunken text-ink-muted ring-line-strong' },
  bronce: { label: 'Bronce', cls: 'bg-ambar-50 text-ink-muted ring-line' },
  nuevo: { label: 'Nuevo', cls: 'bg-azul-cielo-100 text-en-entrega ring-azul-cielo-400/50' },
  observacion: { label: 'Observación', cls: 'bg-error/10 text-error ring-error/30' },
}

export function ProviderTierBadge({ tier }: { tier: Tier }) {
  const s = STYLE[tier] ?? STYLE.nuevo
  return (
    <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-bold ring-1 ${s.cls}`}>
      {s.label}
    </span>
  )
}
