import { ProviderBankCard } from '../../components/ProviderBankCard'
import { EarningsCard } from '../../components/provider/EarningsCard'
import { ReputationCard } from '../../components/provider/ReputationCard'
import { SettlementsCard } from '../../components/provider/SettlementsCard'
import { useProviderProfile } from '../../hooks/useProviderProfile'
import { PersonaCard, PipaCard } from '../cuenta/ProfileCards'
import { ReglasCard } from '../cuenta/ReglasCard'
import { TarifaCard } from '../cuenta/TarifaCard'
import { SectionFrame } from '../SectionFrame'

export function CuentaSection() {
  const { profile, zones, editable, loading, error, reload, save } = useProviderProfile()

  return (
    <SectionFrame title="Cuenta" subtitle="Tus datos, tu pipa, tarifa, cobros, reputación y liquidaciones.">
      <div className="min-h-0 flex-1 overflow-y-auto pb-2">
        <div className="grid items-start gap-3 @3xl:grid-cols-2">
          <div className="min-w-0 space-y-3">
            {loading && <p className="rounded-2xl border border-line bg-surface-raised p-4 text-sm text-ink-subtle">Cargando tu perfil...</p>}
            {error && !profile && (
              <div role="alert" className="rounded-2xl border border-error/30 bg-error/10 p-4 text-sm font-semibold text-error">
                {error}{' '}
                <button type="button" onClick={() => void reload()} className="underline">
                  Reintentar
                </button>
              </div>
            )}
            {profile && (
              <>
                <PersonaCard profile={profile} editable={editable} save={save} />
                <PipaCard profile={profile} zones={zones} editable={editable} save={save} />
              </>
            )}
            <TarifaCard updatedAt={profile?.tariff_updated_at} />
            <ReglasCard acceptedAt={profile?.rules_accepted_at ?? profile?.onboarding_completed_at} />
          </div>
          <div className="min-w-0 space-y-3">
            <ProviderBankCard />
            <ReputationCard />
            <SettlementsCard />
            <EarningsCard />
          </div>
        </div>
      </div>
    </SectionFrame>
  )
}
