import { Bot } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useApi } from '../../api'
import {
  recommendTariff,
  saveOnboardingStep,
  type OnboardingState,
  type TariffGoal,
  type TariffRecommendation,
} from '../../api/onboarding'
import { mxn, type TariffDraft } from '../../api/provider'
import { Simulator } from './Simulator'
import { Field, FormError, StepFooter } from './ui'
import { ghostBtn, inputCls, primaryBtn } from './styles'

interface Msg {
  role: 'agent' | 'user'
  text: string
}

const GOALS: { v: TariffGoal; label: string }[] = [
  { v: 'competitivo', label: 'Competir en precio (más pedidos)' },
  { v: 'equilibrado', label: 'Precio parejo con el mercado' },
  { v: 'margen', label: 'Ganar más por pedido' },
]

const FIELDS: { key: keyof Omit<TariffDraft, 'weather_auto'>; label: string }[] = [
  { key: 'price_per_1000', label: 'Precio por 1,000 L' },
  { key: 'price_per_km', label: 'Precio por km' },
  { key: 'fixed_fee', label: 'Cargo fijo / traslado' },
  { key: 'min_total', label: 'Mínimo por viaje' },
]

type Phase = 'goal' | 'price' | 'loading' | 'result' | 'adjust' | 'done'

export function TarifaStep({
  state,
  onSaved,
  onBack,
  onNext,
  headingRef,
}: {
  state: OnboardingState
  onSaved: (s: OnboardingState) => void
  onBack: () => void
  onNext: () => void
  headingRef: React.RefObject<HTMLHeadingElement | null>
}) {
  const { request } = useApi()
  const p = state.answers.persona
  const q = state.answers.pipa
  const confirmed = state.answers.tarifa.confirmed
  const [phase, setPhase] = useState<Phase>(confirmed ? 'done' : 'goal')
  const first = p.owner_full_name.split(' ')[0] || ''
  const [msgs, setMsgs] = useState<Msg[]>(() => [
    {
      role: 'agent',
      text:
        `Hola${first ? `, ${first}` : ''}. Veo que trabajas en ${q.zones.slice(0, 3).join(', ')}${q.zones.length > 3 ? ' y más' : ''} con una pipa de ${(q.capacity_l ?? 0).toLocaleString('es-MX')} L de agua ${q.water_type === 'potable' ? 'para consumo humano' : 'tratada (no potable)'}. ` +
        'Voy a recomendarte una tarifa con los precios del mercado, el clima y los impuestos. Tú decides si la aplicas. ¿Cómo quieres arrancar?',
    },
  ])
  const [goal, setGoal] = useState<TariffGoal>('competitivo')
  const [price, setPrice] = useState('')
  const [rec, setRec] = useState<TariffRecommendation | null>(null)
  const [draft, setDraft] = useState<TariffDraft>(state.answers.tarifa)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const endRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'nearest' })
  }, [msgs.length, phase])

  const say = (m: Msg) => setMsgs((x) => [...x, m])

  function pickGoal(g: TariffGoal, label: string) {
    setGoal(g)
    say({ role: 'user', text: label })
    say({ role: 'agent', text: '¿Ya tienes un precio por mil litros en mente? Si no, te propongo uno.' })
    setPhase('price')
  }

  async function ask(current?: number) {
    say({ role: 'user', text: current ? `Cobro ${mxn(current)} por mil litros` : 'No, recomiéndame uno' })
    setPhase('loading')
    setError(null)
    try {
      const r = await recommendTariff(request, goal, current)
      setRec(r)
      setDraft(r.tariff)
      const mine = r.your_price ? ` Sobre tu precio de ${mxn(r.your_price.price_per_1000)}: ${r.your_price.summary}` : ''
      say({ role: 'agent', text: `${r.explanation}${mine}` })
      setPhase('result')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pude calcular la recomendación.')
      setPhase('price')
    }
  }

  async function apply(t: TariffDraft) {
    setSaving(true)
    setError(null)
    try {
      onSaved(await saveOnboardingStep(request, 'tarifa', { ...t }))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar tu tarifa.')
    } finally {
      setSaving(false)
    }
  }

  const priceNum = Number(price.replace(/[^\d.]/g, ''))
  const draftOk = draft.price_per_1000 > 0 && [draft.price_per_km, draft.fixed_fee, draft.min_total].every((n) => Number.isFinite(n) && n >= 0)

  return (
    <div className="space-y-4">
      <div>
        <h2 id="paso-titulo" ref={headingRef} tabIndex={-1} className="titulo-lg text-ink outline-none">
          Platica con el agente sobre tu tarifa
        </h2>
        <p className="mt-1 text-sm text-ink-muted">El agente solo recomienda; tú pones el precio final.</p>
      </div>

      {phase === 'done' ? (
        <section aria-label="Tu tarifa" className="space-y-3 rounded-2xl border border-line bg-surface-sunken p-3">
          <p className="text-sm font-bold text-aceptado">Tu tarifa ya está guardada.</p>
          <dl className="grid grid-cols-2 gap-2 text-sm">
            {FIELDS.map((f) => (
              <div key={f.key}>
                <dt className="text-xs text-ink-muted">{f.label}</dt>
                <dd className="font-bold tabular-nums text-ink">{mxn(state.answers.tarifa[f.key])}</dd>
              </div>
            ))}
          </dl>
          <button type="button" className={ghostBtn} onClick={() => { setPhase('goal'); setRec(null) }}>
            Volver a platicar con el agente
          </button>
        </section>
      ) : (
        <div role="log" aria-live="polite" aria-label="Conversación con el agente" className="space-y-2.5">
          {msgs.map((m, i) => (
            <div key={i} className={`flex ${m.role === 'agent' ? 'justify-start' : 'justify-end'}`}>
              {m.role === 'agent' && (
                <span className="mr-2 mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-turquesa-600 text-white">
                  <Bot className="h-4 w-4" aria-hidden />
                </span>
              )}
              <p className={`max-w-[88%] whitespace-pre-line rounded-2xl px-3.5 py-2 text-sm ${m.role === 'agent' ? 'rounded-tl-sm bg-surface-sunken text-ink' : 'rounded-tr-sm bg-turquesa-600 text-white'}`}>
                {m.text}
              </p>
            </div>
          ))}
          {phase === 'loading' && <p className="nota text-ink-subtle">El agente está calculando…</p>}
          <div ref={endRef} />
        </div>
      )}

      {phase === 'goal' && (
        <div className="flex flex-col gap-2">
          {GOALS.map((g) => (
            <button key={g.v} type="button" onClick={() => pickGoal(g.v, g.label)} className="min-h-11 rounded-xl border border-turquesa-600 px-4 py-2 text-left text-sm font-bold text-turquesa-700 hover:bg-turquesa-100">
              {g.label}
            </button>
          ))}
        </div>
      )}

      {phase === 'price' && (
        <div className="space-y-2">
          <button type="button" onClick={() => void ask()} className={`${primaryBtn} w-full`}>
            No, recomiéndame uno
          </button>
          <form
            className="flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              if (priceNum > 0) void ask(priceNum)
            }}
          >
            <div className="flex-1">
              <label htmlFor="mi-precio" className="text-xs font-semibold text-ink">
                O dime tu precio por 1,000 L
              </label>
              <input id="mi-precio" className={`${inputCls} tabular-nums`} inputMode="decimal" placeholder="Ej. 220" value={price} onChange={(e) => setPrice(e.target.value)} />
            </div>
            <button type="submit" disabled={!(priceNum > 0)} className={ghostBtn}>
              Usar mi precio
            </button>
          </form>
        </div>
      )}

      {(phase === 'result' || phase === 'adjust') && rec && (
        <div className="space-y-3">
          {phase === 'result' && (
            <>
              <section aria-label="Tarifa recomendada" className="rounded-2xl border-2 border-turquesa-600 p-3">
                <h3 className="text-sm font-bold text-ink">Tarifa recomendada</h3>
                <dl className="mt-2 grid grid-cols-2 gap-2 text-sm">
                  {FIELDS.map((f) => (
                    <div key={f.key}>
                      <dt className="text-xs text-ink-muted">{f.label}</dt>
                      <dd className="text-base font-bold tabular-nums text-ink">{mxn(rec.tariff[f.key])}</dd>
                    </div>
                  ))}
                </dl>
                <ul className="mt-3 list-disc space-y-1 pl-4 text-xs text-ink-muted">
                  {rec.reasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                  {rec.advice.items.map((i) => (
                    <li key={i.text}>{i.text}</li>
                  ))}
                </ul>
              </section>
              <Simulator tariff={rec.tariff} />
              <FormError message={error} />
              <div className="flex flex-col gap-2 min-[420px]:flex-row">
                <button type="button" disabled={saving} onClick={() => void apply(rec.tariff)} className={`${primaryBtn} flex-1`}>
                  {saving ? 'Guardando…' : 'Aplicar esta tarifa'}
                </button>
                <button type="button" onClick={() => setPhase('adjust')} className={`${ghostBtn} flex-1`}>
                  Ajustar
                </button>
              </div>
            </>
          )}
          {phase === 'adjust' && (
            <form
              noValidate
              onSubmit={(e) => {
                e.preventDefault()
                if (draftOk) void apply(draft)
              }}
              className="space-y-3"
            >
              <div className="grid grid-cols-2 gap-3">
                {FIELDS.map((f) => (
                  <Field key={f.key} id={`t-${f.key}`} label={f.label} required={false}>
                    <input
                      id={`t-${f.key}`}
                      className={`${inputCls} tabular-nums`}
                      inputMode="decimal"
                      value={Number.isFinite(draft[f.key]) ? draft[f.key] : ''}
                      onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value === '' ? NaN : Number(e.target.value.replace(/[^\d.]/g, '')) }))}
                    />
                  </Field>
                ))}
              </div>
              <label className="flex items-start gap-2 text-sm text-ink">
                <input type="checkbox" checked={draft.weather_auto} onChange={(e) => setDraft((d) => ({ ...d, weather_auto: e.target.checked }))} className="mt-0.5 h-4 w-4 accent-turquesa-600" />
                <span>
                  <strong>Ajustar el agua por clima automáticamente</strong>
                  <span className="block text-xs text-ink-subtle">Entre −5 % y +10 % según calor y lluvia.</span>
                </span>
              </label>
              <Simulator tariff={draft} />
              <FormError message={error} />
              <div className="flex flex-col gap-2 min-[420px]:flex-row">
                <button type="submit" disabled={saving || !draftOk} className={`${primaryBtn} flex-1`}>
                  {saving ? 'Guardando…' : 'Aplicar mi tarifa'}
                </button>
                <button type="button" onClick={() => { setDraft(rec.tariff); setPhase('result') }} className={`${ghostBtn} flex-1`}>
                  Volver a la recomendación
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {phase !== 'result' && phase !== 'adjust' && <FormError message={error} />}

      <StepFooter>
        <button type="button" onClick={onBack} className={ghostBtn}>
          Atrás
        </button>
        {phase === 'done' ? (
          <button type="button" onClick={onNext} className={primaryBtn}>
            Continuar
          </button>
        ) : (
          <span className="text-xs text-ink-subtle">Paso 3 de 5</span>
        )}
      </StepFooter>
    </div>
  )
}
