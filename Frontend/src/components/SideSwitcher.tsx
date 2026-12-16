import { ArrowLeftRight, ExternalLink, Truck, UserCheck } from 'lucide-react'
import { useState } from 'react'
import { openSideInNewTab, switchSideHere } from '../context/activeSide'
import { useAppAuth } from '../context/authState'
import type { Side } from '../types'
import { Dialog } from './Dialog'

const LABEL: Record<Side, string> = { cliente: 'cliente', proveedor: 'pipero' }

/**
 * Botón de la cabecera para usar el otro perfil con el MISMO correo.
 * Cada pestaña trabaja en un solo modo: cambiar recarga la app desde cero y
 * "otra pestaña" deja este modo abierto en paralelo. Nada se mezcla.
 */
export function SideSwitcher({ compact = false }: { compact?: boolean }) {
  const { side, sides, chooseSide } = useAppAuth()
  const [open, setOpen] = useState(false)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (!side) return null
  const other: Side = side === 'proveedor' ? 'cliente' : 'proveedor'
  const hasOther = sides.includes(other)
  const OtherIcon = other === 'proveedor' ? Truck : UserCheck

  async function register() {
    setWorking(true)
    setError(null)
    try {
      await chooseSide(other)
      switchSideHere(other)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo crear el perfil.')
      setWorking(false)
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={compact ? `Cambiar a modo ${LABEL[other]}` : undefined}
        className="inline-flex min-h-11 items-center gap-1 rounded-full border border-line px-2.5 py-1 text-xs md:min-h-9 md:px-3 font-bold text-ink-muted hover:border-turquesa-600 hover:text-turquesa-700"
      >
        <ArrowLeftRight className="h-3.5 w-3.5" aria-hidden />
        {compact ? (
          <>
            <span className="max-[480px]:hidden">Modo {LABEL[other]}</span>
            <span className="capitalize min-[481px]:hidden">{LABEL[other]}</span>
          </>
        ) : hasOther ? `Cambiar a modo ${LABEL[other]}` : `¿También eres ${LABEL[other]}?`}
      </button>

      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={hasOther ? `Modo ${LABEL[other]}` : `Agregar perfil de ${LABEL[other]}`}
      >
        <p className="text-sm text-ink-muted">
          Estás en <strong>modo {LABEL[side]}</strong>.{' '}
          {hasOther
            ? `Tu cuenta también tiene perfil de ${LABEL[other]}.`
            : `Puedes agregar un perfil de ${LABEL[other]} con este mismo correo.`}
        </p>
        <ul className="space-y-1 text-xs text-ink-muted">
          <li>• Cada pestaña trabaja en un solo modo: lo de {LABEL[side]} y lo de {LABEL[other]} no se mezclan.</li>
          <li>• Tu pipa nunca aparece ni puede atender los pedidos de tu propio hogar.</li>
          <li>• Pedidos, cobros, calificaciones y amonestaciones se llevan por separado en cada perfil.</li>
        </ul>
        {error && (
          <p role="alert" className="rounded-xl border border-error/30 bg-error/10 px-3 py-2 text-xs font-bold text-error">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-xl border border-line px-4 py-2 text-xs font-bold text-ink-muted hover:bg-surface"
          >
            Cancelar
          </button>
          {hasOther ? (
            <>
              <button
                type="button"
                onClick={() => {
                  openSideInNewTab(other)
                  setOpen(false)
                }}
                className="inline-flex items-center gap-1 rounded-xl border border-turquesa-600 px-4 py-2 text-xs font-bold text-turquesa-700 hover:bg-turquesa-100"
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                Abrir en otra pestaña
              </button>
              <button
                type="button"
                onClick={() => switchSideHere(other)}
                className="inline-flex items-center gap-1 rounded-xl bg-turquesa-600 px-4 py-2 text-xs font-bold text-white hover:bg-turquesa-700"
              >
                <OtherIcon className="h-3.5 w-3.5" aria-hidden />
                Cambiar aquí
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={working}
              onClick={() => void register()}
              className="inline-flex items-center gap-1 rounded-xl bg-turquesa-600 px-4 py-2 text-xs font-bold text-white hover:bg-turquesa-700 disabled:opacity-50"
            >
              <OtherIcon className="h-3.5 w-3.5" aria-hidden />
              {working ? 'Creando...' : `Crear perfil de ${LABEL[other]}`}
            </button>
          )}
        </div>
      </Dialog>
    </>
  )
}
