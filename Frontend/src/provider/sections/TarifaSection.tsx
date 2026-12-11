import { TariffEditor } from '../../components/provider/TariffEditor'
import { SectionFrame } from '../SectionFrame'

export function TarifaSection() {
  return (
    <SectionFrame title="Tarifa" subtitle="Ajusta tus precios y mira el consejo del agente al lado.">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <TariffEditor />
      </div>
    </SectionFrame>
  )
}
