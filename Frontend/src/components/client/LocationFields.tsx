import { CheckCircle2, Crosshair, Loader2, MapPin, Pencil, Sparkles } from 'lucide-react'
import { useId, useState, type KeyboardEvent } from 'react'
import { useAddressSearch } from '../../hooks/useAddressSearch'
import { MAX_REFS, MAX_STREET } from '../../lib/location'
import type { AddressResult } from '../../types'

/**
 * Campos de la dirección de entrega: calle y número + referencias (color de
 * portón, entre calles…) y "usar mi ubicación". La calle se completa sola con la
 * dirección del pin; si la persona ya escribió, solo se ofrece como sugerencia.
 * Al escribir, un combobox (patrón ARIA 1.2) sugiere direcciones de México; elegir una
 * mueve el pin y completa el campo, pero la persona aún confirma la ubicación.
 */
export function LocationFields({
  street,
  refs,
  onStreet,
  onRefs,
  onLocate,
  loadingAddress = false,
  locating = false,
  suggestion = null,
  onUseSuggestion,
  note,
  bias,
  onPickResult,
}: {
  street: string
  refs: string
  onStreet: (v: string) => void
  onRefs: (v: string) => void
  onLocate: () => void
  loadingAddress?: boolean
  /** Esperando la posición del navegador. */
  locating?: boolean
  /** Dirección sugerida distinta de lo escrito (no se aplica sola). */
  suggestion?: string | null
  onUseSuggestion?: () => void
  note?: string | null
  /** Centro del mapa: acerca las sugerencias a donde se está viendo. */
  bias: { lat: number; lng: number }
  onPickResult: (r: AddressResult) => void
}) {
  const id = useId()
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const { results, searching, settled, submit } = useAddressSearch(query, bias)
  const listId = `${id}-lista`
  const showList = open && query.trim().length >= 3 && (results.length > 0 || settled)
  const expanded = showList && results.length > 0

  function pick(r: AddressResult) {
    onPickResult(r)
    setQuery('')
    setOpen(false)
    setActive(-1)
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (results.length === 0) return
      e.preventDefault()
      setOpen(true)
      const n = results.length
      setActive((a) => (e.key === 'ArrowDown' ? (a + 1) % n : (a - 1 + n) % n))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (expanded && active >= 0 && results[active]) {
        pick(results[active])
      } else if (street.trim().length >= 3) {
        // Buscar: una sola consulta; con un único resultado se elige, con varios se abre la lista
        const text = street.trim()
        setQuery(text)
        setOpen(true)
        setActive(-1)
        void submit(text).then((items) => {
          if (items.length === 1) pick(items[0])
        })
      }
    } else if (e.key === 'Escape') {
      if (showList) {
        e.preventDefault()
        e.stopPropagation()
        setOpen(false)
        setActive(-1)
      }
    }
  }
  return (
    <div className="space-y-3">
      <p className="nota text-ink-subtle" aria-live="polite">
        {note ?? 'Toca el mapa o arrastra el pin azul hasta tu puerta.'}
      </p>
      <div>
        <label htmlFor={`${id}-calle`} className="etiqueta text-ink-muted">
          Calle y número
        </label>
        <div className="mt-1 flex gap-2">
          <div className="relative flex-1">
            <MapPin className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle" aria-hidden />
            <input
              id={`${id}-calle`}
              type="text"
              role="combobox"
              aria-expanded={expanded}
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={expanded && active >= 0 ? `${id}-op-${active}` : undefined}
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="search"
              maxLength={MAX_STREET}
              value={street}
              onChange={(e) => {
                onStreet(e.target.value)
                setQuery(e.target.value)
                setOpen(true)
                setActive(-1)
              }}
              onKeyDown={onKeyDown}
              onBlur={() => {
                setOpen(false)
                setActive(-1)
              }}
              onFocus={() => setOpen(true)}
              placeholder="Calle Cedro 12, Col. Centro"
              aria-busy={loadingAddress || searching}
              className="min-h-11 w-full min-w-0 rounded-xl border border-line-strong bg-surface-raised py-2.5 pr-9 pl-9 text-base text-ellipsis"
            />
            {(loadingAddress || searching) && (
              <Loader2
                className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-ink-subtle"
                aria-hidden
              />
            )}
          </div>
          <button
            type="button"
            onClick={onLocate}
            disabled={locating}
            aria-busy={locating}
            aria-label="Usar mi ubicación"
            title="Usar mi ubicación"
            className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl border border-line-strong bg-surface-raised px-3 text-turquesa-700 hover:bg-surface-sunken disabled:opacity-60"
          >
            {locating ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> : <Crosshair className="h-5 w-5" aria-hidden />}
          </button>
        </div>
        <ul
          id={listId}
          role="listbox"
          aria-label="Direcciones sugeridas"
          hidden={!expanded}
          className="mt-1.5 max-h-60 divide-y divide-line overflow-y-auto overscroll-contain rounded-xl border border-line-strong bg-surface-raised shadow-2xs"
        >
          {expanded &&
            results.map((r, i) => (
              <li
                key={`${r.lat},${r.lng},${r.label}`}
                id={`${id}-op-${i}`}
                role="option"
                aria-selected={i === active}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(r)}
                className={`flex min-h-11 cursor-pointer items-start gap-2 px-3 py-2.5 text-sm ${
                  i === active ? 'bg-turquesa-100 text-ink' : 'text-ink hover:bg-surface-sunken'
                }`}
              >
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-turquesa-600" aria-hidden />
                <span className="min-w-0 break-words">{r.label}</span>
              </li>
            ))}
        </ul>
        {showList && results.length === 0 && !searching && (
          <p className="mt-1.5 rounded-xl bg-surface-sunken px-3 py-2.5 text-sm text-ink-muted">
            No encontramos esa dirección. Prueba solo con la calle y la colonia, o márcala en el mapa.
          </p>
        )}
        <p className="sr-only" role="status">
          {loadingAddress
            ? 'Buscando la dirección de tu ubicación'
            : expanded
              ? `${results.length} direcciones sugeridas. Usa las flechas para elegir.`
              : showList
                ? 'Sin direcciones sugeridas'
                : ''}
        </p>
        {suggestion && onUseSuggestion && (
          <button
            type="button"
            onClick={onUseSuggestion}
            className="mt-2 inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-xl bg-turquesa-100 px-3 py-2 text-left text-xs font-bold text-turquesa-800 hover:bg-turquesa-100/70"
          >
            <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span className="min-w-0 break-words">Usar: {suggestion}</span>
          </button>
        )}
      </div>
      <div>
        <label htmlFor={`${id}-refs`} className="etiqueta text-ink-muted">
          Referencias <span className="font-normal text-ink-subtle">(opcional)</span>
        </label>
        <input
          id={`${id}-refs`}
          type="text"
          maxLength={MAX_REFS}
          value={refs}
          onChange={(e) => onRefs(e.target.value)}
          placeholder="Portón verde, entre Av. 5 y Calle 7"
          className="mt-1 min-h-11 w-full rounded-xl border border-line-strong bg-surface-raised px-3 py-2.5"
        />
        <p className="mt-1 nota text-ink-subtle">Ayuda al chofer a encontrarte: color del portón, entre qué calles, cisterna a la vista…</p>
      </div>
    </div>
  )
}

/** Resumen de la ubicación ya confirmada, con la opción de cambiarla. */
export function ConfirmedLocationCard({
  address,
  onChange,
  compact = false,
}: {
  address: string
  /** Sin esto no se ofrece cambiar la ubicación (p. ej. el pedido ya se creó). */
  onChange?: () => void
  compact?: boolean
}) {
  return (
    <div className="flex items-start gap-2.5 rounded-2xl border border-aceptado/30 bg-aceptado/10 p-3">
      <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-aceptado" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="etiqueta text-aceptado">Ubicación confirmada</p>
        <p className={`text-sm font-bold text-ink ${compact ? 'truncate' : 'break-words'}`}>{address}</p>
      </div>
      {onChange && (
        <button
          type="button"
          onClick={onChange}
          className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-xs font-bold text-turquesa-700 hover:bg-aceptado/10"
        >
          <Pencil className="h-3.5 w-3.5" aria-hidden />
          Cambiar
        </button>
      )}
    </div>
  )
}
