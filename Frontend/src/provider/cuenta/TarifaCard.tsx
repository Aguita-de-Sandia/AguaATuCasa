import { Bot, Tags } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useApi } from '../../api'
import { getTariff, mxn, type TariffResponse, type Verdict } from '../../api/provider'
import { StatusBadge } from '../../components/StatusBadge'
import { providerErrorMessage } from '../errors'
import { DataList, InfoCard, editBtn } from './Parts'

const VERDICT: Record<Verdict, { label: string; tone: 'amber' | 'emerald' | 'rose' }> = {
  muy_bajo: { label: 'Muy por debajo del mercado', tone: 'amber' },
  bajo: { label: 'Por debajo del mercado', tone: 'amber' },
  competitivo: { label: 'Competitivo', tone: 'emerald' },
  alto: { label: 'Por encima del mercado', tone: 'amber' },
  muy_alto: { label: 'Muy por encima del mercado', tone: 'rose' },
}

/** Tarifa vigente con vínculos para ajustarla en Tarifa o con el agente. */
export function TarifaCard({ updatedAt }: { updatedAt?: string | null }) {
  const { request } = useApi()
  const [data, setData] = useState<TariffResponse | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    getTariff(request)
      .then((r) => {
        if (!cancelled) setData(r)
      })
      .catch((err) => {
        if (!cancelled) setError(providerErrorMessage(err, 'No se pudo cargar tu tarifa.'))
      })
    return () => {
      cancelled = true
    }
  }, [request])

  const t = data?.tariff
  const v = data ? VERDICT[data.advice.verdict] : null
  const fecha = updatedAt ? new Date(updatedAt).toLocaleDateString('es-MX', { day: 'numeric', month: 'long' }) : null
  return (
    <InfoCard
      id="cuenta-tarifa"
      title="Tarifa vigente"
      icon={Tags}
      action={
        <Link to="/proveedor/tarifa" className={editBtn}>
          Ajustar tarifa
        </Link>
      }
    >
      {error && <p className="text-sm font-semibold text-error">{error}</p>}
      {!data && !error && <p className="text-sm text-ink-subtle">Cargando...</p>}
      {t && v && (
        <div className="space-y-3">
          {t.price_per_1000 > 0 ? (
            <DataList
              rows={[
                { label: 'Agua por 1,000 L', value: mxn(t.price_per_1000) },
                { label: 'Por kilómetro', value: mxn(t.price_per_km) },
                { label: 'Cargo fijo', value: mxn(t.fixed_fee) },
                { label: 'Pedido mínimo', value: mxn(t.min_total) },
                { label: 'Ajuste por clima', value: t.weather_auto ? 'Automático' : 'Apagado' },
                ...(fecha ? [{ label: 'Actualizada', value: fecha }] : []),
              ]}
            />
          ) : (
            <p className="text-sm text-ink-muted">Aún no fijas tu tarifa. Sin ella no puedes ofertar.</p>
          )}
          {t.price_per_1000 > 0 && <StatusBadge tone={v.tone}>{v.label}</StatusBadge>}
          <Link
            to="/proveedor/agente"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-turquesa-700 underline"
          >
            <Bot className="h-4 w-4" aria-hidden /> Ajustar mi precio con el agente
          </Link>
        </div>
      )}
    </InfoCard>
  )
}
