import { useState } from 'react'
import { useApi } from '../../api'
import { finishOnboarding, saveOnboardingStep, type OnboardingState } from '../../api/onboarding'
import { Choice, FormError, StepFooter } from './ui'
import { ghostBtn, primaryBtn } from './styles'

const RULES: { title: string; items: string[] }[] = [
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

export function ReglasStep({
  onFinished,
  onBack,
  headingRef,
}: {
  state: OnboardingState
  onFinished: (s: OnboardingState) => void
  onBack: () => void
  headingRef: React.RefObject<HTMLHeadingElement | null>
}) {
  const { request } = useApi()
  const [ok, setOk] = useState(false)
  const [touched, setTouched] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function finish() {
    setTouched(true)
    if (!ok) return
    setSaving(true)
    setError(null)
    try {
      await saveOnboardingStep(request, 'reglas', { accepted: true })
      onFinished(await finishOnboarding(request))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo terminar tu alta.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h2 id="paso-titulo" ref={headingRef} tabIndex={-1} className="titulo-lg text-ink outline-none">
          Reglas y listo
        </h2>
        <p className="mt-1 text-sm text-ink-muted">Lo esencial, en corto. Léelo antes de empezar.</p>
      </div>
      {RULES.map((r) => (
        <section key={r.title} aria-label={r.title} className="rounded-2xl border border-line bg-surface-sunken p-3">
          <h3 className="text-sm font-bold text-ink">{r.title}</h3>
          <ul className="mt-1 list-disc space-y-1 pl-4 text-sm text-ink-muted">
            {r.items.map((i) => (
              <li key={i}>{i}</li>
            ))}
          </ul>
        </section>
      ))}
      <Choice type="checkbox" name="rules" checked={ok} onChange={setOk}>
        Leí y acepto las reglas de Agua en tu Casa para piperos
      </Choice>
      {touched && !ok && (
        <p role="alert" className="text-xs font-semibold text-error">
          Marca la casilla para terminar tu alta.
        </p>
      )}
      <FormError message={error} />
      <StepFooter>
        <button type="button" onClick={onBack} className={ghostBtn}>
          Atrás
        </button>
        <button type="button" disabled={saving} onClick={() => void finish()} className={primaryBtn}>
          {saving ? 'Terminando…' : 'Terminar mi alta'}
        </button>
      </StepFooter>
    </div>
  )
}
