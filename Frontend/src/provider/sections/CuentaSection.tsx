import { ProviderBankCard } from '../../components/ProviderBankCard'
import { EarningsCard } from '../../components/provider/EarningsCard'
import { ReputationCard } from '../../components/provider/ReputationCard'
import { SectionFrame } from '../SectionFrame'

export function CuentaSection() {
  return (
    <SectionFrame title="Cuenta" subtitle="Cobros CoDi, ganancias y reputación.">
      <div className="grid min-h-0 flex-1 gap-3 overflow-y-auto @3xl:grid-cols-3 @3xl:overflow-hidden">
        <div className="min-h-0 @3xl:overflow-y-auto">
          <ProviderBankCard />
        </div>
        <div className="min-h-0 @3xl:overflow-y-auto">
          <EarningsCard />
        </div>
        <div className="min-h-0 @3xl:overflow-y-auto">
          <ReputationCard />
        </div>
      </div>
    </SectionFrame>
  )
}
