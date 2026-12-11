import { UserButton } from '@clerk/react'
import { Check } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { OnboardingState, OnboardingStepKey } from '../../api/onboarding'
import { Logo } from '../../components/Logo'
import { SideSwitcher } from '../../components/SideSwitcher'
import { CobrosStep } from './CobrosStep'
import { PersonaStep } from './PersonaStep'
import { PipaStep } from './PipaStep'
import { ReglasStep } from './ReglasStep'
import { TarifaStep } from './TarifaStep'

const ORDER: OnboardingStepKey[] = ['persona', 'pipa', 'tarifa', 'cobros', 'reglas']
const SHORT: Record<OnboardingStepKey, string> = {
  persona: 'Tú',
  pipa: 'Tu pipa',
  tarifa: 'Tarifa',
  cobros: 'Cobros',
  reglas: 'Reglas',
}

/** Alta de pipero obligatoria: solo se ve este asistente hasta terminarla. Cada paso se guarda al avanzar. */
export function OnboardingWizard({
  state,
  onChange,
}: {
  state: OnboardingState
  onChange: (s: OnboardingState) => void
}) {
  const [view, setView] = useState<OnboardingStepKey>(state.current_step ?? 'reglas')
  const headingRef = useRef<HTMLHeadingElement>(null)
  const scrollRef = useRef<HTMLElement>(null)
  const mounted = useRef(false)

  // Al cambiar de paso: arriba del todo y foco en el título del nuevo paso.
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 })
    if (mounted.current) headingRef.current?.focus()
    mounted.current = true
  }, [view])

  const idx = ORDER.indexOf(view)
  const doneMap = Object.fromEntries(state.steps.map((s) => [s.key, s.done])) as Record<OnboardingStepKey, boolean>
  const reachable = (k: OnboardingStepKey) => ORDER.slice(0, ORDER.indexOf(k)).every((p) => doneMap[p])
  const back = () => setView(ORDER[Math.max(0, idx - 1)])
  const saved = (s: OnboardingState) => {
    onChange(s)
    setView(s.current_step ?? 'reglas')
  }

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-surface">
      <header className="flex items-center justify-between gap-2 border-b border-line bg-surface-raised px-4 py-2">
        <div className="flex items-center gap-2">
          <Logo size={28} decorative />
          <span className="titulo-md text-ink">Alta de pipero</span>
        </div>
        <div className="flex items-center gap-2">
          <SideSwitcher compact />
          <UserButton />
        </div>
      </header>

      <main ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 sm:p-6">
        <div className="mx-auto w-full max-w-xl">
          <p className="mb-3 text-sm text-ink-muted">
            Completa estos pasos para empezar a recibir pedidos. Se guardan solos: puedes salir y retomar cuando quieras.
          </p>
          <nav aria-label="Progreso del alta" className="mb-3">
            <ol className="grid grid-cols-5 gap-1">
              {ORDER.map((k, i) => {
                const current = k === view
                const ok = doneMap[k]
                const can = reachable(k)
                return (
                  <li key={k}>
                    <button
                      type="button"
                      disabled={!can}
                      aria-current={current ? 'step' : undefined}
                      onClick={() => setView(k)}
                      className={`flex min-h-11 w-full flex-col items-center gap-0.5 rounded-xl px-1 py-1.5 text-[11px] font-bold sm:text-xs ${
                        current ? 'bg-turquesa-100 text-turquesa-700' : can ? 'text-ink-muted hover:bg-surface-sunken' : 'text-ink-subtle'
                      }`}
                    >
                      <span
                        className={`flex h-6 w-6 items-center justify-center rounded-full text-xs ${
                          ok ? 'bg-aceptado text-white' : current ? 'bg-turquesa-600 text-white' : 'bg-surface-sunken text-ink-muted ring-1 ring-line'
                        }`}
                      >
                        {ok ? <Check className="h-3.5 w-3.5" aria-hidden /> : i + 1}
                      </span>
                      {SHORT[k]}
                      <span className="sr-only">{ok ? ' (completado)' : current ? ' (paso actual)' : ''}</span>
                    </button>
                  </li>
                )
              })}
            </ol>
          </nav>

          <div className="rounded-2xl border border-line bg-surface-raised px-4 pb-0 pt-4 shadow-2xs sm:px-6 sm:pt-6">
            {/* key: cada paso arranca con su propio estado de formulario */}
            {view === 'persona' && <PersonaStep key="persona" state={state} onSaved={saved} headingRef={headingRef} />}
            {view === 'pipa' && <PipaStep key="pipa" state={state} onSaved={saved} onBack={back} headingRef={headingRef} />}
            {view === 'tarifa' && (
              <TarifaStep key="tarifa" state={state} onSaved={saved} onBack={back} onNext={() => setView('cobros')} headingRef={headingRef} />
            )}
            {view === 'cobros' && <CobrosStep key="cobros" state={state} onSaved={saved} onBack={back} headingRef={headingRef} />}
            {view === 'reglas' && <ReglasStep key="reglas" state={state} onFinished={onChange} onBack={back} headingRef={headingRef} />}
          </div>
        </div>
      </main>
    </div>
  )
}
