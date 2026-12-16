import { Marker, Popup } from 'react-leaflet'
import { truckPositionAt, useServerNow } from '../../fleet/sim'
import type { FleetTruck, TruckStatus } from '../../types'
import { WaterTypeBadge } from '../client/WaterTypeBadge'
import { truckIcon } from './icons'
import { StarsDisplay, TierBadge } from './Stars'

const STATUS_LABEL: Record<TruckStatus, string> = {
  disponible: 'Disponible',
  ocupada: 'Ocupada (con entrega)',
  en_servicio: 'En servicio',
  fuera_de_horario: 'Fuera de horario',
}

/** Todas las pipas de la flota moviéndose según la simulación del contrato. */
export function FleetMarkers({
  trucks,
  selectedId,
  onSelect,
}: {
  trucks: FleetTruck[]
  selectedId?: number | null
  onSelect?: (id: number) => void
}) {
  const now = useServerNow(8)
  return (
    <>
      {trucks.map((t) => {
        const p = truckPositionAt(t, now)
        return (
          <Marker
            key={t.id}
            position={[p.lat, p.lng]}
            icon={truckIcon(t.tier, selectedId === t.id)}
            opacity={t.status === 'fuera_de_horario' ? 0.5 : 1}
            zIndexOffset={selectedId === t.id ? 1000 : 0}
            title={t.name}
            alt={`Pipa ${t.name}`}
            eventHandlers={{ click: () => onSelect?.(t.id) }}
          >
            <Popup>
              <div className="space-y-1">
                <p className="text-sm font-extrabold text-ink">{t.name}</p>
                <div className="flex items-center gap-2">
                  <StarsDisplay rating={t.rating} count={t.rating_count} />
                  <TierBadge tier={t.tier} />
                </div>
                <WaterTypeBadge type={t.water_type} />
                <p className="text-xs text-ink-muted">
                  ${t.price_per_1000.toLocaleString('es-MX')} por 1,000 L · Placa {t.plate}
                </p>
                <p className="text-xs font-semibold text-turquesa-700">{STATUS_LABEL[t.status]}</p>
              </div>
            </Popup>
          </Marker>
        )
      })}
    </>
  )
}
