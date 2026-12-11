import { CheckCircle2, Clock, Truck } from 'lucide-react'
import type { Offer } from '../types'
import { StatusBadge } from './StatusBadge'
import { ProviderReputation } from './TierBadge'
import { TaxBreakdown, WeatherChip } from './client/TaxBreakdown'

interface OfertaCardProps {
  offer: Offer
  myShareMxn: number | null
  myLiters: number | null
}

export function OfertaCard({ offer, myShareMxn, myLiters }: OfertaCardProps) {
  return (
    <div className="rounded-2xl border border-turquesa-400/40 bg-surface-raised p-4 shadow-2xs">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-turquesa-100 text-turquesa-700">
            <Truck className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-extrabold text-ink">
                {offer.provider.name}
              </h2>
              <StatusBadge tone="sky">v{offer.version}</StatusBadge>
            </div>
            <p className="text-xs text-ink-subtle">
              Dueño: {offer.provider.owner_name} · {offer.schedule}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <ProviderReputation
                rating={offer.provider.rating}
                count={offer.provider.rating_count}
                tier={offer.provider.tier}
                isNew={offer.provider.is_new}
                penalized={offer.provider.penalized}
              />
              <WeatherChip label={offer.weather_label} />
            </div>
          </div>
        </div>

        <StatusBadge tone={offer.provider_accepted ? 'emerald' : 'amber'}>
          {offer.provider_accepted ? (
            <>
              <CheckCircle2 className="h-3.5 w-3.5" /> Proveedor aceptó v{offer.version}
            </>
          ) : (
            <>
              <Clock className="h-3.5 w-3.5" /> Esperando firma del proveedor
            </>
          )}
        </StatusBadge>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="rounded-xl bg-surface p-3">
          <p className="text-[11px] font-medium text-ink-subtle">Total del pedido</p>
          <p className="mt-0.5 text-lg font-extrabold text-ink">
            ${offer.total_mxn.toLocaleString('es-MX')} MXN
          </p>
          <p className="text-[11px] text-ink-subtle">
            {offer.liters_total.toLocaleString('es-MX')} L totales
          </p>
        </div>

        <div className="rounded-xl bg-turquesa-100 p-3">
          <p className="text-[11px] font-semibold text-turquesa-700">Tu parte</p>
          <p className="mt-0.5 text-lg font-extrabold text-ink">
            {myShareMxn !== null ? `$${myShareMxn.toLocaleString('es-MX')} MXN` : '—'}
          </p>
          <p className="text-[11px] text-turquesa-700">
            {myLiters !== null ? `${myLiters.toLocaleString('es-MX')} L` : 'No inscrito'}
          </p>
        </div>

        <div className="col-span-2 rounded-xl bg-surface p-3 sm:col-span-1">
          <p className="text-[11px] font-medium text-ink-subtle">Desglose</p>
          <p className="mt-0.5 text-xs font-semibold text-ink">
            Agua: ${offer.water_mxn.toLocaleString('es-MX')}
          </p>
          <p className="text-xs text-ink-muted">
            Traslado/paradas: ${offer.delivery_fee_mxn.toLocaleString('es-MX')}
          </p>
        </div>
      </div>

      {offer.taxes && (
        <div className="mt-3">
          <TaxBreakdown taxes={offer.taxes} />
        </div>
      )}
    </div>
  )
}
