import { CheckCircle2 } from 'lucide-react'
import { useRef, useState } from 'react'
import { useAddressSuggestion } from '../../hooks/useAddressSuggestion'
import { useLocate } from '../../hooks/useLocate'
import { IZTAPALAPA } from '../../fleet/sim'
import { composeAddress, isAddressValid, type ConfirmedLocation } from '../../lib/location'
import type { LatLngTuple } from '../../types'
import { MapBase } from '../map/MapBase'
import { PinLayer } from '../map/PinLayer'
import { ConfirmedLocationCard, LocationFields } from './LocationFields'

/**
 * Elegir y CONFIRMAR el punto de entrega: pin movible en el mapa + dirección y
 * referencias. Hasta pulsar "Confirmar ubicación" no se llama a `onChange`; al
 * cambiarla (`Cambiar`) se vuelve a pedir confirmación.
 */
export function LocationPicker({
  value,
  onChange,
}: {
  value: ConfirmedLocation | null
  onChange: (v: ConfirmedLocation | null) => void
}) {
  const [pos, setPos] = useState<LatLngTuple>(value ? [value.lat, value.lng] : IZTAPALAPA)
  const [street, setStreet] = useState(value?.street ?? '')
  const [refs, setRefs] = useState(value?.refs ?? '')
  const [focus, setFocus] = useState<{ lat: number; lng: number; seq: number } | null>(null)
  const seq = useRef(0)

  const { lookup, loading, suggestion, useSuggestion } = useAddressSuggestion(street, setStreet)

  /** Pin movido a mano (toque o arrastre): se completa la dirección de ese punto. */
  function movePin(p: LatLngTuple) {
    setPos(p)
    lookup(p[0], p[1])
  }

  const { note, locate } = useLocate((p) => {
    setPos(p)
    lookup(p[0], p[1])
    seq.current += 1
    setFocus({ lat: p[0], lng: p[1], seq: seq.current })
  }, !value)

  const confirmed = value !== null
  const valid = isAddressValid(street)

  return (
    <div className="space-y-3">
      <div className="isolate h-[32dvh] max-h-96 min-h-48 overflow-hidden rounded-2xl border border-line">
        <MapBase center={pos} zoom={15} label="Mapa para marcar el punto de entrega">
          <PinLayer pos={pos} onMove={movePin} draggable={!confirmed} focus={focus} />
        </MapBase>
      </div>
      {confirmed ? (
        <ConfirmedLocationCard address={value.address} onChange={() => onChange(null)} />
      ) : (
        <>
          <LocationFields
            street={street}
            refs={refs}
            onStreet={setStreet}
            onRefs={setRefs}
            onLocate={locate}
            loadingAddress={loading}
            suggestion={suggestion}
            onUseSuggestion={useSuggestion}
            note={note}
          />
          <button
            type="button"
            disabled={!valid}
            onClick={() =>
              onChange({ lat: pos[0], lng: pos[1], street: street.trim(), refs: refs.trim(), address: composeAddress(street, refs) })
            }
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-turquesa-600 px-4 py-3 text-sm font-bold text-white hover:bg-turquesa-700 active:bg-turquesa-800 disabled:opacity-50"
          >
            <CheckCircle2 className="h-4 w-4" aria-hidden />
            Confirmar ubicación
          </button>
          {!valid && <p className="nota text-ink-subtle">Escribe la calle y el número para poder confirmar.</p>}
        </>
      )}
    </div>
  )
}
